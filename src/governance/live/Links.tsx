import { useEffect, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { Btn, Checkbox, Chip, Field, Note } from '../ui';
import { inputClass, textareaClass } from '../lib';
import { fmtDate, money } from './api';
import { ENGAGEMENT_TYPE, LINE_TYPE, cap, lineValue, type LineType } from './suppliersApi';
import {
  acceptByoc, acceptSupplierInvitation, byocPreview, byocReview, createOrganisation, declineByoc, declineSupplierInvitation, supplierInvitePreview,
  type ByocPreview, type ByocReview, type ByocSections, type SupplierInvitePreview,
} from './supplierSideApi';
import type { Workspace } from '../workspace';

/* Links sent outside an organisation: a customer inviting its supplier
 * (/supplier-invite/<token>) and a supplier bringing its customer
 * (/byoc/<token>). The public page shows who sent it; once the right person
 * signs in, the workspace gate offers the acceptance step. */

export type PendingLink = { kind: 'supplier' | 'byoc'; token: string };
const KEY = 'gv.pending-link';
export const pendingLink = {
  get: (): PendingLink | null => { try { const v = localStorage.getItem(KEY); return v ? JSON.parse(v) as PendingLink : null; } catch { return null; } },
  set: (p: PendingLink) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* this visit only */ } },
  clear: () => { try { localStorage.removeItem(KEY); } catch { /* nothing stored */ } },
};

const STATUS_TEXT: Record<string, string> = {
  accepted: 'This invitation has already been accepted.',
  declined: 'This invitation was declined.',
  revoked: 'This invitation was withdrawn by the sender.',
  withdrawn: 'This invitation was withdrawn by the sender.',
  expired: 'This invitation has expired. Ask the sender for a new one.',
  rejected: 'This invitation was not approved by the sender.',
  pending_approval: 'This invitation has not been sent yet.',
};

function PublicFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-lg flex-col justify-center px-4 py-12">
      <div className="rounded-2xl border border-gray-100 bg-white p-8 shadow-sm">
        <h1 className="!mb-3 !text-2xl font-bold text-[#0B2D59]">{title}</h1>
        {children}
      </div>
    </div>
  );
}
function SignInButtons({ email, org }: { email: string; org: string }) {
  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Link to="/signin" state={{ from: { pathname: '/app' } }} className="inline-flex flex-1 items-center justify-center rounded-lg bg-[#0070F3] px-5 py-3 font-semibold text-white hover:bg-blue-700">Sign in</Link>
        <Link to={`/signup?email=${encodeURIComponent(email)}&org=${encodeURIComponent(org)}`} className="inline-flex flex-1 items-center justify-center rounded-lg border-2 border-[#0070F3] px-5 py-3 font-semibold text-[#0070F3] hover:bg-blue-50">Create an account</Link>
      </div>
      <p className="mt-4 text-sm text-gray-500">Use {email}. The link works only for that address; we check it before showing anything else.</p>
    </>
  );
}

/** /supplier-invite/:token — a customer invites its supplier. */
export function SupplierInviteLanding() {
  const { token = '' } = useParams();
  const { user, loading } = useAuth() as { user: unknown; loading?: boolean };
  const navigate = useNavigate();
  const [p, setP] = useState<SupplierInvitePreview | null | undefined>(undefined);
  useEffect(() => {
    supplierInvitePreview(token).then(v => { setP(v); if (v?.status === 'open') pendingLink.set({ kind: 'supplier', token }); }).catch(() => setP(null));
  }, [token]);
  useEffect(() => { if (!loading && user && p?.status === 'open') navigate('/app', { replace: true }); }, [user, loading, p, navigate]);
  return (
    <PublicFrame title="Work together on Collabov">
      {p === undefined && <p className="text-gray-500">Opening your invitation…</p>}
      {p === null && <p className="text-red-600">This invitation link is not valid. Check you copied all of it.</p>}
      {p && p.status !== 'open' && <p className="text-red-600">{STATUS_TEXT[p.status] ?? 'This invitation can no longer be used.'}</p>}
      {p?.status === 'open' && (
        <>
          <p className="mb-3 text-gray-700"><b>{p.customer}</b> uses Collabov to govern its suppliers and has invited <b>{p.supplier}</b> to take part.</p>
          {p.engagements.length > 0 && <p className="mb-3 text-gray-700">You will see: {p.engagements.join(', ')}. Nothing else of theirs.</p>}
          {p.message && <blockquote className="mb-4 border-l-4 border-blue-200 pl-3 text-gray-600">{p.message}</blockquote>}
          <SignInButtons email={p.email} org={p.supplier} />
        </>
      )}
    </PublicFrame>
  );
}

/** /byoc/:token — a supplier has prepared an engagement for its customer. */
export function ByocLanding() {
  const { token = '' } = useParams();
  const { user, loading } = useAuth() as { user: unknown; loading?: boolean };
  const navigate = useNavigate();
  const [p, setP] = useState<ByocPreview | null | undefined>(undefined);
  useEffect(() => {
    byocPreview(token).then(v => { setP(v); if (v?.status === 'open') pendingLink.set({ kind: 'byoc', token }); }).catch(() => setP(null));
  }, [token]);
  useEffect(() => { if (!loading && user && p?.status === 'open') navigate('/app', { replace: true }); }, [user, loading, p, navigate]);
  return (
    <PublicFrame title="Your supplier has prepared an engagement">
      {p === undefined && <p className="text-gray-500">Opening…</p>}
      {p === null && <p className="text-red-600">This link is not valid. Check you copied all of it.</p>}
      {p && p.status !== 'open' && <p className="text-red-600">{STATUS_TEXT[p.status] ?? 'This link can no longer be used.'}</p>}
      {p?.status === 'open' && (
        <>
          <p className="mb-3 text-gray-700"><b>{p.supplier}</b> has prepared <b>{p.title}</b> (contract {p.contract_ref}) for <b>{p.customer_org_name}</b> to review on Collabov.</p>
          <p className="mb-4 text-gray-700">Nothing is stored in your organisation until you accept it. You review each section and keep only what you accept. You can also decline and stop further invitations.</p>
          <SignInButtons email={p.contact_email} org={p.customer_org_name} />
          {p.expires_at && <p className="mt-2 text-sm text-gray-500">Open until {fmtDate(p.expires_at)}.</p>}
        </>
      )}
    </PublicFrame>
  );
}

/* ------------------------- Inside the workspace gate ------------------------- */

function OrgChooser({ options, suggested, value, onChange, kindLabel }: {
  options: Workspace[]; suggested: string; value: { id: string; newName: string }; onChange: (v: { id: string; newName: string }) => void; kindLabel: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      {options.length > 0 && (
        <Field label={`Your ${kindLabel} organisation`}>
          <select className={inputClass} value={value.id} onChange={e => onChange({ ...value, id: e.target.value })}>
            {options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
            <option value="">Create a new organisation…</option>
          </select>
        </Field>
      )}
      {value.id === '' && (
        <Field label="New organisation name"><input className={inputClass} value={value.newName} placeholder={suggested} onChange={e => onChange({ ...value, newName: e.target.value })} /></Field>
      )}
    </div>
  );
}

/** Accept a customer's invitation into a supplier organisation. */
export function AcceptSupplierInvite({ token, workspaces, onDone }: { token: string; workspaces: Workspace[]; onDone: (tenant: string | null) => void }) {
  const [p, setP] = useState<SupplierInvitePreview | null | undefined>(undefined);
  const admin = workspaces.filter(w => w.kind === 'supplier' && w.roles.includes('org_admin'));
  const [org, setOrg] = useState({ id: admin[0]?.id ?? '', newName: '' });
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { supplierInvitePreview(token).then(setP).catch(() => setP(null)); }, [token]);
  const done = (t: string | null) => { pendingLink.clear(); onDone(t); };
  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true); setError('');
    try { done(await fn()); } catch (e) { setError(e instanceof Error ? e.message : 'That did not work'); } finally { setBusy(false); }
  };
  if (p === undefined) return <p className="text-gv-fg3">Opening your invitation…</p>;
  if (!p || p.status !== 'open') {
    return <><Note tone="warn" icon="warn">{p ? STATUS_TEXT[p.status] ?? 'This invitation can no longer be used.' : 'This invitation link is not valid.'}</Note><div className="mt-4 flex justify-end"><Btn onClick={() => done(null)}>Continue</Btn></div></>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-gv-fg2"><b>{p.customer}</b> invited <b>{p.supplier}</b>. Once you accept you will see {p.engagements.length ? p.engagements.join(', ') : 'what they share with you'}, and nothing else of theirs.</p>
      <OrgChooser options={admin} suggested={p.supplier} value={org} onChange={setOrg} kindLabel="supplier" />
      {error && <Note tone="warn" icon="warn">{error}</Note>}
      {declining ? (
        <>
          <Field label="Reason (optional)"><textarea className={textareaClass} rows={2} value={reason} onChange={e => setReason(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Btn onClick={() => setDeclining(false)}>Back</Btn><Btn variant="danger" disabled={busy} onClick={() => run(async () => { await declineSupplierInvitation(token, reason.trim() || null); return null; })}>Decline invitation</Btn></div>
        </>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Btn variant="ghost-danger" onClick={() => setDeclining(true)}>Decline</Btn>
          <Btn variant="primary" disabled={busy} onClick={() => run(async () => {
            const tenant = org.id || await createOrganisation((org.newName || p.supplier).trim(), 'supplier');
            await acceptSupplierInvitation(token, tenant);
            return tenant;
          })}>{busy ? 'Accepting…' : 'Accept invitation'}</Btn>
        </div>
      )}
    </div>
  );
}

const SECTION_LABEL: Record<keyof ByocSections, string> = { sow_lines: 'Scope lines', slas: 'Service levels', contacts: 'Contacts', team: 'Supplier team' };

/** Review a supplier's draft section by section, then accept or decline. */
export function ReviewByoc({ token, workspaces, onDone }: { token: string; workspaces: Workspace[]; onDone: (tenant: string | null, path?: string) => void }) {
  const [p, setP] = useState<ByocPreview | null | undefined>(undefined);
  const [draft, setDraft] = useState<ByocReview | null>(null);
  const eligible = workspaces.filter(w => w.kind === 'customer' && (w.roles.includes('org_admin') || w.roles.includes('vendor_lead')));
  const [org, setOrg] = useState({ id: eligible[0]?.id ?? '', newName: '' });
  const [accept, setAccept] = useState<Record<keyof ByocSections, boolean>>({ sow_lines: true, slas: true, contacts: true, team: true });
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [block, setBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    byocPreview(token).then(v => {
      setP(v);
      if (v?.status === 'open') byocReview(token).then(setDraft).catch(e => setError(e instanceof Error ? e.message : 'Could not open the draft'));
    }).catch(() => setP(null));
  }, [token]);
  const done = (t: string | null, path?: string) => { pendingLink.clear(); onDone(t, path); };
  if (p === undefined) return <p className="text-gv-fg3">Opening…</p>;
  if (!p || p.status !== 'open') {
    return <><Note tone="warn" icon="warn">{p ? STATUS_TEXT[p.status] ?? 'This link can no longer be used.' : 'This link is not valid.'}</Note><div className="mt-4 flex justify-end"><Btn onClick={() => done(null)}>Continue</Btn></div></>;
  }
  if (!draft) return error ? <><Note tone="warn" icon="warn">{error}</Note><div className="mt-4 flex justify-end"><Btn onClick={() => done(null)}>Continue without it</Btn></div></> : <p className="text-gv-fg3">Opening the draft…</p>;
  const s = draft.sections;
  const total = s.sow_lines.reduce((n, l) => n + lineValue({ price_basis: l.price_basis === 'unit' ? 'unit' : 'fixed', amount: l.amount ?? null, rate: l.rate ?? null, quantity: l.quantity ?? null }), 0);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-gv-fg2"><b>{draft.supplier}</b> prepared <b>{draft.title}</b> · contract {draft.contract_ref} · {ENGAGEMENT_TYPE[draft.engagement_type] ?? draft.engagement_type} since {fmtDate(draft.start_date)}. Everything below is supplier-provided. Keep only what you accept; you can edit it afterwards.</p>
      {(Object.keys(SECTION_LABEL) as (keyof ByocSections)[]).map(k => (
        <section key={k} className="rounded-xl border-[0.5px] border-gv-line p-3">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold">{SECTION_LABEL[k]} <span className="font-normal text-gv-fg3">({s[k].length})</span></h2>
            {s[k].length > 0 ? <Checkbox checked={accept[k]} onChange={v => setAccept({ ...accept, [k]: v })} label={`Accept ${SECTION_LABEL[k].toLowerCase()}`} showLabel /> : <Chip>Empty</Chip>}
          </div>
          {k === 'sow_lines' && s.sow_lines.map(l => (
            <div key={l.ref} className="text-[14px]"><b>{l.ref}</b> {l.title} · {LINE_TYPE[l.line_type as LineType] ?? cap(l.line_type)} · {money(l.price_basis === 'unit' ? (l.rate ?? 0) * (l.quantity ?? 0) : l.amount ?? 0)}{l.acceptance_criteria ? <span className="block text-gv-fg3">Acceptance: {l.acceptance_criteria}</span> : null}</div>
          ))}
          {k === 'sow_lines' && s.sow_lines.length > 0 && <div className="mt-1 text-[14px] text-gv-fg2">Total {money(total)}</div>}
          {k === 'slas' && s.slas.map((x, i) => <div key={i} className="text-[14px]">{x.name}: <b>{x.target}</b>{x.measure ? ` · ${x.measure}` : ''}</div>)}
          {k === 'contacts' && s.contacts.map((x, i) => <div key={i} className="text-[14px]">{x.name} · {x.role} · {x.email}</div>)}
          {k === 'team' && s.team.map((x, i) => <div key={i} className="text-[14px]">{x.name} · {x.role}</div>)}
        </section>
      ))}
      <OrgChooser options={eligible} suggested={p.customer_org_name} value={org} onChange={setOrg} kindLabel="customer" />
      {error && <Note tone="warn" icon="warn">{error}</Note>}
      {declining ? (
        <>
          <Field label="Reason (optional)"><textarea className={textareaClass} rows={2} value={reason} onChange={e => setReason(e.target.value)} /></Field>
          <Checkbox checked={block} onChange={setBlock} label={`Stop further invitations from ${draft.supplier}`} showLabel />
          <div className="flex justify-end gap-2">
            <Btn onClick={() => setDeclining(false)}>Back</Btn>
            <Btn variant="danger" disabled={busy} onClick={async () => {
              setBusy(true); setError('');
              try { await declineByoc(token, reason.trim() || null, block); done(null); } catch (e) { setError(e instanceof Error ? e.message : 'That did not work'); } finally { setBusy(false); }
            }}>Decline</Btn>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Btn variant="ghost-danger" onClick={() => setDeclining(true)}>Decline</Btn>
          <Btn variant="primary" disabled={busy} onClick={async () => {
            setBusy(true); setError('');
            try {
              const tenant = org.id || await createOrganisation((org.newName || p.customer_org_name).trim(), 'customer');
              const eng = await acceptByoc(token, tenant, accept);
              done(tenant, `/app/engagements/${eng}`);
            } catch (e) { setError(e instanceof Error ? e.message : 'That did not work'); } finally { setBusy(false); }
          }}>{busy ? 'Accepting…' : 'Accept selected sections'}</Btn>
        </div>
      )}
    </div>
  );
}
