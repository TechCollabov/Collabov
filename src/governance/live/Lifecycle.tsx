import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useWorkspace, gov } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, td, textareaClass, th, trClick } from '../lib';
import { fmtDate, fmtDateTime, money, useLoad, useMembers } from './api';
import { importDocument } from '../contracts/api';
import { ErrorLine, Loaded, MemberSelect, ReasonForm, useAction } from './parts';
import {
  EXIT_ITEM_TONE, EXIT_KIND, NOTICE_KIND, RENEWAL_DECISION,
  acceptExitCertificate, completeExit, completeExitItem, confirmRenewalBrief, createResourcingDemand, draftExitPlan, draftRenewalBrief,
  finalInvoiceReconciliation, getExitPlan, getRenewal, listContractNotices, listExitItems, listExitPlans, listRenewals, markExitItemIssue,
  markNegotiationDone, markSupplierExited, noticeAddress, recordNoticeSent, recordProtectiveChoice, recordRenewalDecision, requestContractNotice,
  revokeAccessGrant, setHypercare, startEarlyTermination, updateExitItem, writeReview, listReviewsWritten, REVIEW_STATUS,
  type ContractNotice, type ExitItem, type RenewalDecision,
} from './lifecycleApi';

const DECISIONS = Object.keys(RENEWAL_DECISION) as RenewalDecision[];

export function RenewalsPage() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const navigate = useNavigate();
  const [view, setView] = useState<'renewals' | 'exits'>('renewals');
  const data = useLoad(() => listRenewals(tenant), [tenant]);
  const exits = useLoad(() => listExitPlans(tenant), [tenant]);
  return (
    <>
      <PageHeader title="Renewals and exits" sub="A brief is drafted 90 business days before each action-by date. Decide renew, renegotiate, re-source or exit before that date. Start one early from Key dates." />
      <div className="mb-3"><Tabs id="renewal-view" value={view} onChange={setView} items={[['renewals', 'Renewals'], ['exits', 'Exit plans']]} /></div>
      {view === 'renewals' ? (
        <Loaded {...data} empty={d => d.length === 0 && <>No renewals yet. They start automatically, or from <Link className="underline" to="/app/key-dates">Key dates</Link>.</>}>
          {list => (
            <Panel pad={false}>
              <table className="w-full text-[14px]">
                <thead><tr>{['Renewal', 'Supplier', 'Act by', 'Decision', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>{list.map(r => (
                  <tr key={r.id} className={trClick} onClick={() => navigate(`/app/renewals/${r.id}`)}>
                    <td className={td}><b>{r.ref} · {r.title}</b></td>
                    <td className={td}>{r.supplier?.name ?? '—'}</td>
                    <td className={td}>{fmtDate(r.action_by)}{r.late && <> <Chip tone="bad">Late</Chip></>}</td>
                    <td className={td}>{r.decision ? RENEWAL_DECISION[r.decision] : '—'}</td>
                    <td className={td}><Chip tone={r.status === 'decided' ? 'good' : r.status === 'pending_approval' ? 'accent' : 'warn'}>{r.status === 'open' ? 'Open' : r.status === 'pending_approval' ? 'Awaiting approval' : r.status === 'decided' ? 'Decided' : 'Closed'}</Chip></td>
                  </tr>
                ))}</tbody>
              </table>
            </Panel>
          )}
        </Loaded>
      ) : (
        <Loaded {...exits} empty={d => d.length === 0 && 'No exit plans. Start one from an engagement’s Lifecycle tab or a renewal decided as exit.'}>
          {list => (
            <Panel pad={false}>
              <table className="w-full text-[14px]">
                <thead><tr>{['Exit plan', 'Engagement', 'Kind', 'Cut-over', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>{list.map(x => (
                  <tr key={x.id} className={trClick} onClick={() => navigate(`/app/exits/${x.id}`)}>
                    <td className={td}><b>{x.ref} · {x.supplier?.name}</b></td>
                    <td className={td}>{x.engagement?.ref} {x.engagement?.title}</td>
                    <td className={td}>{EXIT_KIND[x.kind]}</td>
                    <td className={td}>{fmtDate(x.cutover_date)}</td>
                    <td className={td}><Chip tone={x.status === 'completed' ? 'good' : 'warn'}>{x.status === 'completed' ? 'Completed' : 'Open'}</Chip></td>
                  </tr>
                ))}</tbody>
              </table>
            </Panel>
          )}
        </Loaded>
      )}
    </>
  );
}

export function RenewalDetailPage() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const navigate = useNavigate();
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(ws.workspace.id);
  const data = useLoad(async () => {
    const r = await getRenewal(id);
    const [notices, address] = await Promise.all([listContractNotices({ renewal: id }), r.agreement_id ? noticeAddress(r.agreement_id).catch(() => null) : Promise.resolve(null)]);
    return { r, notices, address };
  }, [id]);
  const [ask, setAsk] = useState<null | 'decide' | 'notice' | 'negotiated' | 'protective' | 'resource' | 'exit'>(null);
  const [d, setD] = useState<{ decision: RenewalDecision; value: string }>({ decision: 'renew', value: '' });
  const [noticeKind, setNoticeKind] = useState<ContractNotice['kind']>('non_renewal');
  const [choice, setChoice] = useState<'protective_notice' | 'accept_auto_renewal'>('protective_notice');
  const [incumbent, setIncumbent] = useState(true);
  const done = (ok: boolean) => { if (ok) { setAsk(null); void data.reload(); } };
  const can = ws.hasRole('org_admin', 'vendor_lead', 'contract_manager', 'procurement');
  return (
    <>
      <Link to="/app/renewals" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All renewals</Link>
      <Loaded {...data}>
        {({ r, notices, address }) => {
          const b = r.brief ?? {};
          const decided = r.status === 'decided';
          return (
            <div className="flex flex-col gap-3.5">
              <PageHeader eyebrow={r.engagement ? <Link className="hover:underline" to={`/app/engagements/${r.engagement_id}`}>{r.engagement.ref} · {r.engagement.title}</Link> : r.supplier?.name}
                          title={`${r.ref} · ${r.title}`} aside={<span className="flex gap-1.5">{r.late && <Chip tone="bad">Decided late</Chip>}<Chip tone={decided ? 'good' : 'warn'}>{decided ? RENEWAL_DECISION[r.decision!] : `Act by ${fmtDate(r.action_by)}`}</Chip></span>} />
              <Panel>
                <div className="mb-2 flex items-center gap-2">
                  <h2 className="flex-1 text-[15.5px] font-semibold">Renewal brief</h2>
                  {r.brief_confirmed_at ? <Chip tone="good">Confirmed {fmtDate(r.brief_confirmed_at)}</Chip> : <Chip tone="ai">Drafted from the record: confirm it</Chip>}
                  {can && !decided && <Btn size="sm" icon={<RefreshCw />} onClick={() => void act.run(() => draftRenewalBrief(r.id), 'Brief redrafted').then(done)}>Redraft</Btn>}
                  {can && !r.brief_confirmed_at && <Btn size="sm" variant="primary" onClick={() => void act.run(() => confirmRenewalBrief(r.id), 'Brief confirmed').then(done)}>Confirm brief</Btn>}
                </div>
                <KV rows={[
                  ['Key date', `${fmtDate(r.key_date)} (act by ${fmtDate(r.action_by)})`],
                  ['Owner', name(r.owner_user)],
                  ['Contract value', money(b.contract_value ?? null, r.engagement?.currency)],
                  ['Spend, last 12 months', money(b.spend_12m ?? null, r.engagement?.currency)],
                  ['Performance', b.performance ? `${b.performance.months} months: ${b.performance.sla_met} SLAs met, ${b.performance.sla_breached} breached; ${b.performance.first_time_acceptances} of ${b.performance.acceptances} accepted first time` : 'No performance history'],
                  ['Exceptions', b.exceptions ? `${b.exceptions.open} open${b.exceptions.closed != null ? `, ${b.exceptions.closed} closed` : ''}` : '—'],
                  ['Disputes open', String(b.disputes?.open ?? 0)],
                  ['Compliance', b.compliance && Object.keys(b.compliance).length ? Object.entries(b.compliance).map(([k, v]) => `${v} ${k.replace(/_/g, ' ')}`).join(', ') : '—'],
                ]} />
                {b.options && <ul className="mt-3 grid gap-2 md:grid-cols-2">{b.options.map(o => <li key={o.option} className="rounded-xl bg-gv-sunk p-2.5 text-[14px]"><b>{RENEWAL_DECISION[o.option]}</b><span className="block text-gv-fg3">{o.note}</span></li>)}</ul>}
              </Panel>
              <Panel>
                <h2 className="mb-2 text-[15.5px] font-semibold">Decision</h2>
                {r.decision ? (
                  <KV rows={[['Decision', RENEWAL_DECISION[r.decision]], ['Next-term value', money(r.next_term_value, r.engagement?.currency)], ['Reason', r.decision_reason ?? '—'],
                             ['Decided', r.decided_at ? fmtDateTime(r.decided_at) : 'Awaiting approval'],
                             ...(r.decision === 'renegotiate' ? [['Negotiation', r.negotiation_done ? 'Done' : r.protective_choice ? `Not finished: ${r.protective_choice === 'protective_notice' ? 'protective notice' : 'accept auto-renewal'}` : 'In progress'] as [string, string]] : [])]} />
                ) : <p className="text-[14px] text-gv-fg3">No decision yet.</p>}
                {r.approval_request_id && r.status === 'pending_approval' && <div className="mt-2"><Link to={`/app/approvals/${r.approval_request_id}`}><Btn>Open the approval</Btn></Link></div>}
                {can && (
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    {r.status === 'open' && <Btn variant="primary" onClick={() => setAsk('decide')}>Record a decision</Btn>}
                    {decided && r.decision === 'renegotiate' && !r.negotiation_done && <Btn onClick={() => setAsk('negotiated')}>Negotiation done</Btn>}
                    {decided && r.decision === 'renegotiate' && !r.negotiation_done && ws.hasRole('vendor_lead') && <Btn onClick={() => setAsk('protective')}>Protective choice</Btn>}
                    {decided && r.decision === 'resource' && r.engagement_id && <Btn onClick={() => setAsk('resource')}>Start re-sourcing</Btn>}
                    {decided && r.decision === 'exit' && r.engagement_id && <Btn onClick={() => setAsk('exit')}>Plan the exit</Btn>}
                    {r.agreement_id && <Btn onClick={() => setAsk('notice')}>Prepare a notice</Btn>}
                  </div>
                )}
                {ask === 'decide' && (
                  <div className="mt-3 flex flex-col gap-2">
                    <div className="grid gap-2 md:grid-cols-2">
                      <Field label="Decision"><select className={inputClass} value={d.decision} onChange={e => setD({ ...d, decision: e.target.value as RenewalDecision })}>{DECISIONS.map(x => <option key={x} value={x}>{RENEWAL_DECISION[x]}</option>)}</select></Field>
                      <Field label="Next-term value (sets the approval band)"><input type="number" min={0} step="any" className={inputClass} value={d.value} onChange={e => setD({ ...d, value: e.target.value })} /></Field>
                    </div>
                    <ReasonForm label="Reason" cta="Ask for approval" onCancel={() => setAsk(null)}
                      onSubmit={reason => act.run(() => recordRenewalDecision(r.id, d.decision, Number(d.value || 0), reason), 'Decision awaiting approval').then(done)} />
                  </div>
                )}
                {ask === 'negotiated' && <div className="mt-3"><ReasonForm label="What was agreed" cta="Record" onCancel={() => setAsk(null)} onSubmit={n => act.run(() => markNegotiationDone(r.id, n), 'Negotiation recorded').then(done)} /></div>}
                {ask === 'protective' && (
                  <div className="mt-3 flex flex-col gap-2">
                    <Field label="Choice"><select className={inputClass} value={choice} onChange={e => setChoice(e.target.value as typeof choice)}><option value="protective_notice">Send a protective non-renewal notice</option><option value="accept_auto_renewal">Accept the automatic renewal</option></select></Field>
                    <ReasonForm label="Why" cta="Record choice" onCancel={() => setAsk(null)} onSubmit={n => act.run(() => recordProtectiveChoice(r.id, choice, n), 'Choice recorded').then(done)} />
                  </div>
                )}
                {ask === 'resource' && (
                  <div className="mt-3 flex flex-col gap-2">
                    <Checkbox showLabel label="Invite the current supplier to bid" checked={incumbent} onChange={setIncumbent} />
                    <ReasonForm label={incumbent ? 'Note for the brief' : 'Why the current supplier is excluded'} cta="Create the demand" onCancel={() => setAsk(null)}
                      onSubmit={n => { let did = ''; return act.run(async () => { did = await createResourcingDemand(r.engagement_id!, r.id, null, incumbent, n); }, 'Re-sourcing demand created').then(ok => { if (ok) navigate(`/app/demands/${did}`); }); }} />
                  </div>
                )}
                {ask === 'exit' && <div className="mt-3"><ReasonForm label="Reason for exit" cta="Draft the exit plan" onCancel={() => setAsk(null)}
                  onSubmit={n => { let pid = ''; return act.run(async () => { pid = await draftExitPlan(r.engagement_id!, 'planned', n, r.id); }, 'Exit plan drafted').then(ok => { if (ok) navigate(`/app/exits/${pid}`); }); }} /></div>}
                {ask === 'notice' && (
                  <div className="mt-3 flex flex-col gap-2">
                    <Note icon="mail">Sent to {address ?? 'the contract’s notice address (not recorded yet)'} by the contract’s notice method, only after approval.</Note>
                    <Field label="Kind"><select className={inputClass} value={noticeKind} onChange={e => setNoticeKind(e.target.value as ContractNotice['kind'])}>{(Object.keys(NOTICE_KIND) as ContractNotice['kind'][]).filter(k => k !== 'termination').map(k => <option key={k} value={k}>{NOTICE_KIND[k]}</option>)}</select></Field>
                    <ReasonForm label="Notice text" cta="Ask for approval" onCancel={() => setAsk(null)} onSubmit={t => act.run(() => requestContractNotice(r.agreement_id!, noticeKind, t, r.id), 'Notice awaiting approval').then(done)} />
                  </div>
                )}
                <ErrorLine error={act.error} />
              </Panel>
              <Notices notices={notices} tenant={r.tenant_id} reload={() => void data.reload()} />
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

function Notices({ notices, tenant, reload }: { notices: ContractNotice[]; tenant: string; reload: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [sent, setSent] = useState<{ id: string; note: string; file: File | null } | null>(null);
  if (!notices.length) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!sent) return;
    void act.run(async () => {
      const doc = sent.file ? await importDocument({ tenant, agreementId: null, file: sent.file, docType: 'other', signed: false }) : null;
      await recordNoticeSent(sent.id, doc?.id ?? null, sent.note);
    }, 'Notice recorded as sent').then(ok => { if (ok) { setSent(null); reload(); } });
  };
  return (
    <Panel pad={false}>
      <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Notices</h2>
      {notices.map(n => (
        <div key={n.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1"><b>{NOTICE_KIND[n.kind]} notice</b> <span className="text-gv-fg3">· to {n.notice_address} by {n.notice_method}</span>
              <span className="block whitespace-pre-wrap text-[14px] text-gv-fg2">{n.body}</span>
              {n.sent_at && <span className="block text-[13.5px] text-gv-fg3">Sent {fmtDateTime(n.sent_at)}{n.proof_note ? ` · ${n.proof_note}` : ''}</span>}</span>
            <Chip tone={n.status === 'sent' ? 'good' : n.status === 'approved' ? 'accent' : n.status === 'refused' ? 'bad' : 'warn'}>{n.status === 'pending_approval' ? 'Awaiting approval' : n.status === 'approved' ? 'Approved: send it' : n.status === 'refused' ? 'Refused' : 'Sent'}</Chip>
            {n.status === 'pending_approval' && n.approval_request_id && <Link to={`/app/approvals/${n.approval_request_id}`}><Btn size="sm">Approval</Btn></Link>}
            {n.status === 'approved' && <Btn size="sm" variant="primary" onClick={() => setSent({ id: n.id, note: '', file: null })}>Record as sent</Btn>}
          </div>
          {sent?.id === n.id && (
            <form className="mt-2 grid gap-2 rounded-xl bg-gv-sunk p-3 md:grid-cols-2" onSubmit={submit}>
              <Field label="Proof of delivery (file)"><input type="file" className="text-[14px]" onChange={e => setSent({ ...sent, file: e.target.files?.[0] ?? null })} /></Field>
              <Field label="Or describe it (e.g. recorded delivery reference)"><input className={inputClass} value={sent.note} onChange={e => setSent({ ...sent, note: e.target.value })} /></Field>
              <div className="flex justify-end gap-2 md:col-span-2"><Btn onClick={() => setSent(null)}>Cancel</Btn><Btn type="submit" variant="primary">Record</Btn></div>
            </form>
          )}
        </div>
      ))}
      <div className="px-3.5"><ErrorLine error={act.error} /></div>
    </Panel>
  );
}

export function ExitPlanDetailPage() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const navigate = useNavigate();
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(ws.workspace.id);
  const data = useLoad(async () => {
    const x = await getExitPlan(id);
    const [items, notices, recon] = await Promise.all([listExitItems(id), listContractNotices({ exit: id }), finalInvoiceReconciliation(x.engagement_id).catch(() => null)]);
    return { x, items, notices, recon };
  }, [id]);
  const [incumbent, setIncumbent] = useState(false);
  const [resource, setResource] = useState(false);
  const can = ws.hasRole('org_admin', 'vendor_lead', 'contract_manager', 'engagement_owner', 'risk_compliance');
  return (
    <>
      <Link to="/app/renewals" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← Renewals and exits</Link>
      <Loaded {...data}>
        {({ x, items, notices, recon }) => {
          const open = items.filter(i => i.status === 'open' || i.status === 'issue').length;
          return (
            <div className="flex flex-col gap-3.5">
              <PageHeader eyebrow={<Link className="hover:underline" to={`/app/engagements/${x.engagement_id}`}>{x.engagement?.ref} · {x.engagement?.title}</Link>}
                          title={`${x.ref} · Exit ${x.supplier?.name}`} aside={<Chip tone={x.status === 'completed' ? 'good' : 'warn'}>{x.status === 'completed' ? 'Completed' : `${open} item${open === 1 ? '' : 's'} open`}</Chip>} />
              <Note icon="shield">The supplier is marked exited only when every item is done: knowledge transfer, data returned, a deletion certificate accepted by risk and compliance, assets back, every access grant revoked by its system owner, and the final invoice reconciled.</Note>
              <Panel>
                <KV rows={[['Kind', EXIT_KIND[x.kind]], ['Reason', x.reason || '—'], ['Cut-over', fmtDate(x.cutover_date)],
                           ['Replacement', x.replacement_demand_id ? <Link className="text-gv-accent hover:underline" to={`/app/demands/${x.replacement_demand_id}`}>Demand</Link> : x.replacement_engagement_id ? <Link className="text-gv-accent hover:underline" to={`/app/engagements/${x.replacement_engagement_id}`}>Engagement</Link> : 'None']]} />
                {can && x.status === 'open' && (
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    {!x.replacement_demand_id && <Btn onClick={() => setResource(r => !r)}>Re-source this work</Btn>}
                    <Btn variant="primary" disabled={open > 0} onClick={() => void act.run(async () => { await completeExit(x.id); if (x.supplier?.status !== 'exited') await markSupplierExited(x.supplier_id).catch(() => undefined); }, 'Exit completed').then(ok => { if (ok) void data.reload(); })}>Complete exit</Btn>
                  </div>
                )}
                {resource && (
                  <div className="mt-3 flex flex-col gap-2">
                    <Checkbox showLabel label="Invite the current supplier to bid" checked={incumbent} onChange={setIncumbent} />
                    <ReasonForm label={incumbent ? 'Note for the brief' : 'Why the current supplier is excluded'} cta="Create the demand" onCancel={() => setResource(false)}
                      onSubmit={n => { let did = ''; return act.run(async () => { did = await createResourcingDemand(x.engagement_id, x.renewal_id, x.id, incumbent, n); }, 'Re-sourcing demand created').then(ok => { if (ok) navigate(`/app/demands/${did}`); }); }} />
                  </div>
                )}
                <ErrorLine error={act.error} />
              </Panel>
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Exit items</h2>
                {items.map(i => <ExitItemRow key={i.id} i={i} tenant={x.tenant_id} engagement={x.engagement_id} name={name} can={can && x.status === 'open'} reload={() => void data.reload()} />)}
              </Panel>
              {recon && (
                <Panel>
                  <h2 className="mb-2 text-[15.5px] font-semibold">Final invoice reconciliation</h2>
                  <KV rows={[['Accepted deliverables', money(recon.accepted_value, recon.currency)], ['Approved time', money(recon.approved_timesheet_value, recon.currency)],
                             ['Invoiced and approved', money(recon.invoiced_approved, recon.currency)], ['Credited', money(recon.credited, recon.currency)],
                             ['Invoiced, not yet decided', money(recon.invoiced_pending, recon.currency)]]} />
                </Panel>
              )}
              {notices.length > 0 && <Notices notices={notices} tenant={x.tenant_id} reload={() => void data.reload()} />}
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

function ExitItemRow({ i, tenant, engagement, name, can, reload }: { i: ExitItem; tenant: string; engagement: string; name: (u: string | null) => string; can: boolean; reload: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const { members } = useMembers(tenant);
  const [ask, setAsk] = useState<null | 'edit' | 'done' | 'issue' | 'cert' | 'na'>(null);
  const [e, setE] = useState({ owner: i.owner_user ?? '', due: i.due_date ?? '' });
  const [file, setFile] = useState<File | null>(null);
  const done = (ok: boolean) => { if (ok) { setAsk(null); reload(); } };
  const isCert = i.kind === 'deletion_certificate';
  const isAccess = i.kind === 'access_revocation';
  return (
    <div className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1"><b>{i.title}</b>
          <span className="block text-[13.5px] text-gv-fg3">Owner {name(i.owner_user)}{i.due_date ? ` · due ${fmtDate(i.due_date)}` : ''}{i.accepted_at ? ` · accepted ${fmtDate(i.accepted_at)}` : ''}{i.note ? ` · ${i.note}` : ''}</span></span>
        <Chip tone={EXIT_ITEM_TONE[i.status]}>{i.status === 'not_needed' ? 'Not needed' : i.status === 'issue' ? 'Issue' : i.status === 'done' ? 'Done' : 'Open'}</Chip>
        {can && i.status !== 'done' && i.status !== 'not_needed' && (<>
          <Btn size="sm" onClick={() => setAsk('edit')}>Owner and date</Btn>
          {isCert ? (ws.hasRole('risk_compliance') && <Btn size="sm" variant="primary" onClick={() => setAsk('cert')}>Accept certificate</Btn>)
            : isAccess ? null : <Btn size="sm" variant="primary" onClick={() => setAsk('done')}>Mark done</Btn>}
          <Btn size="sm" onClick={() => setAsk('issue')}>Raise an issue</Btn>
          {!isCert && !isAccess && <Btn size="sm" onClick={() => setAsk('na')}>Not needed</Btn>}
        </>)}
      </div>
      {isAccess && i.status === 'open' && <AccessGrants engagement={engagement} reload={reload} />}
      {ask === 'edit' && (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={ev => { ev.preventDefault(); void act.run(() => updateExitItem(i.id, e.owner || null, e.due || null), 'Item updated').then(done); }}>
          <div className="min-w-[220px]"><Field label="Owner"><MemberSelect members={members} value={e.owner} onChange={v => setE({ ...e, owner: v })} allowNone="No owner" /></Field></div>
          <Field label="Due"><input type="date" className={inputClass} value={e.due} onChange={ev => setE({ ...e, due: ev.target.value })} /></Field>
          <Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn type="submit" variant="primary">Save</Btn>
        </form>
      )}
      {ask === 'done' && <div className="mt-2"><ReasonForm label="What was done" cta="Mark done" onCancel={() => setAsk(null)} onSubmit={n => act.run(() => completeExitItem(i.id, n), 'Item done').then(done)} /></div>}
      {ask === 'na' && <div className="mt-2"><ReasonForm label="Why it is not needed" cta="Record" onCancel={() => setAsk(null)} onSubmit={n => act.run(() => completeExitItem(i.id, n, true), 'Recorded').then(done)} /></div>}
      {ask === 'issue' && <div className="mt-2"><ReasonForm label="What is wrong" cta="Raise issue" tone="danger" onCancel={() => setAsk(null)} onSubmit={n => act.run(() => markExitItemIssue(i.id, n), 'Issue raised as an exception').then(done)} /></div>}
      {ask === 'cert' && (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={ev => { ev.preventDefault(); if (!file) return; void act.run(async () => { const doc = await importDocument({ tenant, agreementId: null, file, docType: 'other', signed: false }); await acceptExitCertificate(i.id, doc.id); }, 'Certificate accepted').then(done); }}>
          <Field label="Deletion certificate"><input type="file" className="text-[14px]" onChange={ev => setFile(ev.target.files?.[0] ?? null)} /></Field>
          <Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn type="submit" variant="primary" disabled={!file}>Accept</Btn>
        </form>
      )}
      <ErrorLine error={act.error} />
    </div>
  );
}

interface Grant { id: string; person_name: string; system_name: string; system_owner: string; status: string }
function AccessGrants({ engagement, reload }: { engagement: string; reload: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(ws.workspace.id);
  const grants = useLoad(async () => {
    const { data, error } = await gov.from('access_grants').select('id, person_name, system_name, system_owner, status').eq('engagement_id', engagement).in('status', ['approved', 'provisioned']);
    if (error) throw new Error(error.message);
    return (data ?? []) as Grant[];
  }, [engagement]);
  const [why, setWhy] = useState<string | null>(null);
  return (
    <div className="mt-2 rounded-xl bg-gv-sunk p-2.5 text-[14px]">
      <p className="mb-1 text-[13.5px] text-gv-fg3">Closes when each system owner confirms their access grant is revoked.</p>
      <Loaded {...grants} empty={d => d.length === 0 && 'No live access grants.'}>
        {list => list.map(g => (
          <div key={g.id} className="flex flex-wrap items-center gap-2 py-1">
            <span className="flex-1">{g.person_name} on <b>{g.system_name}</b> <span className="text-gv-fg3">· owner {name(g.system_owner)}</span></span>
            {g.system_owner === ws.userId && <Btn size="sm" variant="danger" onClick={() => setWhy(g.id)}>Revoke</Btn>}
            {why === g.id && <div className="w-full"><ReasonForm label="Revocation note" cta="Confirm revoked" tone="danger" onCancel={() => setWhy(null)}
              onSubmit={n => act.run(() => revokeAccessGrant(g.id, n), 'Access revoked').then(ok => { if (ok) { setWhy(null); void grants.reload(); reload(); } })} /></div>}
          </div>
        ))}
      </Loaded>
      <ErrorLine error={act.error} />
    </div>
  );
}

/* ------------------- Engagement lifecycle tab (P2.10, P2.12) -------------- */

interface EngLifecycle { id: string; tenant_id: string; status: string; start_date: string | null; go_live_date: string | null; hypercare_business_days: number | null; hypercare_started_on: string | null; hypercare_status: string | null; agreement_id: string | null; supplier: { supplier_tenant_id: string | null } | null }

export function LifecycleTab({ engagement }: { engagement: string }) {
  const ws = useWorkspace()!;
  const navigate = useNavigate();
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => {
    const { data: e, error } = await gov.from('engagements').select('id, tenant_id, status, start_date, go_live_date, hypercare_business_days, hypercare_started_on, hypercare_status, agreement_id, supplier:suppliers(supplier_tenant_id)').eq('id', engagement).maybeSingle();
    if (error) throw new Error(error.message);
    const [plans, reviews] = await Promise.all([listExitPlans(ws.workspace.id).then(l => l.filter(p => p.engagement_id === engagement)), listReviewsWritten(ws.workspace.id, engagement)]);
    return { e: e as unknown as EngLifecycle, plans, reviews };
  }, [engagement]);
  const [ask, setAsk] = useState<null | 'hypercare' | 'exit' | 'terminate' | 'review'>(null);
  const [days, setDays] = useState('10');
  const [t, setT] = useState({ reason: '', notice: '' });
  const [rv, setRv] = useState({ rating: 4, title: '', body: '' });
  const done = (ok: boolean) => { if (ok) { setAsk(null); void data.reload(); } };
  const can = ws.hasRole('org_admin', 'vendor_lead', 'contract_manager', 'engagement_owner');
  return (
    <Loaded {...data}>
      {({ e, plans, reviews }) => (
        <div className="flex flex-col gap-3.5">
          <Panel>
            <h2 className="mb-2 text-[15.5px] font-semibold">Hypercare</h2>
            <KV rows={[['Period', e.hypercare_business_days ? `${e.hypercare_business_days} business days after go-live` : 'Not set'],
                       ['Started', fmtDate(e.hypercare_started_on)], ['Status', e.hypercare_status ? e.hypercare_status.replace(/_/g, ' ') : '—']]} />
            {can && <div className="mt-2 flex justify-end"><Btn size="sm" onClick={() => setAsk(a => a === 'hypercare' ? null : 'hypercare')}>Set hypercare</Btn></div>}
            {ask === 'hypercare' && (
              <form className="mt-2 flex flex-wrap items-end justify-end gap-2" onSubmit={ev => { ev.preventDefault(); void act.run(() => setHypercare(e.id, Number(days)), 'Hypercare set').then(done); }}>
                <Field label="Business days"><input type="number" min={0} max={120} className={inputClass} value={days} onChange={ev => setDays(ev.target.value)} /></Field>
                <Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn type="submit" variant="primary">Save</Btn>
              </form>
            )}
          </Panel>
          <Panel>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="flex-1 text-[15.5px] font-semibold">Exit</h2>
              {can && !plans.some(p => p.status === 'open') && <Btn size="sm" onClick={() => setAsk('exit')}>Plan an exit</Btn>}
              {can && !plans.some(p => p.status === 'open') && <Btn size="sm" variant="danger" onClick={() => setAsk('terminate')}>Terminate early</Btn>}
            </div>
            {plans.length === 0 ? <p className="text-[14px] text-gv-fg3">No exit plan.</p> : plans.map(p => (
              <p key={p.id} className="text-[14px]"><Link className="text-gv-accent hover:underline" to={`/app/exits/${p.id}`}>{p.ref} · {EXIT_KIND[p.kind]}</Link> <Chip tone={p.status === 'completed' ? 'good' : 'warn'}>{p.status === 'completed' ? 'Completed' : 'Open'}</Chip></p>
            ))}
            {ask === 'exit' && <div className="mt-2"><ReasonForm label="Reason for exit" cta="Draft the exit plan" onCancel={() => setAsk(null)}
              onSubmit={n => { let pid = ''; return act.run(async () => { pid = await draftExitPlan(e.id, 'planned', n); }, 'Exit plan drafted').then(ok => { if (ok) navigate(`/app/exits/${pid}`); }); }} /></div>}
            {ask === 'terminate' && (
              <form className="mt-2 flex flex-col gap-2 rounded-xl bg-gv-sunk p-3" onSubmit={ev => { ev.preventDefault(); let pid = ''; void act.run(async () => { pid = await startEarlyTermination(e.id, t.reason, t.notice); }, 'Early termination started').then(ok => { if (ok) navigate(`/app/exits/${pid}`); }); }}>
                <Field label="Reason for termination"><textarea className={textareaClass} rows={2} required value={t.reason} onChange={ev => setT({ ...t, reason: ev.target.value })} /></Field>
                <Field label="Termination notice text (goes to legal for approval)"><textarea className={cx(textareaClass, 'min-h-[88px]')} value={t.notice} onChange={ev => setT({ ...t, notice: ev.target.value })} /></Field>
                {!e.agreement_id && <Note tone="warn" icon="warn">No contract is linked, so no notice can be prepared here.</Note>}
                <div className="flex justify-end gap-2"><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn type="submit" variant="danger">Start termination</Btn></div>
              </form>
            )}
          </Panel>
          <Panel>
            <div className="mb-2 flex items-center gap-2">
              <h2 className="flex-1 text-[15.5px] font-semibold">Review this supplier</h2>
              {e.supplier?.supplier_tenant_id && !reviews.some(r => r.author_user === ws.userId) && <Btn size="sm" onClick={() => setAsk('review')}>Write a review</Btn>}
            </div>
            {!e.supplier?.supplier_tenant_id && <p className="mb-2 text-[14px] text-gv-fg2">This supplier does not have a Collabov account yet, so it cannot be reviewed. Invite them from the supplier page.</p>}
            <p className="mb-2 text-[13.5px] text-gv-fg3">Reviews are moderated by Collabov within 5 business days. Only your first name is shown, and only if the supplier has agreed to show reviews.</p>
            {reviews.map(r => (
              <div key={r.id} className="mb-2 rounded-xl bg-gv-sunk p-2.5 text-[14px]">
                <b>{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)} {r.title}</b> <Chip tone={r.status === 'published' ? 'good' : r.status === 'rejected' ? 'bad' : 'warn'}>{REVIEW_STATUS[r.status]}</Chip>
                <span className="block text-gv-fg2">{r.body}</span>
                {r.moderation_note && r.status === 'rejected' && <span className="block text-gv-fg3">Moderator: {r.moderation_note}</span>}
              </div>
            ))}
            {ask === 'review' && (
              <form className="flex flex-col gap-2 rounded-xl bg-gv-sunk p-3" onSubmit={ev => { ev.preventDefault(); void act.run(() => writeReview(e.id, rv.rating, rv.title, rv.body), 'Review sent for moderation').then(done); }}>
                <Field label="Rating"><select className={inputClass} value={rv.rating} onChange={ev => setRv({ ...rv, rating: Number(ev.target.value) })}>{[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{n} star{n === 1 ? '' : 's'}</option>)}</select></Field>
                <Field label="Title"><input className={inputClass} required minLength={3} maxLength={120} value={rv.title} onChange={ev => setRv({ ...rv, title: ev.target.value })} /></Field>
                <Field label="Your review (at least 20 characters)"><textarea className={cx(textareaClass, 'min-h-[96px]')} required minLength={20} value={rv.body} onChange={ev => setRv({ ...rv, body: ev.target.value })} /></Field>
                <div className="flex justify-end gap-2"><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn type="submit" variant="primary">Send for moderation</Btn></div>
              </form>
            )}
          </Panel>
          <ErrorLine error={act.error} />
        </div>
      )}
    </Loaded>
  );
}
