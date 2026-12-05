import { useState, type FormEvent } from 'react';
import { ShieldCheck, Upload } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, Field, Note, PageHeader, Panel, Toggle } from '../ui';
import { inputClass, textareaClass } from '../lib';
import { importDocument, signedFileUrl } from '../contracts/api';
import { fmtDate, useLoad } from './api';
import { SUPPLIER_TYPE, cap } from './suppliersApi';
import {
  getProfile, listVerifications, pendingVerifications, reviewVerification, saveProfile, submitVerification, verificationBadge, type SupplierProfile,
} from './supplierSideApi';
import { ErrorLine, Loaded, useAction } from './parts';

const list = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean);

/** P1.6: the supplier's own profile, discovery opt-in and verification. */
export default function Profile() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const data = useLoad(async () => {
    const [profile, verifications, badge] = await Promise.all([getProfile(tenant), listVerifications(tenant), verificationBadge(tenant)]);
    return { profile, verifications, badge };
  }, [tenant]);
  const isAdmin = ws.hasRole('org_admin');
  return (
    <>
      <PageHeader title="Profile and verification" sub="What customers see about you. Verified facts are shown apart from what you say about yourself." />
      <Loaded {...data}>
        {({ profile, verifications, badge }) => (
          <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <ProfileForm tenant={tenant} initial={profile} name={ws.workspace.name} editable={isAdmin} onSaved={data.reload} />
            <Panel className="flex flex-col gap-3">
              <h2 className="flex items-center gap-2 text-[15.5px] font-semibold"><ShieldCheck className="h-4.5 w-4.5 text-gv-accent" aria-hidden />Verification</h2>
              {badge ? <Note tone={badge === 'Verification expired' ? 'warn' : 'good'} icon="info">{badge}</Note>
                     : <Note icon="info">Not verified yet. Collabov staff review an official company document; customers then see when, by whom and which document. This is a document review, not a live registry check.</Note>}
              {verifications.map(v => (
                <div key={v.id} className="border-b-[0.5px] border-gv-line pb-2 text-[14px] last:border-b-0">
                  <div className="flex items-center gap-2"><b className="min-w-0 flex-1">{v.document_type} ({v.country})</b><Chip tone={v.status === 'approved' ? 'good' : v.status === 'rejected' ? 'bad' : 'warn'}>{v.status === 'submitted' ? 'Under review' : cap(v.status)}</Chip></div>
                  <span className="text-gv-fg3">Sent {fmtDate(v.created_at)}{v.reviewed_at ? ` · reviewed ${fmtDate(v.reviewed_at)} by ${v.reviewer_name}` : ''}{v.expires_on ? ` · expires ${fmtDate(v.expires_on)}` : ''}</span>
                  {v.note && <span className="block text-gv-fg2">{v.note}</span>}
                </div>
              ))}
              {isAdmin && <VerificationForm tenant={tenant} onDone={data.reload} />}
            </Panel>
          </div>
        )}
      </Loaded>
    </>
  );
}

function ProfileForm({ tenant, initial, name, editable, onSaved }: { tenant: string; initial: SupplierProfile | null; name: string; editable: boolean; onSaved: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [f, setF] = useState({
    display_name: initial?.display_name ?? name, supplier_type: initial?.supplier_type ?? 'msp', services: (initial?.services ?? []).join(', '),
    location: initial?.location ?? '', country: initial?.country ?? 'GB', size_band: initial?.size_band ?? '', certifications: (initial?.certifications ?? []).join(', '),
    summary: initial?.summary ?? '', website: initial?.website ?? '', company_number: initial?.company_number ?? '', discoverable: initial?.discoverable ?? false,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.display_name.trim().length < 2) { act.setError('Enter your company name.'); return; }
    void act.run(() => saveProfile({
      tenant_id: tenant, display_name: f.display_name.trim(), supplier_type: f.supplier_type, services: list(f.services), location: f.location.trim() || null,
      country: f.country.trim().toUpperCase().slice(0, 2) || 'GB', size_band: f.size_band || null, certifications: list(f.certifications), summary: f.summary.trim(),
      website: f.website.trim() || null, company_number: f.company_number.trim() || null, discoverable: f.discoverable,
    }), 'Profile saved').then(ok => { if (ok) void onSaved(); });
  };
  return (
    <Panel>
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        <Field label="Company name"><input className={inputClass} disabled={!editable} value={f.display_name} onChange={e => setF({ ...f, display_name: e.target.value })} /></Field>
        <Field label="Supplier type">
          <select className={inputClass} disabled={!editable} value={f.supplier_type} onChange={e => setF({ ...f, supplier_type: e.target.value })}>
            {Object.entries(SUPPLIER_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <div className="md:col-span-2"><Field label="Services (comma separated)"><input className={inputClass} disabled={!editable} value={f.services} onChange={e => setF({ ...f, services: e.target.value })} placeholder="service desk, azure, endpoint management" /></Field></div>
        <Field label="Location"><input className={inputClass} disabled={!editable} value={f.location} onChange={e => setF({ ...f, location: e.target.value })} /></Field>
        <Field label="Country code"><input className={inputClass} disabled={!editable} value={f.country} maxLength={2} onChange={e => setF({ ...f, country: e.target.value })} /></Field>
        <Field label="Size">
          <select className={inputClass} disabled={!editable} value={f.size_band} onChange={e => setF({ ...f, size_band: e.target.value })}>
            <option value="">Not stated</option>{['micro', 'small', 'medium', 'large'].map(s => <option key={s} value={s}>{cap(s)}</option>)}
          </select>
        </Field>
        <Field label="Company number"><input className={inputClass} disabled={!editable} value={f.company_number} onChange={e => setF({ ...f, company_number: e.target.value })} /></Field>
        <div className="md:col-span-2"><Field label="Certifications (comma separated)"><input className={inputClass} disabled={!editable} value={f.certifications} onChange={e => setF({ ...f, certifications: e.target.value })} placeholder="ISO 27001, Cyber Essentials Plus" /></Field></div>
        <Field label="Website"><input className={inputClass} disabled={!editable} value={f.website} onChange={e => setF({ ...f, website: e.target.value })} /></Field>
        <div className="md:col-span-2"><Field label="About you"><textarea className={textareaClass} rows={3} disabled={!editable} value={f.summary} maxLength={2000} onChange={e => setF({ ...f, summary: e.target.value })} /></Field></div>
        <div className="md:col-span-2"><Toggle checked={f.discoverable} onChange={v => editable && setF({ ...f, discoverable: v })} label="Let new customers find us in the Collabov directory (needs verification)" /></div>
        {editable && <div className="flex justify-end md:col-span-2"><Btn type="submit" variant="primary" disabled={act.busy}>Save profile</Btn></div>}
      </form>
      <ErrorLine error={act.error} />
    </Panel>
  );
}

function VerificationForm({ tenant, onDone }: { tenant: string; onDone: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [country, setCountry] = useState('GB');
  const [docType, setDocType] = useState('Companies House certificate of incorporation');
  const [file, setFile] = useState<File | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!file) { act.setError('Choose the document to upload.'); return; }
    if (!docType.trim()) { act.setError('Say which document this is.'); return; }
    void act.run(async () => {
      const doc = await importDocument({ tenant, agreementId: null, file, docType: 'other', signed: false });
      if (doc.scan && doc.scan.status !== 'clean') throw new Error(`The file did not pass the checks${doc.scan.detail ? `: ${doc.scan.detail}` : ''}.`);
      await submitVerification(tenant, country.trim().toUpperCase().slice(0, 2), docType.trim(), doc.id);
    }, 'Sent for review').then(ok => { if (ok) { setFile(null); onDone(); } });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-xl bg-gv-sunk p-3">
      <div className="grid gap-2 sm:grid-cols-[90px_minmax(0,1fr)]">
        <Field label="Country"><input className={inputClass} value={country} maxLength={2} onChange={e => setCountry(e.target.value)} /></Field>
        <Field label="Document"><input className={inputClass} value={docType} onChange={e => setDocType(e.target.value)} /></Field>
      </div>
      <Field label="File (PDF or image)"><input type="file" accept="application/pdf,image/png,image/jpeg" className="text-[14px]" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Field>
      <div className="flex justify-end"><Btn type="submit" icon={<Upload />} disabled={act.busy}>{act.busy ? 'Uploading…' : 'Send for verification'}</Btn></div>
      <ErrorLine error={act.error} />
    </form>
  );
}

/** Collabov staff: review supplier verification documents (M04-R04). */
export function PlatformVerifications() {
  const { toast } = useShell();
  const queue = useLoad(() => pendingVerifications(), []);
  const act = useAction(toast);
  const [expiry, setExpiry] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  return (
    <>
      <PageHeader title="Supplier verifications" sub="Review each document against the country's official registry format. Record its expiry; the badge reads 'document-reviewed', never a live registry check." />
      <Loaded {...queue} empty={l => l.length === 0 && 'Nothing waiting for review.'}>
        {l => (
          <div className="flex flex-col gap-3">
            {l.map(v => (
              <Panel key={v.id} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2"><b className="min-w-0 flex-1">{v.supplier}</b><span className="text-[14px] text-gv-fg3">Sent {fmtDate(v.created_at)}</span></div>
                <div className="text-[14px]">{v.document_type} · {v.country}
                  {v.document_path && <> · <button type="button" className="text-gv-accent underline" onClick={async () => { const u = await signedFileUrl(v.document_path!); if (u) window.open(u, '_blank', 'noopener'); }}>Open {v.file_name ?? 'document'}</button></>}
                </div>
                <div className="grid gap-2 md:grid-cols-[170px_minmax(0,1fr)_auto] md:items-end">
                  <Field label="Document expires"><input type="date" className={inputClass} value={expiry[v.id] ?? ''} onChange={e => setExpiry({ ...expiry, [v.id]: e.target.value })} /></Field>
                  <Field label="Note (needed to reject)"><input className={inputClass} value={note[v.id] ?? ''} onChange={e => setNote({ ...note, [v.id]: e.target.value })} /></Field>
                  <div className="flex gap-2">
                    <Btn variant="danger" onClick={() => void act.run(() => reviewVerification(v.id, 'rejected', null, note[v.id] || null), 'Rejected').then(ok => { if (ok) void queue.reload(); })}>Reject</Btn>
                    <Btn variant="primary" onClick={() => void act.run(() => reviewVerification(v.id, 'approved', expiry[v.id] || null, note[v.id] || null), 'Approved').then(ok => { if (ok) void queue.reload(); })}>Approve</Btn>
                  </div>
                </div>
              </Panel>
            ))}
            <ErrorLine error={act.error} />
          </div>
        )}
      </Loaded>
    </>
  );
}
