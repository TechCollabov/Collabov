import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ShieldAlert, Plus, Upload } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, td, textareaClass, th, trClick } from '../lib';
import { fmtDate, fmtDateTime, money, useLoad, useMembers } from './api';
import { listEngagements, listSuppliers } from './suppliersApi';
import { importDocument } from '../contracts/api';
import { ErrorLine, Loaded, MemberSelect, ReasonForm, useAction } from './parts';
import {
  CONTROL_LABEL, CONTROL_TONE, COMPLIANCE_LABEL, COMPLIANCE_TONE, DECISION_LABEL, INCIDENT_STATUS, INCIDENT_TONE, LICENCE_UNITS,
  addSubcontractor, assessCompliance, assessIncident, closeIncident, completeRemediation, confirmIncidentFacts, createRemediation, decideIncident,
  getIncident, importLicenceUsage, listComplianceRecords, listIncidentSteps, listIncidents, listLicenceUsage, listLicences, listOpw, listRemediations,
  listSubcontractors, openIncident, parseUsageCsv, recordOpwDetermination, recordOpwDisagreement, recordUsage, refreshCompliance, respondOpwDisagreement,
  reverseIncident, saveLicence, submitComplianceEvidence, supplierImpact,
  type ComplianceRecord, type Impact, type IncidentDecision, type Licence, type LicenceInput, type OpwDetermination,
} from './lifecycleApi';

const DECISIONS = Object.keys(DECISION_LABEL) as IncidentDecision[];

/* ------------------------------- Incidents -------------------------------- */

export function IncidentsPage() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const navigate = useNavigate();
  const { toast } = useShell();
  const act = useAction(toast);
  const [params] = useSearchParams();
  const data = useLoad(() => listIncidents(tenant), [tenant]);
  const sups = useLoad(() => listSuppliers(tenant), [tenant]);
  const subs = useLoad(() => listSubcontractors(tenant), [tenant]);
  const canOpen = ws.hasRole('risk_compliance', 'org_admin', 'vendor_lead');
  const [f, setF] = useState<{ supplier: string; sub: string; title: string; facts: string } | null>(params.get('supplier') ? { supplier: params.get('supplier')!, sub: '', title: '', facts: '' } : null);
  const [sc, setSc] = useState<{ supplier: string; name: string; services: string; data: boolean } | null>(null);
  const [view, setView] = useState<'incidents' | 'subcontractors'>('incidents');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!f) return;
    let id = '';
    void act.run(async () => { id = await openIncident(f.supplier, f.title, f.facts, null, f.sub || null); }, 'Incident opened').then(ok => { if (ok) navigate(`/app/incidents/${id}`); });
  };
  return (
    <>
      <PageHeader title="Supplier incidents" sub="When something happens to a supplier or one of its subcontractors: confirm the facts, see the impact, decide, and tell the people affected."
                  aside={canOpen && <Btn variant="primary" icon={<ShieldAlert />} onClick={() => setF(x => x ? null : { supplier: '', sub: '', title: '', facts: '' })}>Open an incident</Btn>} />
      {f && (
        <Panel className="mb-3.5">
          <form className="grid gap-3 md:grid-cols-2" onSubmit={submit}>
            <Field label="Supplier">
              <select className={inputClass} required value={f.supplier} onChange={e => setF({ ...f, supplier: e.target.value, sub: '' })}>
                <option value="">Choose…</option>
                {(sups.data ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="It started at a subcontractor (optional)">
              <select className={inputClass} value={f.sub} onChange={e => setF({ ...f, sub: e.target.value })}>
                <option value="">No, the supplier itself</option>
                {(subs.data ?? []).filter(s => s.supplier_id === f.supplier).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <div className="md:col-span-2"><Field label="What happened"><input className={inputClass} required minLength={2} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field></div>
            <div className="md:col-span-2"><Field label="Facts known so far"><textarea className={cx(textareaClass, 'min-h-[88px]')} value={f.facts} onChange={e => setF({ ...f, facts: e.target.value })} /></Field></div>
            <div className="md:col-span-2"><ErrorLine error={act.error} /></div>
            <div className="flex justify-end gap-2 md:col-span-2"><Btn onClick={() => setF(null)}>Cancel</Btn><Btn type="submit" variant="primary">Open</Btn></div>
          </form>
        </Panel>
      )}
      <div className="mb-3"><Tabs id="incident-view" value={view} onChange={setView} items={[['incidents', 'Incidents'], ['subcontractors', 'Subcontractors']]} /></div>
      {view === 'incidents' ? (
        <Loaded {...data} empty={d => d.length === 0 && 'No incidents. Confirmed supplier events and failed remediation plans also open one here.'}>
          {list => (
            <Panel pad={false}>
              <table className="w-full text-[14px]">
                <thead><tr>{['Incident', 'Supplier', 'Decision', 'Status', 'Opened'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>{list.map(i => (
                  <tr key={i.id} className={trClick} onClick={() => navigate(`/app/incidents/${i.id}`)}>
                    <td className={td}><b>{i.ref} · {i.title}</b></td>
                    <td className={td}>{i.supplier?.name} {i.supplier && i.supplier.control_status !== 'normal' && <Chip tone={CONTROL_TONE[i.supplier.control_status]}>{CONTROL_LABEL[i.supplier.control_status]}</Chip>}</td>
                    <td className={td}>{i.decision ? DECISION_LABEL[i.decision] : i.proposed_decision ? `Proposed: ${DECISION_LABEL[i.proposed_decision]}` : '—'}</td>
                    <td className={td}><Chip tone={INCIDENT_TONE[i.status]}>{INCIDENT_STATUS[i.status]}</Chip></td>
                    <td className={td}>{fmtDate(i.created_at)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </Panel>
          )}
        </Loaded>
      ) : (
        <Panel pad={false}>
          <div className="flex items-center gap-2 px-3.5 pt-3">
            <h2 className="flex-1 text-[15.5px] font-semibold">Subcontractors</h2>
            {canOpen && <Btn size="sm" icon={<Plus />} onClick={() => setSc(x => x ? null : { supplier: '', name: '', services: '', data: false })}>Add</Btn>}
          </div>
          {sc && (
            <form className="grid gap-3 px-3.5 py-3 md:grid-cols-2" onSubmit={e => { e.preventDefault(); void act.run(() => addSubcontractor(tenant, sc.supplier, sc.name, sc.services, sc.data), 'Subcontractor added').then(ok => { if (ok) { setSc(null); void subs.reload(); } }); }}>
              <Field label="Supplier">
                <select className={inputClass} required value={sc.supplier} onChange={e => setSc({ ...sc, supplier: e.target.value })}>
                  <option value="">Choose…</option>{(sups.data ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Field>
              <Field label="Subcontractor name"><input className={inputClass} required minLength={2} value={sc.name} onChange={e => setSc({ ...sc, name: e.target.value })} /></Field>
              <Field label="Services"><input className={inputClass} value={sc.services} onChange={e => setSc({ ...sc, services: e.target.value })} /></Field>
              <div className="self-end pb-2"><Checkbox showLabel label="Has access to our data" checked={sc.data} onChange={v => setSc({ ...sc, data: v })} /></div>
              <div className="flex justify-end gap-2 md:col-span-2"><Btn onClick={() => setSc(null)}>Cancel</Btn><Btn type="submit" variant="primary">Add</Btn></div>
            </form>
          )}
          <Loaded {...subs} empty={d => d.length === 0 && 'No subcontractors recorded.'}>
            {list => list.map(s => (
              <div key={s.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                <span className="min-w-0 flex-1"><b>{s.name}</b> <span className="text-gv-fg3">for {(sups.data ?? []).find(x => x.id === s.supplier_id)?.name}</span>
                  {s.services && <span className="block text-[13.5px] text-gv-fg3">{s.services}</span>}</span>
                {s.data_access && <Chip tone="warn">Data access</Chip>}
              </div>
            ))}
          </Loaded>
          <ErrorLine error={act.error} />
        </Panel>
      )}
    </>
  );
}

export function ImpactView({ impact, name }: { impact: Impact; name: (u: string | null) => string }) {
  return (
    <div className="flex flex-col gap-3">
      <KV rows={[
        ['Supplier', <>{impact.supplier.name} <Chip tone={CONTROL_TONE[impact.supplier.control_status]}>{CONTROL_LABEL[impact.supplier.control_status]}</Chip></>],
        ...(impact.subcontractor ? [['Started at', impact.subcontractor.name] as [string, string]] : []),
        ['Contract value at risk', money(impact.contract_value)],
        ['Open invoice lines', `${impact.open_invoice_lines} (${money(impact.open_invoice_value)})`],
        ['Data access', impact.data_access ? 'Yes: personal or customer data' : 'None recorded'],
        ['Owners to notify', impact.owners.length ? impact.owners.map(o => name(o)).join(', ') : 'No engagement owners'],
      ]} />
      <div>
        <h3 className="mb-1 text-[14px] font-semibold">Engagements affected ({impact.engagements.length})</h3>
        {impact.engagements.length === 0 ? <p className="text-[14px] text-gv-fg3">None.</p> : (
          <ul className="flex flex-col gap-1 text-[14px]">{impact.engagements.map(e => (
            <li key={e.id}><Link className="text-gv-accent hover:underline" to={`/app/engagements/${e.id}`}>{e.ref} · {e.title}</Link> <span className="text-gv-fg3">({e.supplier}, {e.status}{e.contract_value != null ? `, ${money(e.contract_value, e.currency)}` : ''}{e.end_date ? `, ends ${fmtDate(e.end_date)}` : ''})</span></li>
          ))}</ul>
        )}
      </div>
      {impact.unaccepted_milestones.length > 0 && (
        <div><h3 className="mb-1 text-[14px] font-semibold">Milestones not yet accepted</h3>
          <ul className="text-[14px]">{impact.unaccepted_milestones.map(m => <li key={m.id}>{m.ref} · {m.title}{m.planned_end ? ` (due ${fmtDate(m.planned_end)})` : ''}</li>)}</ul></div>
      )}
      {impact.access.length > 0 && (
        <div><h3 className="mb-1 text-[14px] font-semibold">System access held</h3>
          <ul className="text-[14px]">{impact.access.map(a => <li key={a.id}>{a.person} on {a.system} ({a.status})</li>)}</ul></div>
      )}
      {impact.subcontractors.length > 0 && (
        <div><h3 className="mb-1 text-[14px] font-semibold">Subcontractors</h3>
          <ul className="text-[14px]">{impact.subcontractors.map(s => <li key={s.id}>{s.name}{s.data_access ? ' (data access)' : ''}{s.services ? `: ${s.services}` : ''}</li>)}</ul></div>
      )}
      {impact.key_dates.length > 0 && (
        <div><h3 className="mb-1 text-[14px] font-semibold">Key dates</h3>
          <ul className="text-[14px]">{impact.key_dates.map(k => <li key={k.id}>{k.label}: {fmtDate(k.key_date)}{k.action_by ? `, act by ${fmtDate(k.action_by)}` : ''}</li>)}</ul></div>
      )}
    </div>
  );
}

export function IncidentDetailPage() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(ws.workspace.id);
  const data = useLoad(async () => {
    const i = await getIncident(id);
    const [steps, impact] = await Promise.all([listIncidentSteps(id), i.impact ? Promise.resolve(i.impact) : supplierImpact(i.supplier_id, i.subcontractor_link_id).catch(() => null)]);
    return { i, steps, impact };
  }, [id]);
  const [ask, setAsk] = useState<null | 'facts' | 'assess' | 'decide' | 'reverse' | 'close'>(null);
  const [facts, setFacts] = useState('');
  const [proposed, setProposed] = useState<IncidentDecision | ''>('');
  const [decision, setDecision] = useState<IncidentDecision>('monitor');
  const done = (ok: boolean) => { if (ok) { setAsk(null); void data.reload(); } };
  const can = ws.hasRole('risk_compliance', 'org_admin');
  return (
    <>
      <Link to="/app/incidents" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All incidents</Link>
      <Loaded {...data}>
        {({ i, steps, impact }) => (
          <div className="flex flex-col gap-3.5">
            <PageHeader eyebrow={<Link className="hover:underline" to={`/app/suppliers/${i.supplier_id}`}>{i.supplier?.name}</Link>} title={`${i.ref} · ${i.title}`}
                        aside={<Chip tone={INCIDENT_TONE[i.status]}>{INCIDENT_STATUS[i.status]}</Chip>} />
            <Note icon="shield">Restricting or suspending a supplier needs approval from risk and compliance and a vendor lead. While restricted, no new work orders can be issued and new invoices wait for a risk review.</Note>
            <Panel>
              <KV rows={[
                ['Facts', i.facts || '—'],
                ['Facts confirmed', i.facts_confirmed_at ? `${fmtDateTime(i.facts_confirmed_at)} by ${name(i.facts_confirmed_by)}` : 'Not yet'],
                ['Assessment', i.impact_note ?? 'Not yet'],
                ['Proposed', i.proposed_decision ? DECISION_LABEL[i.proposed_decision] : '—'],
                ['Decision', i.decision ? `${DECISION_LABEL[i.decision]}: ${i.decision_reason ?? ''}` : '—'],
                ['Owners told', i.notified_at ? fmtDateTime(i.notified_at) : '—'],
              ]} />
              {can && (
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  {i.status === 'open' && <Btn variant="primary" onClick={() => { setFacts(i.facts); setAsk('facts'); }}>Confirm the facts</Btn>}
                  {i.status === 'facts_confirmed' && <Btn variant="primary" onClick={() => { setProposed(''); setAsk('assess'); }}>Assess impact</Btn>}
                  {i.status === 'assessed' && <Btn variant="primary" onClick={() => { setDecision(i.proposed_decision ?? 'monitor'); setAsk('decide'); }}>Decide</Btn>}
                  {i.approval_request_id && ['pending_approval', 'reversal_pending'].includes(i.status) && <Link to={`/app/approvals/${i.approval_request_id}`}><Btn>Open the approval</Btn></Link>}
                  {i.status === 'decided' && i.decision && ['restrict', 'suspend'].includes(i.decision) && <Btn onClick={() => setAsk('reverse')}>Reverse the decision</Btn>}
                  {['decided', 'reversed'].includes(i.status) && <Btn onClick={() => setAsk('close')}>Close incident</Btn>}
                </div>
              )}
              {ask === 'facts' && (
                <form className="mt-3 flex flex-col gap-2 rounded-xl bg-gv-sunk p-3" onSubmit={e => { e.preventDefault(); void act.run(() => confirmIncidentFacts(i.id, facts), 'Facts confirmed').then(done); }}>
                  <Field label="Confirmed facts"><textarea className={cx(textareaClass, 'min-h-[88px]')} required value={facts} onChange={e => setFacts(e.target.value)} /></Field>
                  <div className="flex justify-end gap-2"><Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn type="submit" variant="primary">Confirm</Btn></div>
                </form>
              )}
              {ask === 'assess' && (
                <div className="mt-3 flex flex-col gap-2">
                  <Field label="Proposed response (optional)">
                    <select className={inputClass} value={proposed} onChange={e => setProposed(e.target.value as IncidentDecision | '')}>
                      <option value="">No proposal yet</option>{DECISIONS.map(d => <option key={d} value={d}>{DECISION_LABEL[d]}</option>)}
                    </select>
                  </Field>
                  <ReasonForm label="Assessment of the impact" cta="Record assessment" onCancel={() => setAsk(null)}
                    onSubmit={r => act.run(() => assessIncident(i.id, r, proposed || null), 'Assessment recorded').then(done)} />
                </div>
              )}
              {ask === 'decide' && (
                <div className="mt-3 flex flex-col gap-2">
                  <Field label="Decision">
                    <select className={inputClass} value={decision} onChange={e => setDecision(e.target.value as IncidentDecision)}>
                      {DECISIONS.map(d => <option key={d} value={d}>{DECISION_LABEL[d]}</option>)}
                    </select>
                  </Field>
                  {['restrict', 'suspend'].includes(decision) && <Note tone="warn" icon="warn">This goes for approval before it takes effect.</Note>}
                  <ReasonForm label="Reason" cta={['restrict', 'suspend'].includes(decision) ? 'Ask for approval' : 'Record decision'} onCancel={() => setAsk(null)}
                    onSubmit={r => act.run(() => decideIncident(i.id, decision, r), 'Decision recorded').then(done)} />
                </div>
              )}
              {ask === 'reverse' && <div className="mt-3"><ReasonForm label="Why lift the restriction" cta="Ask for approval" onCancel={() => setAsk(null)}
                onSubmit={r => act.run(() => reverseIncident(i.id, r), 'Reversal awaiting approval').then(done)} /></div>}
              {ask === 'close' && <div className="mt-3"><ReasonForm label="Closing note" cta="Close" onCancel={() => setAsk(null)}
                onSubmit={r => act.run(() => closeIncident(i.id, r), 'Incident closed').then(done)} /></div>}
              <ErrorLine error={act.error} />
            </Panel>
            <Panel>
              <h2 className="mb-2 text-[15.5px] font-semibold">Impact</h2>
              {impact ? <ImpactView impact={impact} name={name} /> : <p className="text-[14px] text-gv-fg3">The impact view needs a risk and compliance or org admin role.</p>}
            </Panel>
            <Panel pad={false}>
              <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">History</h2>
              {steps.map(s => (
                <div key={s.id} className="border-b-[0.5px] border-gv-line px-3.5 py-2.5 text-[14px] last:border-b-0">
                  <b>{s.step.replace(/_/g, ' ')}</b> <span className="text-gv-fg3">· {fmtDateTime(s.occurred_at)} · {name(s.actor)}</span>
                  {s.note && <span className="block text-gv-fg2">{s.note}</span>}
                </div>
              ))}
            </Panel>
          </div>
        )}
      </Loaded>
    </>
  );
}

/* ------------------------------- Compliance ------------------------------- */

export function CompliancePage() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const [params] = useSearchParams();
  const [view, setView] = useState<'records' | 'remediation' | 'opw'>('records');
  const [supplier, setSupplier] = useState(params.get('supplier') ?? '');
  return (
    <>
      <PageHeader title="Compliance" sub="What each supplier must show, why it applies, and whether the evidence meets it. Collabov drafts the first assessment; a person confirms it." />
      <Note icon="info" className="mb-3">Requirements come from the Collabov UK pack (UK GDPR, off-payroll working, Cyber Essentials, ISO 27001, insurance). Check anything legal with your own advisers.</Note>
      <div className="mb-3"><Tabs id="compliance-view" value={view} onChange={setView} items={[['records', 'Requirements'], ['remediation', 'Remediation'], ['opw', 'Off-payroll']]} /></div>
      {view === 'records' && <ComplianceRecords tenant={tenant} supplier={supplier} setSupplier={setSupplier} />}
      {view === 'remediation' && <Remediations tenant={tenant} />}
      {view === 'opw' && <OffPayroll tenant={tenant} />}
    </>
  );
}

function ComplianceRecords({ tenant, supplier, setSupplier }: { tenant: string; supplier: string; setSupplier: (s: string) => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const sups = useLoad(() => listSuppliers(tenant), [tenant]);
  const data = useLoad(() => listComplianceRecords(tenant, supplier || undefined), [tenant, supplier]);
  const [open, setOpen] = useState<string | null>(null);
  const can = ws.hasRole('risk_compliance', 'org_admin');
  const shown = (data.data ?? []).filter(r => r.applicability !== 'not_applies' || r.status !== 'not_applicable');
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[240px] flex-1">
          <Field label="Supplier">
            <select className={inputClass} value={supplier} onChange={e => setSupplier(e.target.value)}>
              <option value="">All suppliers</option>{(sups.data ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        </div>
        {can && supplier && <Btn onClick={() => void act.run(() => refreshCompliance(supplier), 'Requirements re-checked').then(ok => { if (ok) void data.reload(); })}>Re-check what applies</Btn>}
      </div>
      <ErrorLine error={act.error} />
      <Loaded {...data} empty={() => shown.length === 0 && (supplier ? 'Nothing recorded yet. Use “Re-check what applies”.' : 'Choose a supplier and re-check what applies.')}>
        {() => (
          <Panel pad={false}>
            {shown.map(r => (
              <div key={r.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <b>{r.requirement?.name}</b> <span className="text-gv-fg3">· {r.supplier?.name}{r.engagement ? ` · ${r.engagement.ref}` : ''}</span>
                    <span className="block text-[13.5px] text-gv-fg3">{r.reason}{r.expiry_date ? ` · expires ${fmtDate(r.expiry_date)}` : r.no_expiry ? ' · no expiry' : ''}{r.recheck_reason ? ` · re-check: ${r.recheck_reason}` : ''}</span>
                  </span>
                  <Chip tone={COMPLIANCE_TONE[r.status]}>{COMPLIANCE_LABEL[r.status]}</Chip>
                  {can && r.applicability !== 'not_applies' && <Btn size="sm" onClick={() => setOpen(o => o === r.id ? null : r.id)}>{open === r.id ? 'Close' : 'Evidence'}</Btn>}
                </div>
                {open === r.id && <RecordActions r={r} tenant={tenant} done={() => { setOpen(null); void data.reload(); }} />}
              </div>
            ))}
          </Panel>
        )}
      </Loaded>
    </div>
  );
}

function RecordActions({ r, tenant, done }: { r: ComplianceRecord; tenant: string; done: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const { members } = useMembers(tenant);
  const [file, setFile] = useState<File | null>(null);
  const [expiry, setExpiry] = useState(r.expiry_date ?? '');
  const [noExpiry, setNoExpiry] = useState(r.no_expiry);
  const [result, setResult] = useState<'meets' | 'partial' | 'not_meets'>((r.assessment?.suggested ?? r.assessment?.result ?? 'meets') as 'meets');
  const [note, setNote] = useState(r.assessment?.note ?? '');
  const [plan, setPlan] = useState<{ actions: string; due: string; owner: string } | null>(null);
  const upload = (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    void act.run(async () => {
      const doc = await importDocument({ tenant, agreementId: null, file, docType: 'other', signed: false });
      await submitComplianceEvidence(r.id, doc.id, expiry || null, noExpiry);
    }, 'Evidence added; assessment drafted').then(ok => { if (ok) done(); });
  };
  return (
    <div className="mt-3 flex flex-col gap-3 rounded-xl bg-gv-sunk p-3">
      {r.requirement?.description && <p className="text-[13.5px] text-gv-fg2">{r.requirement.description}</p>}
      <form className="grid gap-2 md:grid-cols-3" onSubmit={upload}>
        <Field label="Evidence file"><input type="file" className="text-[14px]" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Field>
        <Field label="Expiry date"><input type="date" className={inputClass} value={expiry} disabled={noExpiry} onChange={e => setExpiry(e.target.value)} /></Field>
        <div className="flex items-end gap-2 pb-1"><Checkbox showLabel label="No expiry" checked={noExpiry} onChange={setNoExpiry} /><Btn type="submit" icon={<Upload />} disabled={!file}>Add evidence</Btn></div>
      </form>
      {r.assessment && (
        <Note icon="info">Draft assessment ({r.assessment.drafted ?? 'rules'}): <b>{r.assessment.suggested ?? r.assessment.result}</b>. {r.assessment.note}</Note>
      )}
      {(r.status === 'submitted' || r.assessment) && (
        <form className="grid gap-2 md:grid-cols-3" onSubmit={e => { e.preventDefault(); void act.run(() => assessCompliance(r.id, result, note, expiry || null, noExpiry || null), 'Assessment confirmed').then(ok => { if (ok) done(); }); }}>
          <Field label="Result">
            <select className={inputClass} value={result} onChange={e => setResult(e.target.value as typeof result)}>
              <option value="meets">Meets</option><option value="partial">Partly meets</option><option value="not_meets">Does not meet</option>
            </select>
          </Field>
          <div className="md:col-span-2"><Field label="Note"><input className={inputClass} required value={note} onChange={e => setNote(e.target.value)} /></Field></div>
          <div className="flex justify-end md:col-span-3"><Btn type="submit" variant="primary">Confirm assessment</Btn></div>
        </form>
      )}
      {['partial', 'not_meets', 'expired', 'missing'].includes(r.status) && (
        plan ? (
          <form className="grid gap-2 md:grid-cols-3" onSubmit={e => { e.preventDefault(); void act.run(() => createRemediation(r.id, plan.actions.split('\n').map(s => s.trim()).filter(Boolean), plan.due, plan.owner || null), 'Remediation plan created').then(ok => { if (ok) done(); }); }}>
            <div className="md:col-span-3"><Field label="Actions (one per line)"><textarea className={textareaClass} rows={3} required value={plan.actions} onChange={e => setPlan({ ...plan, actions: e.target.value })} /></Field></div>
            <Field label="Due"><input type="date" className={inputClass} required value={plan.due} onChange={e => setPlan({ ...plan, due: e.target.value })} /></Field>
            <Field label="Owner"><MemberSelect members={members} value={plan.owner} onChange={v => setPlan({ ...plan, owner: v })} allowNone="Me" /></Field>
            <div className="flex items-end justify-end gap-2"><Btn onClick={() => setPlan(null)}>Cancel</Btn><Btn type="submit" variant="primary">Create plan</Btn></div>
          </form>
        ) : <div><Btn size="sm" onClick={() => setPlan({ actions: '', due: '', owner: '' })}>Create a remediation plan</Btn></div>
      )}
      <ErrorLine error={act.error} />
    </div>
  );
}

function Remediations({ tenant }: { tenant: string }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(tenant);
  const data = useLoad(() => listRemediations(tenant), [tenant]);
  const [done, setDone] = useState<string | null>(null);
  const can = ws.hasRole('risk_compliance', 'org_admin');
  return (
    <Loaded {...data} empty={d => d.length === 0 && 'No remediation plans. A plan that passes its due date opens an incident.'}>
      {list => (
        <Panel pad={false}>
          {list.map(p => (
            <div key={p.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1"><b>Due {fmtDate(p.due_date)}</b> <span className="text-gv-fg3">· owner {name(p.owner_user)}</span>
                  <ul className="list-disc pl-5 text-[14px]">{p.actions.map((a, i) => <li key={i}>{a}</li>)}</ul></span>
                <Chip tone={p.status === 'done' ? 'good' : p.status === 'failed' ? 'bad' : 'warn'}>{p.status === 'open' ? 'Open' : p.status === 'done' ? 'Done' : 'Missed: incident opened'}</Chip>
                {p.incident_id && <Link className="text-[13.5px] text-gv-accent hover:underline" to={`/app/incidents/${p.incident_id}`}>Incident</Link>}
                {can && p.status === 'open' && <Btn size="sm" onClick={() => setDone(p.id)}>Mark done</Btn>}
              </div>
              {done === p.id && <div className="mt-2"><ReasonForm label="What was done" cta="Mark done" onCancel={() => setDone(null)}
                onSubmit={r => act.run(() => completeRemediation(p.id, r), 'Plan completed').then(ok => { if (ok) { setDone(null); void data.reload(); } })} /></div>}
            </div>
          ))}
          <ErrorLine error={act.error} />
        </Panel>
      )}
    </Loaded>
  );
}

function OffPayroll({ tenant }: { tenant: string }) {
  const ws = useWorkspace()!;
  const data = useLoad(() => listOpw(tenant), [tenant]);
  const can = ws.hasRole('risk_compliance', 'org_admin', 'engagement_owner', 'contract_manager');
  return (
    <div className="flex flex-col gap-3">
      <Note icon="info">A status determination statement is needed for each contractor working through an intermediary when the rules apply. A disagreement must be answered within 45 days.</Note>
      <Loaded {...data} empty={d => d.length === 0 && 'No determinations needed yet. They appear when a contractor is added to a staff augmentation engagement.'}>
        {list => <Panel pad={false}>{list.map(d => <OpwRow key={d.id} d={d} can={can} reload={() => void data.reload()} />)}</Panel>}
      </Loaded>
    </div>
  );
}

function OpwRow({ d, can, reload }: { d: OpwDetermination; can: boolean; reload: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [ask, setAsk] = useState<null | 'determine' | 'disagree' | 'respond'>(null);
  const [outcome, setOutcome] = useState<'inside' | 'outside'>('outside');
  const [received, setReceived] = useState('');
  const done = (ok: boolean) => { if (ok) { setAsk(null); reload(); } };
  return (
    <div className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1">
          <b>{d.assignment?.person_name}</b> <span className="text-gv-fg3">· {d.assignment?.role} · {d.engagement?.ref} {d.engagement?.title}</span>
          <span className="block text-[13.5px] text-gv-fg3">{d.trigger_reason}{d.reasons ? ` · ${d.reasons}` : ''}{d.response_due ? ` · response due ${fmtDate(d.response_due)}` : ''}{d.responded_on ? ` · answered ${fmtDate(d.responded_on)}` : ''}</span>
        </span>
        <Chip tone={d.status === 'required' ? 'warn' : 'good'}>{d.status === 'required' ? 'Determination needed' : d.outcome === 'inside' ? 'Inside IR35' : 'Outside IR35'}</Chip>
        {can && d.status === 'required' && <Btn size="sm" variant="primary" onClick={() => setAsk('determine')}>Record determination</Btn>}
        {can && d.status === 'determined' && !d.disagreement_received_on && <Btn size="sm" onClick={() => setAsk('disagree')}>Disagreement received</Btn>}
        {can && d.disagreement_received_on && !d.responded_on && <Btn size="sm" variant="primary" onClick={() => setAsk('respond')}>Respond</Btn>}
      </div>
      {ask === 'determine' && (
        <div className="mt-2 flex flex-col gap-2">
          <Field label="Outcome"><select className={inputClass} value={outcome} onChange={e => setOutcome(e.target.value as 'inside' | 'outside')}><option value="outside">Outside IR35</option><option value="inside">Inside IR35</option></select></Field>
          <ReasonForm label="Reasons (these go in the status determination statement)" cta="Record" onCancel={() => setAsk(null)}
            onSubmit={r => act.run(() => recordOpwDetermination(d.id, outcome, r), 'Determination recorded').then(done)} />
        </div>
      )}
      {ask === 'disagree' && (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void act.run(() => recordOpwDisagreement(d.id, received), 'Disagreement recorded; 45-day clock started').then(done); }}>
          <Field label="Received on"><input type="date" className={inputClass} required value={received} onChange={e => setReceived(e.target.value)} /></Field>
          <Btn onClick={() => setAsk(null)}>Cancel</Btn><Btn type="submit" variant="primary">Record</Btn>
        </form>
      )}
      {ask === 'respond' && (
        <div className="mt-2 flex flex-col gap-2">
          <Field label="Outcome after review"><select className={inputClass} value={outcome} onChange={e => setOutcome(e.target.value as 'inside' | 'outside')}><option value="outside">Outside IR35</option><option value="inside">Inside IR35</option></select></Field>
          <ReasonForm label="Response with reasons" cta="Record response" onCancel={() => setAsk(null)}
            onSubmit={r => act.run(() => respondOpwDisagreement(d.id, r, outcome), 'Response recorded').then(done)} />
        </div>
      )}
      <ErrorLine error={act.error} />
    </div>
  );
}

/* -------------------------------- Licences -------------------------------- */

const blankLicence = (): LicenceInput => ({ supplier_id: '', product: '', unit: 'seat', entitled_quantity: 0, unit_price: 0, currency: 'GBP', is_ai: false });

export function LicencesPage() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => {
    const [list, usage] = await Promise.all([listLicences(tenant), listLicenceUsage(tenant)]);
    return { list, usage };
  }, [tenant]);
  const can = ws.hasRole('org_admin', 'vendor_lead', 'finance', 'contract_manager');
  const [edit, setEdit] = useState<{ id: string | null; l: LicenceInput } | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const importCsv = () => {
    if (csv === null) return;
    const parsed = parseUsageCsv(csv);
    void act.run(async () => {
      if (!parsed.length) throw new Error('No rows found. Use product,month,quantity[,unit] per line.');
      const n = await importLicenceUsage(tenant, parsed);
      toast(`${n} usage row${n === 1 ? '' : 's'} imported`);
    }).then(ok => { if (ok) { setCsv(null); void data.reload(); } });
  };
  return (
    <>
      <PageHeader title="Licences" sub="Entitlements against usage. Collabov flags overuse as an exception and sustained underuse as savings to raise at true-up."
                  aside={can && <div className="flex gap-2"><Btn icon={<Upload />} onClick={() => setCsv(c => c === null ? '' : null)}>Import usage</Btn><Btn variant="primary" icon={<Plus />} onClick={() => setEdit({ id: null, l: blankLicence() })}>Add licence</Btn></div>} />
      {csv !== null && (
        <Panel className="mb-3.5">
          <Field label="Usage CSV: product,month,quantity[,unit] — month as YYYY-MM">
            <textarea className={cx(textareaClass, 'min-h-[110px] font-mono text-[13px]')} value={csv} onChange={e => setCsv(e.target.value)} placeholder={'product,month,quantity,unit\nMicrosoft 365 E3,2027-01,412'} />
          </Field>
          <div className="mt-2 flex items-center justify-between gap-2">
            <input type="file" accept=".csv,text/csv" className="text-[14px]" onChange={e => { const f = e.target.files?.[0]; if (f) void f.text().then(setCsv); }} />
            <div className="flex gap-2"><Btn onClick={() => setCsv(null)}>Cancel</Btn><Btn variant="primary" onClick={importCsv}>Import</Btn></div>
          </div>
          <ErrorLine error={act.error} />
        </Panel>
      )}
      {edit && <LicenceForm tenant={tenant} edit={edit} onDone={() => { setEdit(null); void data.reload(); }} onCancel={() => setEdit(null)} />}
      <Loaded {...data} empty={d => d.list.length === 0 && 'No licences recorded yet.'}>
        {({ list, usage }) => (
          <Panel pad={false}>
            {list.map(l => <LicenceRow key={l.id} l={l} usage={usage.filter(u => u.licence_id === l.id)} can={can} onEdit={() => setEdit({ id: l.id, l: { ...l } })} reload={() => void data.reload()} />)}
          </Panel>
        )}
      </Loaded>
    </>
  );
}

function LicenceRow({ l, usage, can, onEdit, reload }: { l: Licence; usage: { month: string; quantity: number; converted: number | null; unit: string | null }[]; can: boolean; onEdit: () => void; reload: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [u, setU] = useState<{ month: string; quantity: string; unit: string } | null>(null);
  const latest = usage[0];
  const used = latest ? (latest.converted ?? latest.quantity) : null;
  const over = used != null && used > l.entitled_quantity;
  const pct = used != null ? Math.round((used / l.entitled_quantity) * 100) : null;
  return (
    <div className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1">
          <b>{l.product}</b> <span className="text-gv-fg3">· {l.supplier?.name}{l.is_ai ? ' · AI provider' : ''}</span>
          <span className="block text-[13.5px] text-gv-fg3">
            {Number(l.entitled_quantity).toLocaleString('en-GB')} {l.unit}s at {money(l.unit_price, l.currency)}
            {l.true_up_date ? ` · true-up ${fmtDate(l.true_up_date)}` : ''}{l.term_end ? ` · term ends ${fmtDate(l.term_end)}` : ''}
            {latest ? ` · ${fmtDate(latest.month)}: ${Number(used).toLocaleString('en-GB')} used (${pct}%)` : ' · no usage yet'}
          </span>
        </span>
        {over && <Chip tone="bad">Over entitlement</Chip>}
        {l.overlicensing_flagged_on && <Chip tone="warn">Under 70% for 3 months</Chip>}
        {can && <Btn size="sm" onClick={() => setU(x => x ? null : { month: new Date().toISOString().slice(0, 7), quantity: '', unit: l.usage_unit ?? '' })}>Record usage</Btn>}
        {can && <Btn size="sm" onClick={onEdit}>Edit</Btn>}
      </div>
      {u && (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void act.run(() => recordUsage(l.tenant_id, l.id, `${u.month}-01`, Number(u.quantity), u.unit || null), 'Usage recorded').then(ok => { if (ok) { setU(null); reload(); } }); }}>
          <Field label="Month"><input type="month" className={inputClass} required value={u.month} onChange={e => setU({ ...u, month: e.target.value })} /></Field>
          <Field label="Quantity"><input type="number" min={0} step="any" className={inputClass} required value={u.quantity} onChange={e => setU({ ...u, quantity: e.target.value })} /></Field>
          {l.usage_unit && <Field label={`Unit (converts from ${l.usage_unit})`}><input className={inputClass} value={u.unit} onChange={e => setU({ ...u, unit: e.target.value })} /></Field>}
          <Btn onClick={() => setU(null)}>Cancel</Btn><Btn type="submit" variant="primary">Save</Btn>
        </form>
      )}
      <ErrorLine error={act.error} />
    </div>
  );
}

function LicenceForm({ tenant, edit, onDone, onCancel }: { tenant: string; edit: { id: string | null; l: LicenceInput }; onDone: () => void; onCancel: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const sups = useLoad(() => listSuppliers(tenant), [tenant]);
  const engs = useLoad(() => listEngagements(tenant), [tenant]);
  const { members } = useMembers(tenant);
  const [l, setL] = useState<LicenceInput>(edit.l);
  const set = <K extends keyof LicenceInput>(k: K, v: LicenceInput[K]) => setL(x => ({ ...x, [k]: v }));
  const engOptions = useMemo(() => (engs.data ?? []).filter(e => e.supplier_id === l.supplier_id), [engs.data, l.supplier_id]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body: LicenceInput = {
      supplier_id: l.supplier_id, engagement_id: l.engagement_id || null, product: l.product, unit: l.unit, entitled_quantity: Number(l.entitled_quantity),
      unit_price: Number(l.unit_price), currency: (l.currency || 'GBP').toUpperCase(), term_start: l.term_start || null, term_end: l.term_end || null,
      true_up_date: l.true_up_date || null, true_up_owner: l.true_up_owner || null, usage_unit: l.usage_unit || null,
      conversion_factor: l.conversion_factor ? Number(l.conversion_factor) : null, is_ai: !!l.is_ai,
      model_tier: l.is_ai ? l.model_tier || null : null, retention_terms: l.is_ai ? l.retention_terms || null : null, training_terms: l.is_ai ? l.training_terms || null : null,
    };
    void act.run(() => saveLicence(tenant, edit.id, body), edit.id ? 'Licence updated' : 'Licence added').then(ok => { if (ok) onDone(); });
  };
  return (
    <Panel className="mb-3.5">
      <form className="grid gap-3 md:grid-cols-3" onSubmit={submit}>
        <Field label="Supplier">
          <select className={inputClass} required value={l.supplier_id ?? ''} onChange={e => set('supplier_id', e.target.value)} disabled={!!edit.id}>
            <option value="">Choose…</option>{(sups.data ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Engagement (optional)">
          <select className={inputClass} value={l.engagement_id ?? ''} onChange={e => set('engagement_id', e.target.value)}>
            <option value="">None</option>{engOptions.map(x => <option key={x.id} value={x.id}>{x.ref} · {x.title}</option>)}
          </select>
        </Field>
        <Field label="Product"><input className={inputClass} required minLength={2} value={l.product ?? ''} onChange={e => set('product', e.target.value)} /></Field>
        <Field label="Unit"><select className={inputClass} value={l.unit} onChange={e => set('unit', e.target.value)}>{LICENCE_UNITS.map(u => <option key={u} value={u}>{u.replace('_', ' ')}</option>)}</select></Field>
        <Field label="Entitled quantity"><input type="number" min={1} step="any" className={inputClass} required value={l.entitled_quantity || ''} onChange={e => set('entitled_quantity', Number(e.target.value))} /></Field>
        <Field label="Unit price"><input type="number" min={0} step="any" className={inputClass} value={l.unit_price ?? 0} onChange={e => set('unit_price', Number(e.target.value))} /></Field>
        <Field label="Currency"><input className={inputClass} maxLength={3} value={l.currency ?? 'GBP'} onChange={e => set('currency', e.target.value)} /></Field>
        <Field label="Term starts"><input type="date" className={inputClass} value={l.term_start ?? ''} onChange={e => set('term_start', e.target.value)} /></Field>
        <Field label="Term ends"><input type="date" className={inputClass} value={l.term_end ?? ''} onChange={e => set('term_end', e.target.value)} /></Field>
        <Field label="True-up date"><input type="date" className={inputClass} value={l.true_up_date ?? ''} onChange={e => set('true_up_date', e.target.value)} /></Field>
        <Field label="True-up owner"><MemberSelect members={members} value={l.true_up_owner ?? ''} onChange={v => set('true_up_owner', v)} allowNone="None" /></Field>
        <Field label="Usage reported in (optional)"><input className={inputClass} placeholder="e.g. tokens" value={l.usage_unit ?? ''} onChange={e => set('usage_unit', e.target.value)} /></Field>
        <Field label="Usage units per entitlement unit"><input type="number" step="any" min={0} className={inputClass} value={l.conversion_factor ?? ''} onChange={e => set('conversion_factor', e.target.value ? Number(e.target.value) : null)} /></Field>
        <div className="self-end pb-2"><Checkbox showLabel label="AI provider" checked={!!l.is_ai} onChange={v => set('is_ai', v)} /></div>
        {l.is_ai && (<>
          <Field label="Model tier"><input className={inputClass} value={l.model_tier ?? ''} onChange={e => set('model_tier', e.target.value)} /></Field>
          <Field label="Data retention terms"><input className={inputClass} value={l.retention_terms ?? ''} onChange={e => set('retention_terms', e.target.value)} /></Field>
          <Field label="Training on our data"><input className={inputClass} value={l.training_terms ?? ''} onChange={e => set('training_terms', e.target.value)} /></Field>
        </>)}
        {l.is_ai && edit.id && <div className="md:col-span-3"><Note icon="shield">Changing an AI provider's model tier, retention or training terms starts a compliance re-check.</Note></div>}
        <div className="md:col-span-3"><ErrorLine error={act.error} /></div>
        <div className="flex justify-end gap-2 md:col-span-3"><Btn onClick={onCancel}>Cancel</Btn><Btn type="submit" variant="primary">Save</Btn></div>
      </form>
    </Panel>
  );
}
