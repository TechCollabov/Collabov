import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Copy, Plus, Search, Upload } from 'lucide-react';
import { SupplierImport } from './Integrations';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass } from '../lib';
import { fmtDate, useLoad, useMembers } from './api';
import {
  SCREENING_LABEL, STATUS_TONE, cap, SUPPLIER_TYPE, addOnboardingItem, addSupplier, decideOnboarding, findDuplicates, getSupplier,
  listEngagements, listSuppliers, recordScreening, reviewAiTraining, setAiTrainingUse, updateOnboardingItem, type OnboardingItem, type Screening, type Supplier,
} from './suppliersApi';
import { ErrorLine, Loaded, MemberSelect, ReasonForm, useAction } from './parts';
import { inviteSupplier, latestSupplierInvitation, revokeSupplierInvitation, supplierInvitationLink } from './supplierSideApi';
import type { Engagement } from './suppliersApi';

const TIER_TONE = { low: 'neutral', medium: 'warn', high: 'bad', critical: 'bad' } as const;

/** P1.2 / P1.9: the supplier register. */
export default function Suppliers() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const navigate = useNavigate();
  const list = useLoad(() => listSuppliers(tenant), [tenant]);
  const [q, setQ] = useState('');
  const [view, setView] = useState<'all' | 'onboarding' | 'active'>('all');
  const [importing, setImporting] = useState(false);
  const canAdd = ws.hasRole('org_admin', 'vendor_lead', 'procurement', 'contract_manager', 'engagement_owner');
  const shown = (list.data ?? []).filter(s =>
    (view === 'all' || (view === 'onboarding' ? s.status === 'onboarding' : s.status === 'active' || s.status === 'conditional'))
    && (!q || `${s.name} ${s.domain ?? ''} ${s.company_number ?? ''}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <>
      <PageHeader title="Suppliers" sub="Everyone you buy technology services from, with their onboarding and screening status."
                  aside={canAdd && (
                    <div className="flex gap-2">
                      <Btn icon={<Upload />} onClick={() => setImporting(v => !v)}>Import list</Btn>
                      <Btn variant="primary" icon={<Plus />} onClick={() => navigate('/app/suppliers/new')}>Add supplier</Btn>
                    </div>
                  )} />
      {importing && <div className="mb-3"><SupplierImport onDone={() => { setImporting(false); list.reload(); }} /></div>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs id="sup-view" value={view} onChange={setView} items={[['all', 'All'], ['onboarding', 'Onboarding'], ['active', 'Active']]} />
        <label className="relative ml-auto w-full max-w-[280px]">
          <span className="sr-only">Search suppliers</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gv-fg3" aria-hidden />
          <input className={cx(inputClass, 'pl-9')} value={q} onChange={e => setQ(e.target.value)} placeholder="Search by name, domain or number" />
        </label>
      </div>
      <Loaded {...list} empty={l => l.length === 0 && 'No suppliers yet. Add the suppliers you already work with; they go straight to active and any missing paperwork becomes a dated condition.'}>
        {() => (
          <Panel pad={false}>
            {shown.length === 0 && <p className="p-4 text-gv-fg3">Nothing matches.</p>}
            {shown.map(s => (
              <Link key={s.id} to={`/app/suppliers/${s.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 transition-colors last:border-b-0 hover:bg-gv-sunk">
                <span className="min-w-0">
                  <b className="block truncate">{s.name}</b>
                  <span className="block truncate text-[13.5px] text-gv-fg3">
                    {SUPPLIER_TYPE[s.supplier_type] ?? s.supplier_type} · {cap(s.risk_tier)} risk{s.personal_data ? ' · personal data' : ''}{s.fast_track ? ' · existing relationship' : ''}
                  </span>
                </span>
                <span className="flex flex-wrap justify-end gap-1.5">
                  {s.screening_status === 'possible_match' && <Chip tone="bad">Screening match</Chip>}
                  <Chip tone={STATUS_TONE[s.status]}>{cap(s.status)}</Chip>
                </span>
              </Link>
            ))}
          </Panel>
        )}
      </Loaded>
    </>
  );
}

/** Add a supplier. An existing relationship date fast-tracks it (BYOV). */
export function AddSupplierLive() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const navigate = useNavigate();
  const { members } = useMembers(tenant);
  const act = useAction(toast);
  const [params] = useSearchParams();
  const [existing, setExisting] = useState(true);
  const [f, setF] = useState({
    name: params.get('name') ?? '', company_number: '', vat_number: '', domain: '', supplier_type: 'msp', risk_tier: 'medium', personal_data: false,
    relationship_since: '', contact_name: '', contact_email: '', owner_user: ws.userId ?? '',
  });
  const [dupes, setDupes] = useState<{ id: string; name: string; matched_on: string }[]>([]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(p => ({ ...p, [k]: v }));

  // Check for duplicates as identifying details are typed.
  useEffect(() => {
    if (!f.company_number && !f.vat_number && !f.domain && f.name.length < 3) { setDupes([]); return; }
    const t = setTimeout(() => {
      findDuplicates(tenant, { companyNumber: f.company_number, vat: f.vat_number, domain: f.domain, name: f.name }).then(setDupes).catch(() => setDupes([]));
    }, 350);
    return () => clearTimeout(t);
  }, [tenant, f.company_number, f.vat_number, f.domain, f.name]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.name.trim().length < 2) { act.setError('Enter the supplier\'s name.'); return; }
    if (existing && !f.relationship_since) { act.setError('When did you start working with them? This fast-tracks onboarding.'); return; }
    let row: Supplier | undefined;
    const ok = await act.run(async () => {
      row = await addSupplier(tenant, {
        name: f.name.trim(), company_number: f.company_number.trim() || null, vat_number: f.vat_number.trim() || null, domain: f.domain.trim() || null,
        supplier_type: f.supplier_type, risk_tier: f.risk_tier, personal_data: f.personal_data,
        relationship_since: existing ? f.relationship_since : null, contact_name: f.contact_name.trim() || null,
        contact_email: f.contact_email.trim() || null, owner_user: f.owner_user || null,
      });
    }, existing ? 'Supplier added as active' : 'Supplier added to onboarding');
    if (ok && row) navigate(`/app/suppliers/${row.id}`);
  };

  return (
    <>
      <PageHeader eyebrow={<Link to="/app/suppliers" className="hover:underline">Suppliers</Link>} title="Add a supplier"
                  sub="Nothing is sent to the supplier. Inviting them to Collabov is a separate step." />
      <Panel>
        <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
          <div className="md:col-span-2">
            <Tabs id="sup-kind" value={existing ? 'existing' : 'new'} onChange={v => setExisting(v === 'existing')}
                  items={[['existing', 'We already work with them'], ['new', 'New supplier']]} />
          </div>
          <Field label="Supplier name"><input className={inputClass} value={f.name} onChange={e => set('name', e.target.value)} maxLength={200} /></Field>
          <Field label="Type">
            <select className={inputClass} value={f.supplier_type} onChange={e => set('supplier_type', e.target.value)}>
              {Object.entries(SUPPLIER_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Company number"><input className={inputClass} value={f.company_number} onChange={e => set('company_number', e.target.value)} /></Field>
          <Field label="VAT number"><input className={inputClass} value={f.vat_number} onChange={e => set('vat_number', e.target.value)} /></Field>
          <Field label="Website domain"><input className={inputClass} value={f.domain} onChange={e => set('domain', e.target.value)} placeholder="example.co.uk" /></Field>
          <Field label="Risk tier">
            <select className={inputClass} value={f.risk_tier} onChange={e => set('risk_tier', e.target.value)}>
              {['low', 'medium', 'high', 'critical'].map(t => <option key={t} value={t}>{cap(t)}</option>)}
            </select>
          </Field>
          {existing && <Field label="Working with them since"><input type="date" className={inputClass} value={f.relationship_since} onChange={e => set('relationship_since', e.target.value)} /></Field>}
          <Field label="Relationship owner"><MemberSelect members={members} value={f.owner_user} onChange={v => set('owner_user', v)} allowNone="Choose…" /></Field>
          <Field label="Supplier contact name"><input className={inputClass} value={f.contact_name} onChange={e => set('contact_name', e.target.value)} /></Field>
          <Field label="Supplier contact email"><input type="email" className={inputClass} value={f.contact_email} onChange={e => set('contact_email', e.target.value)} /></Field>
          <div className="md:col-span-2"><Checkbox checked={f.personal_data} onChange={v => set('personal_data', v)} label="They process personal data for us" showLabel /></div>
          {dupes.length > 0 && (
            <Note tone="warn" icon="warn" className="md:col-span-2">
              This may already be on your register:{' '}
              {dupes.map((d, i) => <span key={d.id}>{i > 0 && ', '}<Link className="font-semibold underline" to={`/app/suppliers/${d.id}`}>{d.name}</Link> (same {d.matched_on})</span>)}
            </Note>
          )}
          {existing && (
            <Note tone="accent" icon="info" className="md:col-span-2">
              Existing suppliers go straight to active. Missing paperwork becomes conditions due in 60 days, and screening still runs.
            </Note>
          )}
          <div className="flex justify-end gap-2 md:col-span-2">
            <Btn onClick={() => navigate('/app/suppliers')}>Cancel</Btn>
            <Btn type="submit" variant="primary" disabled={act.busy}>{act.busy ? 'Adding…' : 'Add supplier'}</Btn>
          </div>
        </form>
        <ErrorLine error={act.error} />
      </Panel>
    </>
  );
}

const ITEM_TONE = { open: 'warn', received: 'accent', accepted: 'good', waived: 'neutral', expired: 'bad' } as const;

/** Supplier record: onboarding checklist, screening and the decision. */
export function SupplierDetail() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const d = useLoad(() => getSupplier(id), [id]);
  const engagements = useLoad(() => listEngagements(tenant, id), [tenant, id]);
  const { name } = useMembers(tenant);
  const act = useAction(toast);
  const [screening, setScreening] = useState<Screening | null>(null);
  const [deciding, setDeciding] = useState<'approved' | 'conditional' | 'rejected' | null>(null);
  const [adding, setAdding] = useState(false);
  const isRC = ws.hasRole('risk_compliance', 'org_admin');
  const [aiReview, setAiReview] = useState(false);
  const canDecide = ws.hasRole('vendor_lead', 'org_admin');
  const canEdit = ws.hasRole('org_admin', 'vendor_lead', 'procurement', 'contract_manager', 'engagement_owner', 'risk_compliance');
  const reload = () => { void d.reload(); void engagements.reload(); };

  return (
    <>
      <Link to="/app/suppliers" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All suppliers</Link>
      <Loaded {...d}>
        {({ supplier: s, items }) => {
          const openMandatory = items.filter(i => i.mandatory && !['accepted', 'waived'].includes(i.status));
          return (
            <div className="flex flex-col gap-3.5">
              <PageHeader title={s.name} sub={`${SUPPLIER_TYPE[s.supplier_type] ?? s.supplier_type} · ${cap(s.risk_tier)} risk${s.personal_data ? ' · processes personal data' : ''}`}
                          aside={<span className="flex gap-1.5">{s.control_status && s.control_status !== 'normal' && <Chip tone={s.control_status === 'monitor' ? 'warn' : 'bad'}>{s.control_status === 'monitor' ? 'Monitored' : cap(s.control_status)}</Chip>}<Chip tone={TIER_TONE[s.risk_tier]}>{cap(s.risk_tier)} risk</Chip><Chip tone={STATUS_TONE[s.status]}>{cap(s.status)}</Chip></span>} />
              <p className="-mt-2 flex flex-wrap gap-3 text-[14px]">
                <Link className="text-gv-accent hover:underline" to={`/app/compliance?supplier=${s.id}`}>Compliance</Link>
                <Link className="text-gv-accent hover:underline" to={`/app/incidents?supplier=${s.id}`}>Open an incident</Link>
              </p>
              {s.control_status && ['restricted', 'suspended'].includes(s.control_status) && <Note tone="bad" icon="warn">{cap(s.control_status)} after an incident: no new work orders, and new invoices wait for a risk review.</Note>}
              {s.fast_track && s.status === 'active' && openMandatory.length > 0 && (
                <Note tone="accent" icon="info">Fast-tracked as an existing supplier. {openMandatory.length} condition{openMandatory.length === 1 ? '' : 's'} to complete; the earliest is due {fmtDate(openMandatory.map(i => i.due_date).filter(Boolean).sort()[0] ?? null)}.</Note>
              )}
              {s.screening_status === 'possible_match' && (
                <Note tone="bad" icon="warn">Screening found a possible match. {s.fast_track ? 'The fast-track is suspended' : 'Approval is blocked'} until risk and compliance records a decision.</Note>
              )}
              {s.status === 'rejected' && <Note tone="bad" icon="warn">Rejected in onboarding{s.decision_note ? `: ${s.decision_note}` : ''}.</Note>}
              <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <Panel>
                  <h2 className="mb-2 text-[15.5px] font-semibold">{s.fast_track ? 'Conditions' : 'Onboarding checklist'}</h2>
                  {items.length === 0 && <p className="text-gv-fg3">No checklist items.</p>}
                  {items.map(i => <ChecklistRow key={i.id} item={i} canEdit={canEdit && s.status !== 'rejected'} onChanged={reload} />)}
                  {canEdit && s.status !== 'rejected' && (adding
                    ? <AddItem onCancel={() => setAdding(false)} onSave={async (t, m, due) => { await addOnboardingItem(tenant, s.id, t, m, due); setAdding(false); toast('Item added'); reload(); }} />
                    : <Btn size="sm" className="mt-2" icon={<Plus />} onClick={() => setAdding(true)}>Add item</Btn>)}
                </Panel>
                <div className="flex flex-col gap-3.5">
                  <Panel>
                    <h2 className="mb-2 text-[15.5px] font-semibold">Screening</h2>
                    <KV rows={[
                      ['Result', <Chip key="s" tone={s.screening_status === 'possible_match' || s.screening_status === 'confirmed_match' ? 'bad' : s.screening_status === 'not_run' ? 'neutral' : 'good'}>{SCREENING_LABEL[s.screening_status]}</Chip>],
                      ['Checked', s.screened_at ? fmtDate(s.screened_at) : '—'],
                      ...(s.screening_note ? [['Note', s.screening_note] as [string, string]] : []),
                    ]} />
                    {isRC && s.status !== 'rejected' && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {s.screening_status === 'possible_match' ? (
                          <>
                            <Btn size="sm" variant="primary" onClick={() => setScreening('cleared')}>Clear the match</Btn>
                            <Btn size="sm" variant="danger" onClick={() => setScreening('confirmed_match')}>Confirm the match</Btn>
                          </>
                        ) : (
                          <>
                            <Btn size="sm" onClick={() => void act.run(() => recordScreening(s.id, 'clear'), 'Screening recorded as clear').then(ok => { if (ok) void reload(); })}>Record clear</Btn>
                            <Btn size="sm" onClick={() => setScreening('possible_match')}>Record possible match</Btn>
                          </>
                        )}
                      </div>
                    )}
                    {screening && (
                      <div className="mt-2">
                        <ReasonForm label={screening === 'possible_match' ? 'What was matched?' : 'Why? (recorded on the audit trail)'} cta="Save" onCancel={() => setScreening(null)}
                                    onSubmit={async note => { await recordScreening(s.id, screening, note); setScreening(null); toast('Screening recorded'); reload(); }} />
                      </div>
                    )}
                  </Panel>
                  {s.supplier_type === 'ai_provider' && (
                    <Panel>
                      <h2 className="mb-2 text-[15.5px] font-semibold">AI provider: training on your data</h2>
                      <Field label="Does the provider use customer data to train its models?">
                        <select className={inputClass} disabled={!canEdit || act.busy} value={s.ai_training_use ?? ''}
                                onChange={e => void act.run(() => setAiTrainingUse(s.id, (e.target.value || null) as 'yes' | 'no' | 'unknown' | null), 'Answer recorded').then(ok => { if (ok) void reload(); })}>
                          <option value="">Not answered</option><option value="no">No</option><option value="yes">Yes</option><option value="unknown">Unknown</option>
                        </select>
                      </Field>
                      {s.ai_training_use === 'yes' && (s.ai_training_reviewed_at
                        ? <p className="mt-2 text-[14px] text-gv-fg2">Reviewed by risk and compliance on {fmtDate(s.ai_training_reviewed_at)}: {s.ai_training_review_note}</p>
                        : <Note tone="warn" icon="warn" className="mt-2">Risk and compliance must review this before the supplier can be active.</Note>)}
                      {s.ai_training_use === 'yes' && !s.ai_training_reviewed_at && ws.hasRole('risk_compliance') && (
                        aiReview
                          ? <div className="mt-2"><ReasonForm label="Outcome of the review (e.g. opt-out signed, data excluded)" cta="Record review" onCancel={() => setAiReview(false)}
                                                              onSubmit={async note => { await reviewAiTraining(s.id, note); setAiReview(false); toast('Review recorded'); reload(); }} /></div>
                          : <Btn size="sm" className="mt-2" onClick={() => setAiReview(true)}>Record the review</Btn>
                      )}
                    </Panel>
                  )}
                  <Panel>
                    <h2 className="mb-2 text-[15.5px] font-semibold">Details</h2>
                    <KV rows={[
                      ['Company number', s.company_number ?? '—'], ['VAT', s.vat_number ?? '—'], ['Domain', s.domain ?? '—'],
                      ['Contact', s.contact_name || s.contact_email ? `${s.contact_name ?? ''} ${s.contact_email ? `<${s.contact_email}>` : ''}`.trim() : '—'],
                      ['Owner', name(s.owner_user)],
                      ['Relationship since', fmtDate(s.relationship_since)],
                      ['On Collabov', s.participation === 'full_account' ? 'Yes' : s.participation === 'invited' ? 'Invited' : 'Not yet'],
                    ]} />
                  </Panel>
                </div>
              </div>
              {canDecide && s.status === 'onboarding' && (
                <Panel>
                  <h2 className="mb-1 text-[15.5px] font-semibold">Onboarding decision</h2>
                  <p className="mb-2 text-[14px] text-gv-fg3">
                    {openMandatory.length ? `${openMandatory.length} mandatory item${openMandatory.length === 1 ? '' : 's'} still open. Approve with conditions to give each a due date.` : 'Every mandatory item is complete.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Btn variant="primary" disabled={openMandatory.length > 0} onClick={() => void act.run(() => decideOnboarding(s.id, 'approved'), 'Supplier approved').then(ok => { if (ok) void reload(); })}>Approve</Btn>
                    <Btn onClick={() => setDeciding('conditional')}>Approve with conditions</Btn>
                    <Btn variant="danger" onClick={() => setDeciding('rejected')}>Reject</Btn>
                  </div>
                  {deciding && (
                    <div className="mt-2">
                      <ReasonForm label={deciding === 'rejected' ? 'Why is this supplier rejected?' : 'What are the conditions?'} cta={deciding === 'rejected' ? 'Reject supplier' : 'Approve with conditions'}
                                  tone={deciding === 'rejected' ? 'danger' : 'primary'} onCancel={() => setDeciding(null)}
                                  onSubmit={async note => { await decideOnboarding(s.id, deciding, note); setDeciding(null); toast('Decision recorded'); reload(); }} />
                    </div>
                  )}
                </Panel>
              )}
              {s.status !== 'rejected' && <InvitePanel supplier={s} engagements={engagements.data ?? []} canInvite={canEdit} />}
              <Panel>
                <h2 className="mb-2 flex items-center justify-between text-[15.5px] font-semibold">
                  Engagements
                  {s.status !== 'rejected' && <Link to={`/app/engagements/new?supplier=${s.id}`} className="text-[14px] font-medium text-gv-accent hover:underline">New engagement</Link>}
                </h2>
                <Loaded {...engagements} empty={l => l.length === 0 && 'No engagements with this supplier yet.'}>
                  {l => <>{l.map(e => (
                    <Link key={e.id} to={`/app/engagements/${e.id}`} className="flex items-center gap-2 border-b-[0.5px] border-gv-line py-2 last:border-b-0 hover:text-gv-accent">
                      <span className="min-w-0 flex-1 truncate">{e.ref} · {e.title}</span><Chip tone={STATUS_TONE[e.status]}>{cap(e.status)}</Chip>
                    </Link>
                  ))}</>}
                </Loaded>
              </Panel>
              <ErrorLine error={act.error} />
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

function ChecklistRow({ item, canEdit, onChanged }: { item: OnboardingItem; canEdit: boolean; onChanged: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [expiry, setExpiry] = useState(item.expires_on ?? '');
  const overdue = item.due_date && !['accepted', 'waived'].includes(item.status) && item.due_date < new Date().toISOString().slice(0, 10);
  const save = (p: Parameters<typeof updateOnboardingItem>[1], msg: string) => void act.run(() => updateOnboardingItem(item.id, p), msg).then(ok => { if (ok) void onChanged(); });
  return (
    <div className="border-b-[0.5px] border-gv-line py-2.5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <b className="min-w-0 flex-1">{item.title}{!item.mandatory && <span className="ml-1 text-[13px] font-normal text-gv-fg3">(optional)</span>}</b>
        <Chip tone={ITEM_TONE[item.status]}>{cap(item.status)}</Chip>
      </div>
      <p className="text-[13.5px] text-gv-fg3">{item.detail}{item.due_date ? ` · due ${fmtDate(item.due_date)}` : ''}{item.expires_on ? ` · expires ${fmtDate(item.expires_on)}` : ''}</p>
      {overdue && <p className="text-[13.5px] text-gv-bad">Overdue</p>}
      {canEdit && !['accepted', 'waived'].includes(item.status) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          {item.status === 'open' && <Btn size="sm" onClick={() => save({ status: 'received' }, 'Marked received')}>Mark received</Btn>}
          <label className="flex items-center gap-1.5 text-[13px] text-gv-fg3">Expires
            <input type="date" aria-label={`Expiry for ${item.title}`} className={cx(inputClass, 'h-8 w-[150px]')} value={expiry} onChange={e => setExpiry(e.target.value)} />
          </label>
          <Btn size="sm" variant="primary" onClick={() => save({ status: 'accepted', expires_on: expiry || null }, 'Accepted')}>Accept</Btn>
          {!item.mandatory && <Btn size="sm" variant="ghost" onClick={() => save({ status: 'waived' }, 'Waived')}>Waive</Btn>}
        </div>
      )}
      {item.status === 'expired' && <p className="text-[13.5px] text-gv-bad">This evidence has expired. Ask the supplier for a current copy.</p>}
      <ErrorLine error={act.error} />
    </div>
  );
}

function AddItem({ onSave, onCancel }: { onSave: (title: string, mandatory: boolean, due: string | null) => Promise<void>; onCancel: () => void }) {
  const [t, setT] = useState('');
  const [m, setM] = useState(true);
  const [due, setDue] = useState('');
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!t.trim()) { setErr('Give the item a title.'); return; }
    try { await onSave(t.trim(), m, due || null); } catch (x) { setErr(x instanceof Error ? x.message : 'That did not work'); }
  };
  return (
    <form onSubmit={submit} className="mt-2 grid gap-2 rounded-xl bg-gv-sunk p-3 md:grid-cols-[minmax(0,1fr)_160px_auto] md:items-end">
      <Field label="Item"><input className={inputClass} value={t} onChange={e => setT(e.target.value)} autoFocus /></Field>
      <Field label="Due"><input type="date" className={inputClass} value={due} onChange={e => setDue(e.target.value)} /></Field>
      <div className="flex items-center gap-2"><Checkbox checked={m} onChange={setM} label="Mandatory" showLabel /><Btn onClick={onCancel}>Cancel</Btn><Btn type="submit" variant="primary">Add</Btn></div>
      {err && <p role="alert" className="text-[14px] text-gv-bad md:col-span-3">{err}</p>}
    </form>
  );
}


const INVITE_TEXT: Record<string, string> = {
  pending_approval: 'Waiting for a vendor lead to approve sending it.', sent: 'Sent. They see only the engagements you shared, after signing in with the invited email.',
  accepted: 'They accepted and work with you on Collabov.', declined: 'They declined. You keep governing the engagement yourself.',
  revoked: 'Withdrawn.', expired: 'Expired before they accepted.', rejected: 'Not approved, so it was never sent.',
};

/** M01-R05: invite the supplier to take part (optional, needs approval). */
function InvitePanel({ supplier, engagements, canInvite }: { supplier: Supplier; engagements: Engagement[]; canInvite: boolean }) {
  const { toast } = useShell();
  const navigate = useNavigate();
  const inv = useLoad(() => latestSupplierInvitation(supplier.id), [supplier.id]);
  const act = useAction(toast);
  const live = engagements.filter(e => !['closed', 'cancelled'].includes(e.status));
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ email: supplier.contact_email ?? '', share: live.map(e => e.id), message: '' });
  const [link, setLink] = useState<string | null>(null);
  const current = inv.data;
  const pending = current && (current.status === 'pending_approval' || current.status === 'sent');
  return (
    <Panel>
      <h2 className="mb-1 text-[15.5px] font-semibold">Supplier on Collabov</h2>
      <p className="mb-2 text-[14px] text-gv-fg3">
        {supplier.participation === 'full_account' ? 'This supplier works with you in its own Collabov workspace.'
          : current ? INVITE_TEXT[current.status] : 'Optional. Without it you govern everything yourself and the supplier receives nothing.'}
      </p>
      {current && pending && (
        <div className="flex flex-wrap gap-2">
          {current.status === 'pending_approval' && current.approval_request_id && <Btn size="sm" onClick={() => navigate(`/app/approvals/${current.approval_request_id}`)}>Open approval</Btn>}
          {current.status === 'sent' && <Btn size="sm" icon={<Copy />} onClick={() => void act.run(async () => { const l = await supplierInvitationLink(current.id); setLink(l); if (l) await navigator.clipboard?.writeText(l).catch(() => {}); }, 'Link copied')}>Copy link</Btn>}
          {canInvite && <Btn size="sm" variant="ghost-danger" onClick={() => void act.run(() => revokeSupplierInvitation(current.id), 'Invitation withdrawn').then(ok => { if (ok) void inv.reload(); })}>Withdraw</Btn>}
        </div>
      )}
      {link && <input readOnly aria-label="Invitation link" className={cx(inputClass, 'mt-2')} value={link} onFocus={e => e.target.select()} />}
      {canInvite && !pending && supplier.participation !== 'full_account' && (open ? (
        <form className="mt-2 flex flex-col gap-2.5" onSubmit={e => {
          e.preventDefault();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) { act.setError('Enter the supplier contact\'s work email.'); return; }
          void act.run(() => inviteSupplier(supplier.id, f.email.trim(), f.share, f.message.trim()), 'Invitation sent for approval').then(ok => { if (ok) { setOpen(false); void inv.reload(); } });
        }}>
          <Field label="Supplier contact email"><input type="email" className={inputClass} value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></Field>
          {live.length > 0 && (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-[13.5px] font-medium text-gv-fg2">Share these engagements</legend>
              {live.map(e => <Checkbox key={e.id} checked={f.share.includes(e.id)} label={`${e.ref} · ${e.title}`} showLabel
                                       onChange={v => setF({ ...f, share: v ? [...f.share, e.id] : f.share.filter(x => x !== e.id) })} />)}
            </fieldset>
          )}
          <Field label="Message (optional)"><input className={inputClass} value={f.message} onChange={e => setF({ ...f, message: e.target.value })} /></Field>
          <div className="flex justify-end gap-2"><Btn onClick={() => setOpen(false)}>Cancel</Btn><Btn type="submit" variant="primary" disabled={act.busy}>Request approval to invite</Btn></div>
        </form>
      ) : <Btn size="sm" onClick={() => setOpen(true)}>Invite to Collabov</Btn>)}
      <ErrorLine error={act.error} />
    </Panel>
  );
}
