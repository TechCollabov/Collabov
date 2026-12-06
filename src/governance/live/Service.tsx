import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CalendarPlus, Download, Plus, Upload } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, Note, Panel } from '../ui';
import { cx, inputClass, td, textareaClass, th } from '../lib';
import { EXCEPTION_KIND, fmtDate, listEngagementExceptions, money, respondException, useLoad, useMembers, type ExceptionRow } from './api';
import { cap } from './suppliersApi';
import {
  BAND_TONE, MEETING_KIND, OUTCOME_LABEL, OUTCOME_TONE, REPORT_TEMPLATE, SLA_PATTERN,
  addAssignment, addGovAction, addSla, changeRate, completeGovAction, correctTimesheet, decideTimesheet, endAssignment, isLocked,
  listAssignments, listEntries, listGovActions, listMeetings, listMeasurements, listReports, listRisks, listSlas, listTimesheets,
  meetingAction, newTimesheet, parseReportCsv, recalculate, resolveDispute, saveEntry, saveMinutes, scheduleGovernance, setSlaActive,
  submitReport, submitTimesheet, validateReport, type ReportIssue, supplierMeetings, teamCapacity, timesheetValue,
  type Assignment, type Meeting, type ReportRow, type SlaDefinition, type Timesheet,
} from './deliveryApi';
import { ErrorLine, Loaded, ReasonForm, SevChip, useAction } from './parts';
import { useCanReview, type EngCtx } from './Delivery';

const monthStart = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
const lastMonth = () => { const d = new Date(); return monthStart(new Date(d.getFullYear(), d.getMonth() - 1, 1)); };
const monthLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });

/* -------------------------------- Service levels -------------------------------- */

export function ServiceLevelsTab({ ctx }: { ctx: EngCtx }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const canReview = useCanReview(ctx);
  const data = useLoad(async () => {
    const [slas, measurements, reports] = await Promise.all([listSlas(ctx.id), listMeasurements(ctx.id), listReports(ctx.id)]);
    return { slas, measurements, reports };
  }, [ctx.id]);
  const [adding, setAdding] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [resolving, setResolving] = useState<string | null>(null);
  const reload = () => { void data.reload(); };
  const canUpload = ctx.side === 'supplier' || canReview;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[14px] text-gv-fg2">Each period's result is calculated from the service report with a versioned method. Missing inputs show as not calculable, never as a pass or breach. No credits are calculated yet.</p>
        {canReview && <Btn onClick={() => setAdding(a => !a)} icon={<Plus />}>Add service level</Btn>}
        {canUpload && <Btn variant="primary" icon={<Upload />} onClick={() => setUploading(u => !u)}>{ctx.side === 'customer' && ctx.participating ? 'Upload a report' : ctx.side === 'customer' ? 'Upload on the supplier\'s behalf' : 'Upload service report'}</Btn>}
      </div>
      <ErrorLine error={act.error} />
      {adding && <SlaForm ctx={ctx} onDone={() => { setAdding(false); reload(); }} />}
      <Loaded {...data} empty={d => d.slas.length === 0 && !adding && 'No service levels defined yet.'}>
        {({ slas, measurements, reports }) => {
          const periods = [...new Set(measurements.map(m => m.period_start))].sort().reverse().slice(0, 6);
          const disputed = reports.filter(r => r.status === 'disputed');
          return (
            <>
              {uploading && <ReportForm ctx={ctx} slas={slas} onDone={() => { setUploading(false); reload(); }} />}
              {disputed.length > 0 && (
                <Note tone="warn" icon="warn">
                  The customer's and supplier's figures differ for {monthLabel(disputed[0].period_start)}. The result is excluded from health until resolved.
                  {canReview && (
                    <span className="mt-2 flex flex-wrap gap-2">
                      {disputed.map(r => <Btn key={r.id} size="sm" onClick={() => setResolving(r.id)}>Use the {r.uploaded_side}'s figures…</Btn>)}
                    </span>
                  )}
                </Note>
              )}
              {resolving && <ReasonForm label="Why are these figures right?" cta="Resolve dispute" onCancel={() => setResolving(null)}
                                        onSubmit={async n => { await resolveDispute(resolving, n); toast('Dispute resolved; recalculated'); setResolving(null); reload(); }} />}
              <Panel pad={false} className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-[14px]">
                  <thead><tr><th className={th}>Service level</th><th className={th}>Target</th>{periods.map(p => <th key={p} className={th}>{monthLabel(p)}</th>)}{canReview && <th className={th} />}</tr></thead>
                  <tbody>
                    {slas.map(s => (
                      <tr key={s.id} className={cx(!s.active && 'opacity-60')}>
                        <td className={td}><b>{s.name}</b><span className="block text-[13px] text-gv-fg3">{SLA_PATTERN[s.pattern]} · {s.measurement_window}{s.exclusions.length ? ` · excludes ${s.exclusions.join(', ')}` : ''}</span></td>
                        <td className={td}>{s.direction === 'at_least' ? '≥' : '≤'} {s.target}{s.unit}</td>
                        {periods.map(p => {
                          const m = measurements.find(x => x.definition_id === s.id && x.period_start === p);
                          return <td key={p} className={td} title={m?.explanation}>{m ? <><Chip tone={OUTCOME_TONE[m.outcome]}>{m.result !== null ? `${m.result}${s.unit}` : OUTCOME_LABEL[m.outcome]}</Chip>{m.result !== null && m.outcome !== 'met' && <span className="block text-[12.5px] text-gv-fg3">{OUTCOME_LABEL[m.outcome]}</span>}</> : <span className="text-gv-fg3">—</span>}</td>;
                        })}
                        {canReview && <td className={td}><Btn size="sm" variant="ghost" onClick={() => void act.run(() => setSlaActive(s.id, !s.active), s.active ? 'Paused' : 'Resumed').then(reload)}>{s.active ? 'Pause' : 'Resume'}</Btn></td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
              {periods[0] && (
                <Panel className="flex flex-col gap-1.5">
                  <h3 className="text-[15px] font-semibold">How {monthLabel(periods[0])} was calculated</h3>
                  {measurements.filter(m => m.period_start === periods[0]).map(m => <p key={m.id} className="text-[14px] text-gv-fg2">{m.explanation} <span className="text-gv-fg3">(method {m.calc_version})</span></p>)}
                  {canReview && <div><Btn size="sm" variant="ghost" onClick={() => void act.run(() => recalculate(ctx.id, periods[0]), 'Recalculated').then(reload)}>Recalculate</Btn></div>}
                </Panel>
              )}
              {reports.length > 0 && <p className="text-[13.5px] text-gv-fg3">Reports: {reports.slice(0, 8).map(r => `${monthLabel(r.period_start)} by ${r.uploaded_side}${r.on_behalf ? ' (on behalf)' : ''}${r.late ? ', late' : ''}${r.status !== 'current' ? `, ${r.status}` : ''}`).join(' · ')}</p>}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

function SlaForm({ ctx, onDone }: { ctx: EngCtx; onDone: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [f, setF] = useState({ name: '', key: '', pattern: 'availability' as SlaDefinition['pattern'], target: '99.5', unit: '%', direction: 'at_least' as SlaDefinition['direction'], window: 'monthly' as SlaDefinition['measurement_window'], exclusions: '' });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const key = (f.key || f.name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    if (f.name.trim().length < 2 || !/^[a-z]/.test(key)) { act.setError('Name the service level (it gives the metric key used in reports).'); return; }
    if (isNaN(Number(f.target))) { act.setError('The target must be a number.'); return; }
    void act.run(() => addSla(ctx.tenant, ctx.id, {
      name: f.name.trim(), metric_key: key, pattern: f.pattern, target: Number(f.target), unit: f.pattern === 'count' ? '' : f.unit, direction: f.direction,
      measurement_window: f.window, exclusions: f.exclusions.split(',').map(x => x.trim()).filter(Boolean),
    }), 'Service level added').then(ok => { if (ok) onDone(); });
  };
  return (
    <Panel>
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-3">
        <Field label="Name"><input className={inputClass} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="Service availability" /></Field>
        <Field label="Metric key in reports"><input className={inputClass} value={f.key} onChange={e => setF({ ...f, key: e.target.value })} placeholder="availability" /></Field>
        <Field label="Pattern"><select className={inputClass} value={f.pattern} onChange={e => setF({ ...f, pattern: e.target.value as SlaDefinition['pattern'] })}>{Object.entries(SLA_PATTERN).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Target"><input className={inputClass} value={f.target} onChange={e => setF({ ...f, target: e.target.value })} /></Field>
        <Field label="Direction"><select className={inputClass} value={f.direction} onChange={e => setF({ ...f, direction: e.target.value as SlaDefinition['direction'] })}><option value="at_least">At least</option><option value="at_most">At most</option></select></Field>
        <Field label="Window"><select className={inputClass} value={f.window} onChange={e => setF({ ...f, window: e.target.value as SlaDefinition['measurement_window'] })}><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option></select></Field>
        <div className="md:col-span-3"><Field label="Allowed exclusions (comma separated keys the report may mark, e.g. planned_maintenance)"><input className={inputClass} value={f.exclusions} onChange={e => setF({ ...f, exclusions: e.target.value })} /></Field></div>
        <div className="flex justify-end gap-2 md:col-span-3"><Btn onClick={onDone}>Cancel</Btn><Btn type="submit" variant="primary" disabled={act.busy}>Add</Btn></div>
      </form>
      <ErrorLine error={act.error} />
    </Panel>
  );
}

function ReportForm({ ctx, slas, onDone }: { ctx: EngCtx; slas: SlaDefinition[]; onDone: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [period, setPeriod] = useState(lastMonth());
  const [vals, setVals] = useState<Record<string, { value: string; numerator: string; denominator: string }>>({});
  const n = (s: string | undefined) => (s === undefined || s.trim() === '' ? null : Number(s));
  // Check every row first; the customer sees nothing until the report is submitted.
  const [check, setCheck] = useState<{ rows: ReportRow[]; errors: ReportIssue[]; warnings: ReportIssue[] } | null>(null);
  const submit = (rows: ReportRow[]) => act.run(() => submitReport(ctx.id, period, rows), 'Report received; results calculated').then(ok => { if (ok) { setCheck(null); onDone(); } });
  const send = async (rows: ReportRow[]) => {
    let result: { errors: ReportIssue[]; warnings: ReportIssue[] } | null = null;
    const ok = await act.run(async () => { result = await validateReport(ctx.id, period, rows); });
    if (!ok || !result) return;
    const r: { errors: ReportIssue[]; warnings: ReportIssue[] } = result;
    if (r.errors.length === 0 && r.warnings.length === 0) { void submit(rows); return; }
    setCheck({ rows, ...r });
  };
  const manual = (e: FormEvent) => {
    e.preventDefault();
    void send(slas.filter(s => s.active).map(s => ({ metric_key: s.metric_key, value: n(vals[s.metric_key]?.value), numerator: n(vals[s.metric_key]?.numerator), denominator: n(vals[s.metric_key]?.denominator) })));
  };
  const fromFile = async (file: File) => {
    const parsed = parseReportCsv(await file.text(), period);
    if (parsed.errors.length) { act.setError(parsed.errors.join('; ')); return; }
    void send(parsed.rows);
  };
  return (
    <Panel className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Period (month)"><input type="month" className={inputClass} value={period.slice(0, 7)} onChange={e => setPeriod(`${e.target.value}-01`)} /></Field>
        <Field label="Template v1 CSV"><input type="file" accept=".csv,text/csv" className="text-[14px]" onChange={e => { const f = e.target.files?.[0]; if (f) void fromFile(f); }} /></Field>
        <a className="mb-2 inline-flex items-center gap-1 text-[14px] text-gv-accent underline" download="service-report-template-v1.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(REPORT_TEMPLATE)}`}><Download className="h-4 w-4" aria-hidden />Template</a>
      </div>
      <form onSubmit={manual} className="flex flex-col gap-2">
        <span className="text-[13.5px] text-gv-fg3">Or enter the figures. Percentages need the numerator and denominator; counts need the value.</span>
        {slas.filter(s => s.active).map(s => (
          <div key={s.id} className="grid items-end gap-2 md:grid-cols-[1.4fr_1fr_1fr]">
            <span className="pb-2 text-[14px] font-medium">{s.name} <span className="text-gv-fg3">({s.metric_key})</span></span>
            {s.pattern === 'count'
              ? <Field label="Value"><input className={inputClass} inputMode="decimal" value={vals[s.metric_key]?.value ?? ''} onChange={e => setVals({ ...vals, [s.metric_key]: { ...vals[s.metric_key], value: e.target.value } })} /></Field>
              : <>
                  <Field label="Numerator"><input className={inputClass} inputMode="decimal" value={vals[s.metric_key]?.numerator ?? ''} onChange={e => setVals({ ...vals, [s.metric_key]: { ...vals[s.metric_key], numerator: e.target.value } })} /></Field>
                  <Field label="Denominator"><input className={inputClass} inputMode="decimal" value={vals[s.metric_key]?.denominator ?? ''} onChange={e => setVals({ ...vals, [s.metric_key]: { ...vals[s.metric_key], denominator: e.target.value } })} /></Field>
                </>}
          </div>
        ))}
        <div className="flex justify-end gap-2"><Btn onClick={onDone}>Cancel</Btn><Btn type="submit" variant="primary" disabled={act.busy}>Check and submit</Btn></div>
      </form>
      {check && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl border-[0.5px] border-gv-line bg-gv-sunk p-3">
          <b className="text-[14.5px]">{check.errors.length ? 'Fix these rows before submitting' : 'Some periods will not be calculable'}</b>
          <ul className="flex flex-col gap-1 text-[14px]">
            {[...check.errors.map(e => ({ ...e, tone: 'bad' as const })), ...check.warnings.map(w => ({ ...w, tone: 'warn' as const }))].map((x, i) => (
              <li key={i} className="flex items-start gap-2">
                <Chip tone={x.tone} dot={false}>{x.row ? `Row ${x.row}` : 'Missing'}</Chip>
                <span>{x.metric_key && <b>{x.metric_key}: </b>}{x.message}</span>
              </li>
            ))}
          </ul>
          <p className="text-[13px] text-gv-fg3">Nothing has been sent. {check.errors.length ? 'Correct the figures and check again.' : 'You can add the missing figures, or submit as it is and the customer will see these periods as not calculable.'}</p>
          <div className="flex justify-end gap-2">
            <Btn onClick={() => setCheck(null)}>Back to the figures</Btn>
            {check.errors.length === 0 && <Btn variant="primary" disabled={act.busy} onClick={() => void submit(check.rows)}>Submit anyway</Btn>}
          </div>
        </div>
      )}
      <ErrorLine error={act.error} />
    </Panel>
  );
}

/* --------------------------------- Team and time --------------------------------- */

export function TeamTab({ ctx }: { ctx: EngCtx }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const canReview = useCanReview(ctx);
  const data = useLoad(async () => {
    const [people, sheets, capacity] = await Promise.all([listAssignments(ctx.id), listTimesheets(ctx.id), teamCapacity(ctx.id)]);
    return { people, sheets, capacity };
  }, [ctx.id]);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [rateFor, setRateFor] = useState<string | null>(null);
  const reload = () => { void data.reload(); };
  const canEditTeam = canReview || ctx.side === 'supplier';
  const canApprove = ctx.side === 'customer' && (canReview || ws.hasRole('finance'));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[14px] text-gv-fg2">Who is working, in what role, where and at what rate. Key-personnel changes need customer approval. Timesheets lock 5 business days after the period ends.</p>
        {canEditTeam && <Btn variant="primary" icon={<Plus />} onClick={() => setAdding(a => !a)}>Add person</Btn>}
      </div>
      <ErrorLine error={act.error} />
      {adding && <AssignmentForm ctx={ctx} onDone={() => { setAdding(false); reload(); }} />}
      <Loaded {...data} empty={d => d.people.length === 0 && !adding && 'Nobody assigned yet.'}>
        {({ people, sheets, capacity }) => (
          <>
            <Panel pad={false}>
              {people.map(a => {
                const cap0 = capacity.find(c => c.assignment_id === a.id);
                return (
                  <div key={a.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                    <div className="flex flex-wrap items-start gap-2">
                      <span className="min-w-0 flex-1">
                        <b className="block">{a.person_name}{a.key_personnel ? ' · key personnel' : ''}</b>
                        <span className="block text-[13.5px] text-gv-fg3">{a.role}{a.location ? ` · ${a.location}` : ''}{a.rate !== null ? ` · ${money(a.rate)} per ${a.rate_unit}` : ''} · {fmtDate(a.start_date)} to {a.end_date ? fmtDate(a.end_date) : 'open'}</span>
                        {cap0 && (cap0.booked_hours > 0 || cap0.used_hours > 0) && <span className="block text-[13.5px] text-gv-fg2">Capacity: {cap0.used_hours} of {cap0.booked_hours} booked hours used{cap0.absence_days ? ` · ${cap0.absence_days} absence days` : ''}</span>}
                      </span>
                      <Chip tone={a.status === 'active' ? 'good' : a.status === 'pending_approval' ? 'warn' : 'neutral'}>{a.status === 'pending_approval' ? 'Awaiting approval' : cap(a.status)}</Chip>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {a.status !== 'rejected' && a.status !== 'pending_approval' && <Btn size="sm" onClick={() => setOpen(open === a.id ? null : a.id)}>Timesheets</Btn>}
                      {canReview && a.status === 'active' && <Btn size="sm" variant="ghost" onClick={() => setRateFor(rateFor === a.id ? null : a.id)}>Change rate…</Btn>}
                      {canEditTeam && a.status === 'active' && <Btn size="sm" variant="ghost" onClick={() => void act.run(() => endAssignment(a.id, new Date().toISOString().slice(0, 10)), 'Assignment ended').then(reload)}>End assignment</Btn>}
                    </div>
                    {rateFor === a.id && <RateForm a={a} onDone={() => { setRateFor(null); reload(); }} />}
                    {open === a.id && <Timesheets ctx={ctx} a={a} sheets={sheets.filter(s => s.assignment_id === a.id)} canApprove={canApprove} onChanged={reload} />}
                  </div>
                );
              })}
            </Panel>
          </>
        )}
      </Loaded>
    </div>
  );
}

function AssignmentForm({ ctx, onDone }: { ctx: EngCtx; onDone: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [f, setF] = useState({ name: '', email: '', role: '', rate: '', unit: 'day' as 'day' | 'hour', location: '', start: '', end: '', key: false, hours: '' });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.name.trim().length < 2 || f.role.trim().length < 2 || !f.start) { act.setError('Name, role and start date are needed.'); return; }
    void act.run(() => addAssignment(ctx.tenant, ctx.id, {
      person_name: f.name.trim(), person_email: f.email.trim() || null, role: f.role.trim(), rate: f.rate ? Number(f.rate) : null, rate_unit: f.unit,
      location: f.location.trim() || null, start_date: f.start, end_date: f.end || null, key_personnel: f.key, booked_hours_per_week: f.hours ? Number(f.hours) : null,
    }), f.key ? 'Sent for customer approval' : 'Added').then(ok => { if (ok) onDone(); });
  };
  return (
    <Panel>
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-3">
        <Field label="Name"><input className={inputClass} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Email"><input type="email" className={inputClass} value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Role"><input className={inputClass} value={f.role} onChange={e => setF({ ...f, role: e.target.value })} /></Field>
        <Field label="Rate"><input className={inputClass} inputMode="decimal" value={f.rate} onChange={e => setF({ ...f, rate: e.target.value })} /></Field>
        <Field label="Per"><select className={inputClass} value={f.unit} onChange={e => setF({ ...f, unit: e.target.value as 'day' | 'hour' })}><option value="day">Day</option><option value="hour">Hour</option></select></Field>
        <Field label="Work location"><input className={inputClass} value={f.location} onChange={e => setF({ ...f, location: e.target.value })} /></Field>
        <Field label="Start"><input type="date" className={inputClass} value={f.start} onChange={e => setF({ ...f, start: e.target.value })} /></Field>
        <Field label="End (optional)"><input type="date" className={inputClass} value={f.end} onChange={e => setF({ ...f, end: e.target.value })} /></Field>
        <Field label="Booked hours a week"><input className={inputClass} inputMode="decimal" value={f.hours} onChange={e => setF({ ...f, hours: e.target.value })} /></Field>
        <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-3">
          <Checkbox showLabel checked={f.key} onChange={v => setF({ ...f, key: v })} label="Key personnel (needs customer approval)" />
          <span className="flex gap-2"><Btn onClick={onDone}>Cancel</Btn><Btn type="submit" variant="primary" disabled={act.busy}>Add</Btn></span>
        </div>
      </form>
      <ErrorLine error={act.error} />
    </Panel>
  );
}

function RateForm({ a, onDone }: { a: Assignment; onDone: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [rate, setRate] = useState(String(a.rate ?? ''));
  const [from, setFrom] = useState(new Date().toISOString().slice(0, 10));
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2 rounded-xl bg-gv-sunk p-3">
      <Field label={`New rate per ${a.rate_unit}`}><input className={inputClass} inputMode="decimal" value={rate} onChange={e => setRate(e.target.value)} /></Field>
      <Field label="Applies from"><input type="date" className={inputClass} value={from} onChange={e => setFrom(e.target.value)} /></Field>
      <Btn variant="primary" onClick={() => void act.run(() => changeRate(a.id, Number(rate), from), 'Rate changed; time is valued at the rate on each day').then(ok => { if (ok) onDone(); })}>Save</Btn>
      <ErrorLine error={act.error} />
    </div>
  );
}

const days = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d = new Date(d.getTime() + 86400000)) out.push(d.toISOString().slice(0, 10));
  return out;
};

function Timesheets({ ctx, a, sheets, canApprove, onChanged }: { ctx: EngCtx; a: Assignment; sheets: Timesheet[]; canApprove: boolean; onChanged: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const [start, setStart] = useState(new Date().toISOString().slice(0, 10));
  const [kind, setKind] = useState<'weekly' | 'monthly'>('weekly');
  const [open, setOpen] = useState<string | null>(sheets.find(s => s.status === 'draft')?.id ?? null);
  return (
    <div className="mt-2 flex flex-col gap-2 rounded-xl bg-gv-sunk p-3">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="New timesheet for"><input type="date" className={inputClass} value={start} onChange={e => setStart(e.target.value)} /></Field>
        <Field label="Period"><select className={inputClass} value={kind} onChange={e => setKind(e.target.value as 'weekly' | 'monthly')}><option value="weekly">Week</option><option value="monthly">Month</option></select></Field>
        <Btn icon={<CalendarPlus />} onClick={() => void act.run(async () => { const id = await newTimesheet(ctx.tenant, ctx.id, a.id, kind, start); setOpen(id); }, 'Timesheet started').then(onChanged)}>Start</Btn>
      </div>
      <ErrorLine error={act.error} />
      {sheets.map(t => (
        <div key={t.id} className="rounded-lg bg-gv-surface px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="min-w-0 flex-1 text-left font-medium" onClick={() => setOpen(open === t.id ? null : t.id)}>
              {fmtDate(t.period_start)} to {fmtDate(t.period_end)}{t.corrects_id ? ' · correction' : ''}{t.late ? ' · late' : ''}
            </button>
            {isLocked(t) && t.status !== 'superseded' && <Chip tone="neutral" dot={false}>Locked</Chip>}
            <Chip tone={t.status === 'approved' ? 'good' : t.status === 'rejected' ? 'bad' : t.status === 'submitted' ? 'warn' : 'neutral'}>{cap(t.status)}</Chip>
          </div>
          {open === t.id && <TimesheetEditor t={t} a={a} canApprove={canApprove && t.submitted_by !== ws.userId} onChanged={onChanged} onCorrection={id => setOpen(id)} />}
        </div>
      ))}
    </div>
  );
}

function TimesheetEditor({ t, a, canApprove, onChanged, onCorrection }: { t: Timesheet; a: Assignment; canApprove: boolean; onChanged: () => void; onCorrection: (id: string) => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const entries = useLoad(async () => ({ list: await listEntries(t.id), value: await timesheetValue(t.id) }), [t.id]);
  const [rejecting, setRejecting] = useState(false);
  const editable = (t.status === 'draft' || t.status === 'rejected') && !isLocked(t);
  const shown = days(t.period_start, t.period_end).filter(d => d >= a.start_date && (!a.end_date || d <= a.end_date));
  const reload = () => { void entries.reload(); };
  return (
    <Loaded {...entries}>
      {({ list, value }) => (
        <div className="mt-2 flex flex-col gap-2">
          {t.decision_note && <Note tone={t.status === 'rejected' ? 'bad' : 'neutral'} icon="info">{t.decision_note}</Note>}
          <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
            {shown.map(d => {
              const e = list.find(x => x.work_date === d);
              return <DayCell key={`${d}-${e?.hours ?? ''}-${e?.absence_reason ?? ''}`} day={d} hours={e?.hours ?? 0} absence={e?.absence_reason ?? ''} disabled={!editable}
                              onSave={(h, r) => act.run(() => saveEntry(t.id, d, h, r, e?.id)).then(reload)} />;
            })}
          </div>
          <span className="text-[13.5px] text-gv-fg2">{list.reduce((s, x) => s + Number(x.hours), 0)} hours · valued at {money(value)} (rate valid on each day)</span>
          <div className="flex flex-wrap gap-2">
            {editable && <Btn size="sm" variant="primary" onClick={() => void act.run(() => submitTimesheet(t.id), 'Submitted for approval').then(onChanged)}>Submit</Btn>}
            {canApprove && t.status === 'submitted' && <Btn size="sm" variant="primary" onClick={() => void act.run(() => decideTimesheet(t.id, 'approved', null), 'Approved').then(onChanged)}>Approve</Btn>}
            {canApprove && t.status === 'submitted' && <Btn size="sm" variant="danger" onClick={() => setRejecting(true)}>Return…</Btn>}
            {isLocked(t) && t.status !== 'superseded' && <Btn size="sm" onClick={() => void act.run(async () => onCorrection(await correctTimesheet(t.id)), 'Correction started').then(onChanged)}>Submit a correcting timesheet</Btn>}
          </div>
          {isLocked(t) && <p className="text-[13.5px] text-gv-fg3">This period is locked. Changes go on a correcting timesheet.</p>}
          {rejecting && <ReasonForm label="What needs correcting?" cta="Return" tone="danger" onCancel={() => setRejecting(false)}
                                    onSubmit={async n => { await decideTimesheet(t.id, 'rejected', n); toast('Returned'); setRejecting(false); onChanged(); }} />}
          <ErrorLine error={act.error} />
        </div>
      )}
    </Loaded>
  );
}

function DayCell({ day, hours, absence, disabled, onSave }: { day: string; hours: number; absence: string; disabled: boolean; onSave: (h: number, r: string | null) => void }) {
  const [h, setH] = useState(String(hours || ''));
  const [r, setR] = useState(absence);
  const dirty = Number(h || 0) !== Number(hours) || r !== absence;
  const label = new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <div className="flex flex-col gap-1 rounded-lg border-[0.5px] border-gv-line p-2">
      <span className="text-[13px] font-medium">{label}</span>
      <div className="flex gap-1">
        <input aria-label={`Hours on ${label}`} className={cx(inputClass, 'w-16')} inputMode="decimal" value={h} disabled={disabled} onChange={e => setH(e.target.value)} placeholder="0" />
        <input aria-label={`Absence on ${label}`} className={inputClass} value={r} disabled={disabled} onChange={e => setR(e.target.value)} placeholder="Absence reason" />
      </div>
      {dirty && !disabled && <Btn size="sm" onClick={() => onSave(Number(h || 0), r.trim() || null)}>Save</Btn>}
    </div>
  );
}

/* ---------------------------------- Governance ---------------------------------- */

export function GovernanceTab({ ctx }: { ctx: EngCtx }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const canReview = useCanReview(ctx);
  const data = useLoad(async () => ({ meetings: await listMeetings(ctx.id), actions: await listGovActions(ctx.id) }), [ctx.id]);
  const [open, setOpen] = useState<string | null>(null);
  const reload = () => { void data.reload(); };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[14px] text-gv-fg2">Monthly service reviews, and quarterly business reviews for high and critical suppliers. The pack is drafted 5 business days before; minutes reach the supplier only after approval.</p>
        {canReview && <Btn variant="primary" icon={<CalendarPlus />} onClick={() => void act.run(async () => { const n = await scheduleGovernance(ctx.id, 3); toast(n ? `${n} meetings scheduled` : 'Already scheduled'); }).then(reload)}>Schedule next 3 months</Btn>}
      </div>
      <ErrorLine error={act.error} />
      <Loaded {...data} empty={d => d.meetings.length === 0 && 'No governance meetings scheduled.'}>
        {({ meetings, actions }) => (
          <>
            <Panel pad={false}>
              {meetings.map(m => (
                <div key={m.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === m.id ? null : m.id)}>
                      <b className="block">{MEETING_KIND[m.kind]} · {fmtDate(m.scheduled_for)}</b>
                      <span className="block text-[13.5px] text-gv-fg3">Pack {m.pack_status.replace('_', ' ')} · minutes {m.minutes_status}{m.rescheduled_from ? ` · moved from ${fmtDate(m.rescheduled_from)}` : ''}</span>
                    </button>
                    <Chip tone={m.status === 'held' ? 'good' : m.status === 'cancelled' ? 'neutral' : 'accent'}>{cap(m.status)}</Chip>
                  </div>
                  {open === m.id && <MeetingDetail m={m} ctx={ctx} canReview={canReview} actions={actions.filter(a => a.meeting_id === m.id)} onChanged={reload} />}
                </div>
              ))}
            </Panel>
            {actions.length > 0 && (
              <Panel pad={false}>
                <h3 className="px-3.5 pt-3 text-[15px] font-semibold">Actions</h3>
                {actions.map(a => (
                  <div key={a.id} className="flex items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                    <span className="min-w-0 flex-1"><b className={cx(a.status === 'done' && 'text-gv-fg3 line-through')}>{a.title}</b><span className="block text-[13.5px] text-gv-fg3">{a.owner_side} · due {fmtDate(a.due_date)}{a.shared ? ' · shared' : ''}</span></span>
                    <Checkbox checked={a.status === 'done'} label={`Done: ${a.title}`} onChange={v => void act.run(() => completeGovAction(a.id, v)).then(reload)} />
                  </div>
                ))}
              </Panel>
            )}
          </>
        )}
      </Loaded>
    </div>
  );
}

function MeetingDetail({ m, ctx, canReview, actions, onChanged }: { m: Meeting; ctx: EngCtx; canReview: boolean; actions: { id: string; title: string }[]; onChanged: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [minutes, setMinutes] = useState(m.minutes ?? '');
  const [date, setDate] = useState('');
  const [action, setAction] = useState({ title: '', side: 'supplier' as 'customer' | 'supplier', due: '' });
  const [cancelling, setCancelling] = useState(false);
  const run = (fn: () => Promise<unknown>, ok: string) => act.run(fn, ok).then(onChanged);
  const pack = m.pack as Record<string, unknown> | null;
  return (
    <div className="mt-2 flex flex-col gap-2.5 rounded-xl bg-gv-sunk p-3">
      {pack ? (
        <KV rows={[
          ['Health', String(pack.health ?? '—')],
          ['Work', Object.entries((pack.work as Record<string, number>) ?? {}).map(([k, v]) => `${v} ${k.replace(/_/g, ' ')}`).join(', ') || 'none'],
          ['Evidence to review', String(pack.evidence_to_review ?? 0)],
          ['Acceptance', ((pack.acceptance as { line: string; status: string }[]) ?? []).map(a => `${a.line}: ${a.status}`).join('; ') || 'none'],
          ['Service levels', ((pack.service_levels as { sla: string; outcome: string; result: number | null }[]) ?? []).map(s => `${s.sla}: ${s.result ?? '—'} (${s.outcome})`).join('; ') || 'no results'],
          ['Open exceptions', ((pack.exceptions as { ref: string; title: string; severity: string }[]) ?? []).map(x => `${x.ref} ${x.title} (${x.severity})`).join('; ') || 'none'],
          ['Risks', ((pack.risks as { ref: string; title: string; band: string }[]) ?? []).map(r => `${r.ref} ${r.title} (${r.band})`).join('; ') || 'none'],
          ['Open actions', String(((pack.actions as unknown[]) ?? []).length)],
        ]} />
      ) : <p className="text-[14px] text-gv-fg3">The pack is drafted automatically 5 business days before the meeting.</p>}
      {canReview && (
        <div className="flex flex-wrap gap-2">
          <Btn size="sm" onClick={() => void run(() => meetingAction(m.id, 'draft_pack'), 'Pack refreshed')}>{pack ? 'Refresh pack' : 'Draft pack now'}</Btn>
          {m.pack_status === 'draft' && <Btn size="sm" onClick={() => void run(() => meetingAction(m.id, 'approve_pack'), 'Pack approved')}>Approve pack</Btn>}
          {m.status === 'scheduled' && <Btn size="sm" variant="ghost" onClick={() => setCancelling(true)}>Cancel…</Btn>}
        </div>
      )}
      {canReview && m.status === 'scheduled' && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label={`Reschedule (by ${fmtDate(m.window_end)})`}><input type="date" className={inputClass} value={date} onChange={e => setDate(e.target.value)} /></Field>
          <Btn size="sm" onClick={() => void run(() => meetingAction(m.id, 'reschedule', date), 'Rescheduled')} disabled={!date}>Move</Btn>
        </div>
      )}
      {cancelling && <ReasonForm label="Why is it cancelled?" cta="Cancel meeting" tone="danger" onCancel={() => setCancelling(false)}
                                 onSubmit={async n => { await meetingAction(m.id, 'cancel', null, n); toast('Cancelled'); setCancelling(false); onChanged(); }} />}
      <Field label={m.minutes_status === 'approved' ? 'Minutes (approved and shared with the supplier)' : 'Minutes (internal until approved)'}>
        <textarea className={textareaClass} rows={4} value={minutes} disabled={!canReview || m.minutes_status === 'approved'} onChange={e => setMinutes(e.target.value)} />
      </Field>
      {canReview && m.minutes_status !== 'approved' && (
        <div className="flex flex-wrap gap-2">
          <Btn size="sm" onClick={() => void run(() => saveMinutes(m.id, minutes), 'Minutes saved')}>Save draft</Btn>
          <Btn size="sm" variant="primary" disabled={!minutes.trim()} onClick={() => void run(async () => { await saveMinutes(m.id, minutes); await meetingAction(m.id, 'approve_minutes'); }, 'Minutes approved and shared')}>Approve and share</Btn>
        </div>
      )}
      {actions.length > 0 && <p className="text-[13.5px] text-gv-fg2">Actions from this meeting: {actions.map(a => a.title).join('; ')}</p>}
      {canReview && (
        <form className="grid gap-2 md:grid-cols-[1fr_140px_160px_auto] md:items-end"
              onSubmit={e => { e.preventDefault(); if (action.title.trim().length > 1) void run(() => addGovAction(ctx.tenant, ctx.id, { title: action.title.trim(), meeting_id: m.id, owner_side: action.side, due_date: action.due || null }), 'Action added').then(() => setAction({ title: '', side: 'supplier', due: '' })); }}>
          <Field label="New action"><input className={inputClass} value={action.title} onChange={e => setAction({ ...action, title: e.target.value })} /></Field>
          <Field label="Owner"><select className={inputClass} value={action.side} onChange={e => setAction({ ...action, side: e.target.value as 'customer' | 'supplier' })}><option value="supplier">Supplier</option><option value="customer">Customer</option></select></Field>
          <Field label="Due"><input type="date" className={inputClass} value={action.due} onChange={e => setAction({ ...action, due: e.target.value })} /></Field>
          <Btn type="submit" size="sm">Add</Btn>
        </form>
      )}
      <ErrorLine error={act.error} />
    </div>
  );
}

/** The supplier's view of governance: dates, approved minutes and shared actions. */
export function SupplierMeetingsTab({ ctx }: { ctx: EngCtx }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => ({ meetings: await supplierMeetings(ctx.id), actions: await listGovActions(ctx.id) }), [ctx.id]);
  return (
    <Loaded {...data} empty={d => d.meetings.length === 0 && 'No governance meetings scheduled yet.'}>
      {({ meetings, actions }) => (
        <div className="flex flex-col gap-3">
          <Panel pad={false}>
            {meetings.map(m => (
              <div key={m.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                <b>{MEETING_KIND[m.kind]} · {fmtDate(m.scheduled_for)}</b> <Chip tone={m.status === 'held' ? 'good' : 'accent'}>{cap(m.status)}</Chip>
                {m.minutes ? <p className="mt-1 whitespace-pre-wrap text-[14px] text-gv-fg2">{m.minutes}</p> : <p className="mt-1 text-[13.5px] text-gv-fg3">Minutes appear here once the customer approves them.</p>}
              </div>
            ))}
          </Panel>
          {actions.length > 0 && (
            <Panel pad={false}>
              <h3 className="px-3.5 pt-3 text-[15px] font-semibold">Agreed actions</h3>
              {actions.map(a => (
                <div key={a.id} className="flex items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                  <span className="min-w-0 flex-1"><b className={cx(a.status === 'done' && 'text-gv-fg3 line-through')}>{a.title}</b><span className="block text-[13.5px] text-gv-fg3">{a.owner_side === 'supplier' ? 'Yours' : 'Customer'} · due {fmtDate(a.due_date)}</span></span>
                  {a.owner_side === 'supplier' && <Checkbox checked={a.status === 'done'} label={`Done: ${a.title}`} onChange={v => void act.run(() => completeGovAction(a.id, v)).then(() => data.reload())} />}
                </div>
              ))}
            </Panel>
          )}
          <ErrorLine error={act.error} />
        </div>
      )}
    </Loaded>
  );
}

/* ---------------------------- Exceptions and risks ---------------------------- */

export function IssuesTab({ ctx }: { ctx: EngCtx }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(ws.workspace.id);
  const data = useLoad(async () => ({
    exceptions: await listEngagementExceptions(ctx.id),
    risks: ctx.side === 'customer' ? await listRisks(ctx.tenant, { engagement: ctx.id }) : [],
  }), [ctx.id, ctx.side]);
  const [responding, setResponding] = useState<string | null>(null);
  return (
    <Loaded {...data}>
      {({ exceptions, risks }) => (
        <div className="flex flex-col gap-3">
          <Panel pad={false}>
            <h3 className="px-3.5 pt-3 text-[15px] font-semibold">{ctx.side === 'supplier' ? 'Exceptions raised to you' : 'Exceptions'}</h3>
            {exceptions.length === 0 && <p className="px-3.5 pb-3 pt-1 text-gv-fg3">None.</p>}
            {exceptions.map((e: ExceptionRow) => (
              <div key={e.id} className="border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                <div className="flex flex-wrap items-center gap-2">
                  <SevChip s={e.severity} />
                  {ctx.side === 'customer'
                    ? <Link className="min-w-0 flex-1 font-semibold hover:underline" to={`/app/exceptions/${e.id}`}>{e.ref} · {e.title}</Link>
                    : <b className="min-w-0 flex-1">{e.ref} · {e.title}</b>}
                  <Chip tone={['closed', 'waived', 'resolved'].includes(e.status) ? 'good' : 'warn'}>{cap(e.status)}</Chip>
                </div>
                <span className="block text-[13.5px] text-gv-fg3">{EXCEPTION_KIND[e.kind] ?? e.kind}{e.response_due && e.status === 'raised' ? ` · response due ${fmtDate(e.response_due)}` : ''}{e.escalation_level ? ` · escalation level ${e.escalation_level}` : ''}{ctx.side === 'customer' ? ` · owner ${name(e.owner_user)}` : ''}</span>
                {ctx.side === 'supplier' && e.detail && <p className="mt-1 whitespace-pre-wrap text-[14px] text-gv-fg2">{e.detail}</p>}
                {e.supplier_response && <p className="mt-1 text-[14px] text-gv-fg2">Response: {e.supplier_response}</p>}
                {ctx.side === 'supplier' && e.status === 'raised' && (
                  responding === e.id
                    ? <div className="mt-2"><ReasonForm label="Your response" cta="Send response" onCancel={() => setResponding(null)} onSubmit={async r => { await respondException(e.id, r); toast('Response sent'); setResponding(null); void data.reload(); }} /></div>
                    : <div className="mt-2"><Btn size="sm" variant="primary" onClick={() => setResponding(e.id)}>Respond</Btn></div>
                )}
              </div>
            ))}
          </Panel>
          {ctx.side === 'customer' && (
            <Panel pad={false}>
              <div className="flex items-center px-3.5 pt-3"><h3 className="min-w-0 flex-1 text-[15px] font-semibold">Risks (customer only)</h3><Link className="text-[14px] text-gv-accent hover:underline" to="/app/risks">Risk register</Link></div>
              {risks.length === 0 && <p className="px-3.5 pb-3 pt-1 text-gv-fg3">No risks recorded for this engagement.</p>}
              {risks.map(r => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                  <span className="min-w-0 flex-1"><b>{r.ref} · {r.title}</b><span className="block text-[13.5px] text-gv-fg3">owner {name(r.owner_user)} · review {fmtDate(r.review_date)}</span></span>
                  <Chip tone={BAND_TONE[r.band]}>{cap(r.band)}{r.score ? ` · ${r.score}` : ''}</Chip>
                </div>
              ))}
            </Panel>
          )}
          <ErrorLine error={act.error} />
        </div>
      )}
    </Loaded>
  );
}
