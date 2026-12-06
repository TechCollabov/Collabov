-- Phase 2 gate, golden invoice cases: two rules added to the ten checks.
-- * Period mismatch: a time-based line billed for a period with no approved
--   time, while this line's approved time sits in another period, fails the
--   timesheet check (flag period_mismatch) rather than reading as missing evidence.
-- * Reverse charge: a supplier outside the UK invoicing at 0% is flagged for a
--   person to review (flag reverse_charge). Collabov flags; it does not advise.
-- Still ten checks per line; rule version v2.

create or replace function gov.check_invoice_line(p_line uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ln gov.invoice_lines;
  inv gov.invoices;
  sl gov.sow_lines;
  sv gov.sow_versions;
  rl gov.extracted_items;
  eng gov.engagements;
  cks jsonb := '[]';
  rate numeric;
  rcpt numeric;
  billed_before numeric;
  days numeric;
  cap_used numeric;
  open_credit numeric;
  first_line integer;
  exp_vat numeric;
  dup integer;
  res text;
  ck jsonb;
  add_check text := 'v2';
  days_other numeric;
begin
  select * into ln from gov.invoice_lines where id = p_line;
  select * into inv from gov.invoices where id = ln.invoice_id;
  select * into sl from gov.sow_lines where id = ln.sow_line_id;
  select * into sv from gov.sow_versions where id = sl.sow_version_id;
  select * into rl from gov.extracted_items where id = ln.rate_line_id;
  select * into eng from gov.engagements where id = coalesce(ln.engagement_id, inv.engagement_id);

  -- Mapping below 0.85 → unmapped_line; nothing is compared automatically.
  if (ln.sow_line_id is null and ln.rate_line_id is null and ln.work_order_id is null) or coalesce(ln.mapping_confidence, 1) < 0.85 then
    cks := jsonb_build_array(jsonb_build_object('check', 'mapping', 'status', 'fail', 'detail',
      'Line is not mapped to a rate line, SOW line, work order or licence with enough confidence', 'flag', 'unmapped_line', 'rule_version', add_check));
    perform set_config('gov.deciding', 'on', true);
    update gov.invoice_lines set checks = cks, result = 'out_of_scope', checked_at = now() where id = p_line;
    perform set_config('gov.deciding', 'off', true);
    return jsonb_build_object('result', 'out_of_scope', 'checks', cks);
  end if;

  -- 1 Rate
  rate := coalesce((rl.value ->> 'rate')::numeric, sl.rate);
  cks := cks || case
    when rate is null or ln.unit_price is null then jsonb_build_object('check', 'rate', 'status', 'not_applicable', 'detail', 'No contracted rate applies to this line')
    when ln.unit_price > rate then jsonb_build_object('check', 'rate', 'status', 'fail', 'variance', round((ln.unit_price - rate) * coalesce(ln.quantity, 1), 2),
      'detail', format('Billed %s per %s against a contracted %s', ln.unit_price, coalesce(ln.unit, 'unit'), rate),
      'citation', case when rl.id is not null then coalesce(rl.label, 'Rate line') || coalesce(', page ' || rl.page, '') else 'SOW line ' || sl.ref end)
    else jsonb_build_object('check', 'rate', 'status', 'pass', 'detail', format('Billed %s within the contracted %s', ln.unit_price, rate),
      'citation', case when rl.id is not null then coalesce(rl.label, 'Rate line') else 'SOW line ' || sl.ref end) end;

  -- 2 Quantity (against what the SOW line allows, less what was approved before)
  select coalesce(sum(x.quantity), 0) into billed_before from gov.invoice_lines x
   where x.sow_line_id = ln.sow_line_id and x.id <> ln.id and x.decision = 'approved';
  cks := cks || case
    when sl.quantity is null or ln.quantity is null then jsonb_build_object('check', 'quantity', 'status', 'not_applicable', 'detail', 'No contracted quantity')
    when billed_before + ln.quantity > sl.quantity then jsonb_build_object('check', 'quantity', 'status', 'fail',
      'detail', format('%s billed plus %s already approved exceeds the %s on SOW line %s', ln.quantity, billed_before, sl.quantity, sl.ref), 'citation', 'SOW line ' || sl.ref)
    else jsonb_build_object('check', 'quantity', 'status', 'pass', 'detail', format('Within the %s on SOW line %s', sl.quantity, sl.ref), 'citation', 'SOW line ' || sl.ref) end;

  -- 3 PO: not applicable when the customer does not use POs.
  cks := cks || case
    when inv.po_number is null and ln.work_order_id is null then jsonb_build_object('check', 'po', 'status', 'not_applicable', 'detail', 'No purchase order is used')
    when ln.work_order_id is not null and exists (select 1 from gov.work_orders w where w.id = ln.work_order_id and w.status in ('accepted', 'started', 'completed'))
      then jsonb_build_object('check', 'po', 'status', 'pass', 'detail', 'Work order is in force')
    when ln.work_order_id is not null then jsonb_build_object('check', 'po', 'status', 'fail', 'detail', 'The work order is not accepted by the supplier')
    else jsonb_build_object('check', 'po', 'status', 'pass', 'detail', 'PO ' || inv.po_number || ' quoted') end;

  -- 4 Acceptance: milestones and deliverables pass only up to the receipted amount.
  if sl.line_type in ('milestone', 'deliverable') then
    select coalesce(sum(r.amount), 0) into rcpt from gov.receipts r where r.sow_line_id = sl.id;
    select coalesce(sum(x.amount), 0) into billed_before from gov.invoice_lines x
     where x.sow_line_id = ln.sow_line_id and x.id <> ln.id and x.decision = 'approved';
    cks := cks || case
      when rcpt = 0 then jsonb_build_object('check', 'acceptance', 'status', 'insufficient', 'detail', 'No accepted milestone or deliverable yet', 'citation', 'SOW line ' || sl.ref)
      when billed_before + ln.amount > rcpt then jsonb_build_object('check', 'acceptance', 'status', 'fail', 'variance', billed_before + ln.amount - rcpt,
        'detail', format('Billed %s against %s receipted for accepted work', billed_before + ln.amount, rcpt), 'citation', 'Receipt for SOW line ' || sl.ref)
      else jsonb_build_object('check', 'acceptance', 'status', 'pass', 'detail', format('Within %s receipted', rcpt), 'citation', 'Receipt for SOW line ' || sl.ref) end;
  else
    cks := cks || jsonb_build_object('check', 'acceptance', 'status', 'not_applicable', 'detail', 'Not a milestone or deliverable');
  end if;

  -- 5 Timesheet: time-based lines need approved time in the period.
  if sl.line_type in ('role', 'capacity') or ln.unit in ('day', 'hour') then
    select coalesce(sum(te.hours), 0) / case when coalesce(ln.unit, 'day') = 'hour' then 1 else 8 end into days
    from gov.timesheets t join gov.assignments a on a.id = t.assignment_id join gov.timesheet_entries te on te.timesheet_id = t.id
    where t.status = 'approved' and (a.sow_line_id = ln.sow_line_id or (ln.sow_line_id is null and a.engagement_id = eng.id))
      and te.work_date between coalesce(ln.period_start, '-infinity'::date) and coalesce(ln.period_end, 'infinity'::date);
    -- Approved time for this line outside the billed period (period mismatch).
    select coalesce(sum(te.hours), 0) / case when coalesce(ln.unit, 'day') = 'hour' then 1 else 8 end into days_other
    from gov.timesheets t join gov.assignments a on a.id = t.assignment_id join gov.timesheet_entries te on te.timesheet_id = t.id
    where t.status = 'approved' and ln.sow_line_id is not null and a.sow_line_id = ln.sow_line_id
      and (ln.period_start is not null or ln.period_end is not null)
      and te.work_date not between coalesce(ln.period_start, '-infinity'::date) and coalesce(ln.period_end, 'infinity'::date);
    cks := cks || case
      when ln.quantity is null then jsonb_build_object('check', 'timesheet', 'status', 'not_applicable', 'detail', 'No quantity billed')
      when days = 0 and days_other > 0 then jsonb_build_object('check', 'timesheet', 'status', 'fail', 'flag', 'period_mismatch',
        'variance', round(ln.quantity * coalesce(ln.unit_price, 0), 2),
        'detail', format('Billed for %s to %s, but the approved time for this line (%s) is in another period', ln.period_start, ln.period_end, round(days_other, 2)),
        'citation', 'Approved timesheets')
      when days = 0 then jsonb_build_object('check', 'timesheet', 'status', 'insufficient', 'detail', 'No approved time in the period')
      when ln.quantity > days then jsonb_build_object('check', 'timesheet', 'status', 'fail', 'variance', round((ln.quantity - days) * coalesce(ln.unit_price, 0), 2),
        'detail', format('%s billed against %s approved', ln.quantity, round(days, 2)), 'citation', 'Approved timesheets')
      else jsonb_build_object('check', 'timesheet', 'status', 'pass', 'detail', format('%s approved in the period', round(days, 2)), 'citation', 'Approved timesheets') end;
  else
    cks := cks || jsonb_build_object('check', 'timesheet', 'status', 'not_applicable', 'detail', 'Not billed by time');
  end if;

  -- 6 Cap on the SOW version
  select coalesce(sum(x.amount), 0) into cap_used from gov.invoice_lines x join gov.sow_lines l on l.id = x.sow_line_id
   where l.sow_version_id = sv.id and x.decision = 'approved' and x.id <> ln.id;
  cks := cks || case
    when sv.cap_amount is null then jsonb_build_object('check', 'cap', 'status', 'not_applicable', 'detail', 'No cap')
    when cap_used + ln.amount > sv.cap_amount then jsonb_build_object('check', 'cap', 'status', 'fail', 'variance', cap_used + ln.amount - sv.cap_amount,
      'detail', format('Approved %s plus %s exceeds the cap of %s', cap_used, ln.amount, sv.cap_amount), 'citation', 'SOW version ' || sv.version)
    else jsonb_build_object('check', 'cap', 'status', 'pass', 'detail', format('%s of %s cap used', cap_used + ln.amount, sv.cap_amount), 'citation', 'SOW version ' || sv.version) end;

  -- 7 Credit: approved service credits not yet reflected. Checked once per
  -- invoice and engagement, on its first line, unless the invoice carries a credit.
  select coalesce(sum(c.amount), 0) into open_credit from gov.credit_claims c where c.engagement_id = eng.id and c.status in ('approved', 'sent');
  first_line := (select min(x.line_no) from gov.invoice_lines x where x.invoice_id = ln.invoice_id
                  and coalesce(x.engagement_id, inv.engagement_id) is not distinct from eng.id);
  cks := cks || case
    when open_credit = 0 then jsonb_build_object('check', 'credit', 'status', 'pass', 'detail', 'No outstanding service credits')
    when exists (select 1 from gov.invoice_lines x where x.invoice_id = ln.invoice_id and x.amount < 0) or inv.credit_note
      then jsonb_build_object('check', 'credit', 'status', 'pass', 'detail', 'The invoice carries a credit')
    when ln.line_no <> first_line then jsonb_build_object('check', 'credit', 'status', 'pass', 'detail', format('Outstanding credits are checked on line %s', first_line))
    else jsonb_build_object('check', 'credit', 'status', 'fail', 'variance', open_credit,
                            'detail', format('Service credits of %s are claimed and not yet applied', open_credit)) end;

  -- 8 Indexation: only where the rate line defines one.
  cks := cks || case when rl.value ? 'indexation'
    then jsonb_build_object('check', 'indexation', 'status', case when ln.unit_price <= rate * (1 + coalesce((rl.value ->> 'indexation')::numeric, 0) / 100) then 'pass' else 'fail' end,
                            'detail', 'Indexation of ' || (rl.value ->> 'indexation') || '% allowed', 'citation', rl.label)
    else jsonb_build_object('check', 'indexation', 'status', 'not_applicable', 'detail', 'No indexation clause') end;

  -- 9 Tax
  exp_vat := gov.expected_vat(inv.supplier_id);
  cks := cks || case
    when ln.tax_rate is null then jsonb_build_object('check', 'tax', 'status', 'insufficient', 'detail', 'No VAT rate on the line')
    when exp_vat = 0 and ln.tax_rate = 0 then jsonb_build_object('check', 'tax', 'status', 'fail', 'flag', 'reverse_charge',
      'detail', 'Reverse charge: the supplier is outside the UK, so no VAT is charged and you account for it. Review before approving; Collabov does not give tax advice.')
    when ln.tax_rate <> exp_vat then jsonb_build_object('check', 'tax', 'status', 'fail', 'flag', 'tax_mismatch',
      'detail', format('VAT %s%% charged; %s expected for this supplier and place of supply%s', ln.tax_rate, exp_vat,
                       case when exp_vat = 0 then ' (reverse charge: account for VAT on your side)' else '' end))
    else jsonb_build_object('check', 'tax', 'status', 'pass', 'detail', format('VAT %s%% as expected', ln.tax_rate)) end;

  -- 10 Duplicate: the same SOW line and period on another live invoice.
  select count(*) into dup from gov.invoice_lines x join gov.invoices i2 on i2.id = x.invoice_id
   where x.id <> ln.id and x.sow_line_id = ln.sow_line_id and i2.status <> 'superseded' and x.decision <> 'rejected' and not i2.credit_note
     and x.period_start is not distinct from ln.period_start and x.period_end is not distinct from ln.period_end and x.invoice_id <> ln.invoice_id;
  cks := cks || case when dup > 0
    then jsonb_build_object('check', 'duplicate', 'status', 'fail', 'detail', 'The same SOW line and period is on another invoice')
    else jsonb_build_object('check', 'duplicate', 'status', 'pass', 'detail', 'No duplicate found') end;

  -- FX: compare in contract currency; flag for FA when it differs.
  if eng.currency is not null and inv.currency <> eng.currency then
    cks := cks || jsonb_build_object('check', 'fx', 'status', 'fail', 'flag', 'currency_differs',
      'detail', format('Invoiced in %s; the contract is in %s (%s at the invoice-date rate)', inv.currency, eng.currency,
                       coalesce(gov.fx_to(ln.amount, inv.currency, eng.currency, inv.invoice_date)::text, 'no rate available')));
  end if;

  select jsonb_agg(c || jsonb_build_object('rule_version', add_check)) into cks from jsonb_array_elements(cks) c;
  res := case
    when exists (select 1 from jsonb_array_elements(cks) c where c ->> 'status' = 'fail') then 'exception'
    when exists (select 1 from jsonb_array_elements(cks) c where c ->> 'status' = 'insufficient') then 'insufficient_evidence'
    else 'matched' end;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoice_lines set checks = cks, result = res, checked_at = now() where id = p_line;
  perform set_config('gov.deciding', 'off', true);
  return jsonb_build_object('result', res, 'checks', cks);
end;
$$;
