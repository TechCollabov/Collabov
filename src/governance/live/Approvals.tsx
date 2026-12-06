import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Check } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx } from '../lib';
import {
  ACTION_LABEL, ROLE_LABEL, ago, decide, fmtDate, fmtDateTime, getApproval, listApprovals, markViewed, money, roleLabel,
  useLoad, useMembers, withdrawApproval, type Approval, type ApprovalStatus,
} from './api';
import { ErrorLine, Loaded, ReasonForm, useAction } from './parts';

const STATUS: Record<ApprovalStatus, [string, 'warn' | 'good' | 'bad' | 'neutral' | 'accent']> = {
  pending: ['Waiting', 'warn'], approved: ['Approved', 'good'], rejected: ['Rejected', 'bad'],
  changes_requested: ['Changes requested', 'accent'], invalidated: ['Invalidated', 'neutral'], withdrawn: ['Withdrawn', 'neutral'],
};

/** P1.24 (M28-R05): one inbox of approvals, with the exact version you approve. */
export default function Approvals() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { id } = useParams();
  const navigate = useNavigate();
  const [scope, setScope] = useState<'mine' | 'open' | 'all'>('mine');
  const list = useLoad(() => listApprovals(tenant, scope === 'all' ? 'all' : 'open'), [tenant, scope]);
  const { name } = useMembers(tenant);
  const canDecide = (a: Approval) => a.status === 'pending' && a.requested_by !== ws.userId && (ws.workspace.roles.includes(a.approver_role) || ws.hasRole('org_admin'));
  const shown = (list.data ?? []).filter(a => scope !== 'mine' || canDecide(a));

  useEffect(() => {
    if (!id && shown.length && window.matchMedia('(min-width: 900px)').matches) navigate(`/app/approvals/${shown[0].id}`, { replace: true });
  }, [id, shown, navigate]);

  return (
    <>
      <PageHeader title="Approvals" sub="Everything waiting for a decision. You approve one exact version; any change sends it back for approval." />
      <div className="mb-3"><Tabs id="approval-scope" value={scope} onChange={setScope} items={[['mine', 'Waiting for me'], ['open', 'All open'], ['all', 'History']]} /></div>
      <div className="grid gap-3.5 lg:grid-cols-[360px_minmax(0,1fr)]">
        <Loaded data={list.data} error={list.error} reload={list.reload}>
          {() => shown.length === 0
            ? <Note>{scope === 'mine' ? 'Nothing is waiting for you.' : 'No approval requests yet.'}</Note>
            : (
              <Panel pad={false} className="h-fit p-1.5">
                {shown.map(a => (
                  <Link key={a.id} to={`/app/approvals/${a.id}`} aria-current={a.id === id}
                        className={cx('block rounded-xl px-3 py-3 transition-colors', a.id === id ? 'bg-gv-accent-soft' : 'hover:bg-gv-sunk')}>
                    <span className="flex items-center justify-between gap-2"><b className="truncate">{a.title}</b><Chip tone={STATUS[a.status][1]}>{STATUS[a.status][0]}</Chip></span>
                    <span className="text-[13.5px] text-gv-fg3">{ACTION_LABEL[a.action_type] ?? a.action_type} · {name(a.requested_by)} · {ago(a.created_at)}{a.amount != null ? ` · ${money(a.amount)}` : ''}</span>
                  </Link>
                ))}
              </Panel>
            )}
        </Loaded>
        {id ? <ApprovalDetail key={id} id={id} onChanged={() => void list.reload()} /> : <div className="hidden lg:block" />}
      </div>
    </>
  );
}


function ApprovalDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const { name } = useMembers(ws.workspace.id);
  const d = useLoad(() => getApproval(id), [id]);
  const [mode, setMode] = useState<'none' | 'reject' | 'changes'>('none');
  const act = useAction(toast);
  useEffect(() => { void markViewed(id); }, [id]);

  return (
    <Loaded {...d}>
      {({ approval: a, steps, lastSeen }) => {
        const mine = a.requested_by === ws.userId;
        const canDecide = a.status === 'pending' && !mine && (ws.workspace.roles.includes(a.approver_role) || ws.hasRole('org_admin'));
        const changed = lastSeen && lastSeen.payload_hash !== a.payload_hash;
        const total = a.levels?.length ?? 1;
        const done = async (p: Promise<unknown>, msg: string) => { if (await act.run(() => p, msg)) { setMode('none'); void d.reload(); onChanged(); } };
        return (
          <Panel className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="gv-display text-[22px] font-[650]">{a.title}</h2>
              <Chip tone={STATUS[a.status][1]}>{a.status === 'pending' ? `Level ${a.level} of ${total}` : STATUS[a.status][0]}</Chip>
            </div>
            {changed && <Note tone="warn" icon="warn">This request changed since you last looked at it ({fmtDateTime(lastSeen.viewed_at)}).</Note>}
            {a.routed_to_admin && <Note tone="warn" icon="warn">No one else holds the role for this level, so it was routed to an org admin. This is recorded in the audit trail.</Note>}
            {a.escalated && <Note tone="warn" icon="warn">This request was overdue and has been escalated to an org admin.</Note>}
            <KV rows={[
              ['Type', ACTION_LABEL[a.action_type] ?? a.action_type],
              ['Amount', money(a.amount)],
              ['Authority band', a.band_code ? `Band ${a.band_code} · ${(a.levels ?? []).map(roleLabel).join(' → ')}` : '—'],
              ['Waiting for', a.status === 'pending' ? ROLE_LABEL[a.approver_role] : '—'],
              ['Requested by', `${name(a.requested_by)} · ${fmtDate(a.created_at)}`],
              ['Due', a.due_at ? fmtDateTime(a.due_at) : '—'],
            ]} />
            {recordLink(a.entity, a.entity_id) && <Link className="self-start text-[14px] text-gv-accent hover:underline" to={recordLink(a.entity, a.entity_id)!}>Open the record →</Link>}
            <div className="rounded-xl bg-gv-sunk px-4 py-3.5">
              <div className="mb-2 text-[13px] font-semibold uppercase tracking-[0.04em] text-gv-fg3">Exact request</div>
              <KV rows={Object.entries(a.payload ?? {}).filter(([k, v]) => !(k === 'lines' && Array.isArray(v))).map(([k, v]) => [k.replace(/_/g, ' '), k === 'total' && typeof v === 'number' ? money(v) : typeof v === 'object' ? JSON.stringify(v) : String(v)])} />
              {Array.isArray((a.payload as { lines?: unknown }).lines) && <PayloadLines lines={(a.payload as { lines: PayloadLine[] }).lines} />}
            </div>
            {steps.length > 0 && (
              <div>
                <div className="mb-1 text-[13px] font-semibold uppercase tracking-[0.04em] text-gv-fg3">Decisions so far</div>
                {steps.map(s => <div key={s.id} className="text-[14px]">Level {s.level} · {ROLE_LABEL[s.role]} · {name(s.decided_by)} · {STATUS[s.decision][0]} · {fmtDateTime(s.decided_at)}{s.note ? ` · “${s.note}”` : ''}</div>)}
              </div>
            )}
            {a.decision_note && a.status !== 'pending' && <Note>{a.decision_note}</Note>}
            {a.status === 'pending' && (
              <Note tone="accent" icon="shield">You are approving this version · <span className="gv-mono">{a.payload_hash.slice(0, 12)}</span>. If anything changes, the approval is cancelled and the request comes back.</Note>
            )}
            {canDecide && mode === 'none' && (
              <div className="flex flex-wrap justify-end gap-2">
                <Btn onClick={() => setMode('changes')}>Request changes</Btn>
                <Btn variant="danger" onClick={() => setMode('reject')}>Reject</Btn>
                <Btn variant="primary" icon={<Check />} disabled={act.busy} onClick={() => void done(decide(a.id, 'approved', a.payload_hash), a.level < total ? 'Approved · sent to the next level' : 'Approved · requester notified')}>Approve</Btn>
              </div>
            )}
            {mode !== 'none' && (
              <ReasonForm
                label={mode === 'reject' ? 'Why are you rejecting it?' : 'What needs to change?'}
                cta={mode === 'reject' ? 'Reject' : 'Request changes'}
                tone={mode === 'reject' ? 'danger' : 'primary'}
                onCancel={() => setMode('none')}
                onSubmit={note => done(decide(a.id, mode === 'reject' ? 'rejected' : 'changes_requested', a.payload_hash, note), mode === 'reject' ? 'Rejected · requester notified' : 'Changes requested')}
              />
            )}
            {mine && a.status === 'pending' && (
              <div className="flex justify-end"><Btn variant="ghost-danger" onClick={() => void done(withdrawApproval(a.id), 'Request withdrawn')}>Withdraw my request</Btn></div>
            )}
            {!canDecide && !mine && a.status === 'pending' && <p className="text-[14px] text-gv-fg3">Waiting for a {ROLE_LABEL[a.approver_role].toLowerCase()} to decide.</p>}
            {mine && a.status === 'pending' && <p className="text-[14px] text-gv-fg3">You raised this request, so someone else decides it.</p>}
            <ErrorLine error={act.error} />
          </Panel>
        );
      }}
    </Loaded>
  );
}

interface PayloadLine { ref: string; type: string; title: string; basis: string; amount: number | null; rate: number | null; unit: string | null; quantity: number | null; acceptance: string | null }
function PayloadLines({ lines }: { lines: PayloadLine[] }) {
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-[13.5px]">
        <thead><tr className="text-left text-gv-fg3"><th className="py-1 pr-2 font-semibold">Ref</th><th className="py-1 pr-2 font-semibold">Line</th><th className="py-1 pr-2 font-semibold">Acceptance</th><th className="py-1 font-semibold">Value</th></tr></thead>
        <tbody>
          {lines.map(l => (
            <tr key={l.ref} className="border-t-[0.5px] border-gv-line align-top">
              <td className="py-1.5 pr-2">{l.ref}</td>
              <td className="py-1.5 pr-2">{l.title}<span className="block text-gv-fg3">{l.type}{l.basis !== 'fixed' ? ` · ${money(l.rate)} × ${l.quantity} ${l.unit ?? ''}` : ''}</span></td>
              <td className="py-1.5 pr-2 text-gv-fg2">{l.acceptance ?? '—'}</td>
              <td className="py-1.5 tabular-nums">{money(l.basis === 'fixed' ? l.amount : (l.rate ?? 0) * (l.quantity ?? 0))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Where the record behind an approval lives. */
function recordLink(entity: string | null, id: string | null): string | null {
  if (!entity || !id) return null;
  const paths: Record<string, string> = {
    change_request: '/app/changes/', change_signature: '/app/changes/', credit_claim: '/app/credits', demand: '/app/demands/', dispute_step: '/app/disputes/',
    exception_notice: '/app/exceptions/', exception_waiver: '/app/exceptions/', incident_decision: '/app/incidents/', incident_reversal: '/app/incidents/',
    renewal: '/app/renewals/', rfx_publish: '/app/sourcing/', single_response: '/app/sourcing/', shortlist: '/app/sourcing/', award: '/app/sourcing/',
    risk_acceptance: '/app/risks',
  };
  const base = paths[entity];
  if (!base) return null;
  return base.endsWith('/') ? base + id : base;
}
