import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useShell } from '../context';
import { Btn, Chip, Field, Note, Panel } from '../ui';
import { inputClass } from '../lib';
import { fmtDate, useLoad } from './api';
import { changeSignatureStatus, nudgeConnectors, sendChangeWithDocusign } from './connectorsApi';
import { ErrorLine, useAction } from './parts';

/* Signing an approved change note through DocuSign (P1.20). If DocuSign is
 * unavailable the step stays queued and the change status does not move. */

type Signer = { name: string; email: string };

export function DocuSignPanel({ tenant, changeId, onSigned }: { tenant: string; changeId: string; onSigned: (documentId: string) => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => changeSignatureStatus(changeId), [changeId]);
  const [signers, setSigners] = useState<Signer[]>([{ name: '', email: '' }, { name: '', email: '' }]);
  const s = data.data;
  if (!s) return null;
  const live = s.connector === 'active' || s.connector === 'degraded';
  const open = s.envelope && ['queued', 'sent', 'delivered'].includes(s.envelope.status);
  const set = (i: number, k: keyof Signer, v: string) => setSigners(list => list.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const valid = signers.every(x => x.name.trim().length >= 2 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x.email.trim()));

  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 text-[15.5px] font-semibold">Signature with DocuSign</h2>
        {s.label && <Chip tone={s.envelope?.status === 'completed' ? 'good' : s.label.includes('unavailable') || s.envelope?.status === 'declined' ? 'bad' : 'warn'}>{s.label}</Chip>}
      </div>
      {!live && !s.envelope && (
        <p className="mt-1 text-[14px] text-gv-fg2">
          DocuSign is not connected. Sign outside Collabov and record the signature below, or ask an org admin to connect DocuSign in <Link className="text-gv-accent underline" to="/app/settings/connectors">Settings, Connectors</Link>.
        </p>
      )}
      {s.envelope && (
        <div className="mt-2 text-[14px] text-gv-fg2">
          <p>Signers, in order: {s.envelope.signers.map(x => `${x.name} (${x.email})`).join(', ')}.</p>
          {s.envelope.sent_at && <p>Sent {fmtDate(s.envelope.sent_at)}.</p>}
          {s.envelope.status === 'completed' && s.envelope.signed_document_id && (
            <>
              <p>Signed {fmtDate(s.envelope.completed_at)}{s.envelope.signed_by?.length ? ` by ${s.envelope.signed_by.map(x => x.name).join(', ')}` : ''}. The signed PDF is filed with the change.</p>
              <Btn className="mt-2" variant="primary" onClick={() => onSigned(s.envelope!.signed_document_id!)}>Execute with the signed document</Btn>
            </>
          )}
          {s.envelope.detail && <p>{s.envelope.detail}</p>}
          {s.needs_person && <Note tone="warn" className="mt-2">DocuSign has been unavailable for 24 hours. An org admin can retry or carry on manually from Settings, Connectors.</Note>}
          {open && <Btn size="sm" className="mt-2" onClick={() => { nudgeConnectors(tenant); setTimeout(() => void data.reload(), 4000); }}>Check now</Btn>}
        </div>
      )}
      {live && !open && s.envelope?.status !== 'completed' && (
        <form className="mt-3 flex flex-col gap-2"
              onSubmit={e => {
                e.preventDefault();
                void act.run(() => sendChangeWithDocusign(changeId, signers.map(x => ({ name: x.name.trim(), email: x.email.trim() }))), 'Queued for DocuSign')
                  .then(ok => { if (ok) { nudgeConnectors(tenant); void data.reload(); } });
              }}>
          <p className="text-[14px] text-gv-fg2">The approved change note is sent as written. Signers sign in this order.</p>
          {signers.map((x, i) => (
            <div key={i} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <Field label={`Signer ${i + 1} name`}><input className={inputClass} value={x.name} onChange={e => set(i, 'name', e.target.value)} /></Field>
              <Field label={`Signer ${i + 1} email`}><input type="email" className={inputClass} value={x.email} onChange={e => set(i, 'email', e.target.value)} /></Field>
              <Btn type="button" size="sm" variant="ghost" icon={<Trash2 />} aria-label={`Remove signer ${i + 1}`} disabled={signers.length === 1}
                   onClick={() => setSigners(list => list.filter((_, j) => j !== i))} />
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {signers.length < 4 && <Btn type="button" size="sm" icon={<Plus />} onClick={() => setSigners(list => [...list, { name: '', email: '' }])}>Add a signer</Btn>}
            <Btn type="submit" variant="primary" disabled={!valid || act.busy}>Send with DocuSign</Btn>
          </div>
        </form>
      )}
      <ErrorLine error={act.error} />
    </Panel>
  );
}
