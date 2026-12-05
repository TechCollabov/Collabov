import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CreditCard, LifeBuoy, ShieldCheck } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, Field, KV, Note, PageHeader, Panel } from '../ui';
import { cx, inputClass } from '../lib';
import { fmtDate, money, useLoad, useMembers } from './api';
import {
  cancelSubscription, completeDataRequest, createDataRequest, dataRequestExport, grantSupport, listDataRequests, listLegalHolds, listPlans,
  listSupportLog, listSupportSessions, mySupportSessions, openBillingPortal, placeHold, refuseDataRequest, releaseHold, resumeSubscription,
  revokeSupport, startCheckout, supportOverview, usageState, type Usage,
} from './opsApi';
import { ErrorLine, Loaded, MemberSelect, ReasonForm, useAction } from './parts';

/* P1.25 billing and P1.26 privacy, support access and data requests. */

const STATUS: Record<Usage['status'], [string, 'good' | 'warn' | 'bad' | 'neutral']> = {
  trialing: ['Trial', 'neutral'], active: ['Active', 'good'], past_due: ['Payment failed', 'warn'], read_only: ['Read-only', 'bad'], cancelled: ['Cancelled', 'bad'],
};

/** Shown at the top of the workspace when billing needs attention. */
export function BillingBanner({ usage }: { usage: Usage | null }) {
  if (!usage || !usage.billing_applies) return null;
  const msg = usage.status === 'past_due'
    ? `A card payment failed. Update your card by ${fmtDate(usage.grace_until)} to keep full access.`
    : usage.read_only
      ? `This workspace is read-only${usage.read_only_reason === 'trial_ended' ? ' because the trial ended' : usage.read_only_reason === 'payment_failed' ? ' because payment failed' : ''}. You can view and export everything${usage.export_until ? ` until ${fmtDate(usage.export_until)}` : ''}.`
      : usage.cancel_at_period_end
        ? `Your subscription ends on ${fmtDate(usage.period_end)}. You can export your data until ${fmtDate(usage.export_until)}.`
        : null;
  if (!msg) return null;
  return (
    <div role="status" className={cx('mb-3 flex flex-wrap items-center gap-2 rounded-xl px-3.5 py-2.5 text-[14px]', usage.read_only ? 'bg-gv-bad-soft text-gv-bad' : 'bg-gv-warn-soft text-gv-warn')}>
      <span className="flex-1">{msg}</span>
      <Link to="/app/settings/billing" className="font-medium underline">Billing</Link>
    </div>
  );
}

function Meter({ label, used, limit, ratio }: { label: string; used: number; limit: number | null; ratio: number | null }) {
  const r = ratio ?? 0;
  return (
    <div>
      <div className="flex justify-between text-[14px]"><span>{label}</span><span className="text-gv-fg3">{used.toLocaleString('en-GB')} of {limit === null ? 'unlimited' : limit.toLocaleString('en-GB')}</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-gv-sunk" role="meter" aria-label={label} aria-valuenow={Math.round(r * 100)} aria-valuemin={0} aria-valuemax={100}>
        <span className={cx('block h-full rounded-full', r >= 1 ? 'bg-gv-bad' : r >= 0.8 ? 'bg-gv-warn' : 'bg-gv-accent')} style={{ width: `${Math.min(100, r * 100)}%` }} />
      </div>
    </div>
  );
}

export function Billing() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => ({ usage: await usageState(tenant), plans: await listPlans() }), [tenant]);
  const [cancelling, setCancelling] = useState(false);
  const [psp, setPsp] = useState('');
  const isAdmin = ws.hasRole('org_admin');
  const checkout = async (plan: string) => {
    setPsp('');
    const url = await startCheckout(tenant, plan);
    if (url) window.location.assign(url);
    else setPsp('Card payments are not set up yet. Contact Collabov to choose a plan.');
  };
  return (
    <>
      <PageHeader eyebrow="Settings" title="Plan and billing" sub="Collabov bills only its own fees. Money between you and your suppliers never passes through Collabov." />
      <Loaded {...data}>
        {({ usage, plans }) => !usage.billing_applies ? (
          <Panel><Note tone="good" icon="shield">Supplier workspaces are free. You are never asked to pay to join a customer's engagement.</Note></Panel>
        ) : (
          <div className="flex flex-col gap-3.5">
            <BillingBanner usage={usage} />
            <Panel>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <h2 className="flex-1 text-[17px] font-semibold">{usage.plan_name}</h2>
                <Chip tone={STATUS[usage.status][1]}>{STATUS[usage.status][0]}</Chip>
              </div>
              <KV rows={[
                ...(usage.status === 'trialing' ? [['Trial ends', fmtDate(usage.trial_ends_on)] as [string, string]] : []),
                ...(usage.period_end && usage.status !== 'trialing' ? [[usage.cancel_at_period_end ? 'Access until' : 'Renews on', fmtDate(usage.period_end)] as [string, string]] : []),
                ...(usage.export_until ? [['Export available until', fmtDate(usage.export_until)] as [string, string]] : []),
              ]} />
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <Meter label="Suppliers under management" used={usage.suppliers.used} limit={usage.suppliers.limit} ratio={usage.suppliers.ratio} />
                <Meter label="AI use this month (tokens)" used={usage.ai.used} limit={usage.ai.budget} ratio={usage.ai.ratio} />
              </div>
              <p className="mt-2 text-[13px] text-gv-fg3">You are warned at 80% and 100%. Work in progress is never interrupted by a usage limit.</p>
              {isAdmin && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {usage.card_on_file && <Btn icon={<CreditCard />} onClick={() => void openBillingPortal(tenant).then(u => u ? window.location.assign(u) : setPsp('The billing portal is not available yet.'))}>Update card and invoices</Btn>}
                  {usage.cancel_at_period_end && usage.status !== 'cancelled' && <Btn onClick={() => void act.run(() => resumeSubscription(tenant), 'Subscription continues').then(() => data.reload())}>Keep my subscription</Btn>}
                  {!usage.cancel_at_period_end && usage.status !== 'cancelled' && <Btn variant="danger" onClick={() => setCancelling(true)}>Cancel subscription</Btn>}
                </div>
              )}
              {cancelling && (
                <Note tone="warn" className="mt-3">
                  Access continues until the end of the current period, and you can export all your data for 30 days after that.
                  <span className="mt-2 flex gap-2">
                    <Btn size="sm" variant="danger" onClick={() => void act.run(() => cancelSubscription(tenant), 'Cancellation scheduled').then(() => { setCancelling(false); data.reload(); })}>Cancel at period end</Btn>
                    <Btn size="sm" onClick={() => setCancelling(false)}>Keep it</Btn>
                  </span>
                </Note>
              )}
              <ErrorLine error={act.error || psp} />
            </Panel>
            {isAdmin && (
              <div className="grid gap-3 md:grid-cols-3">
                {plans.filter(p => p.selectable).map(p => (
                  <Panel key={p.code} className={cx(p.code === usage.plan && 'ring-1 ring-gv-accent')}>
                    <h3 className="text-[15.5px] font-semibold">{p.name}</h3>
                    <p className="text-[22px] font-semibold">{p.monthly_price === null ? 'Talk to us' : money(p.monthly_price, p.currency)}<span className="text-[13px] font-normal text-gv-fg3"> / month</span></p>
                    <ul className="my-2 text-[14px] text-gv-fg2">
                      <li>{p.suppliers_limit === null ? 'Unlimited suppliers' : `Up to ${p.suppliers_limit} suppliers`}</li>
                      <li>{(p.ai_tokens / 1e6).toLocaleString('en-GB')}M AI tokens a month</li>
                      <li>Supplier workspaces free</li>
                    </ul>
                    <Btn variant={p.code === usage.plan ? 'default' : 'primary'} disabled={p.code === usage.plan && usage.status === 'active'} onClick={() => void checkout(p.code)}>
                      {p.code === usage.plan && usage.status === 'active' ? 'Current plan' : 'Choose'}
                    </Btn>
                  </Panel>
                ))}
              </div>
            )}
          </div>
        )}
      </Loaded>
    </>
  );
}

export function Privacy() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const { members, name } = useMembers(tenant);
  const isAdmin = ws.hasRole('org_admin');
  const data = useLoad(async () => {
    const [sessions, log, holds, requests] = await Promise.all([
      isAdmin ? listSupportSessions(tenant) : Promise.resolve([]), isAdmin ? listSupportLog(tenant) : Promise.resolve([]),
      listLegalHolds(tenant), listDataRequests(tenant)]);
    return { sessions, log, holds, requests };
  }, [tenant, isAdmin]);
  const [grant, setGrant] = useState({ email: '', days: 3, reason: '' });
  const [hold, setHold] = useState({ user: '', reason: '' });
  const [dr, setDr] = useState({ kind: 'access', email: '' });
  const [refusing, setRefusing] = useState<string | null>(null);
  const [exported, setExported] = useState<Record<string, unknown> | null>(null);
  const submit = (e: FormEvent, fn: () => Promise<unknown>, ok: string, reset: () => void) => {
    e.preventDefault();
    void act.run(fn, ok).then(r => { if (r) { reset(); data.reload(); } });
  };
  return (
    <>
      <PageHeader eyebrow="Settings" title="Privacy and support access" sub="Collabov staff can see your records only through a session an org admin grants. Data requests are completed within 30 days." />
      <Loaded {...data}>
        {({ sessions, log, holds, requests }) => (
          <div className="flex flex-col gap-3.5">
            {isAdmin && (
              <Panel>
                <h2 className="mb-1 flex items-center gap-2 text-[15.5px] font-semibold"><LifeBuoy className="h-4 w-4" aria-hidden /> Support access</h2>
                <p className="mb-2 text-[14px] text-gv-fg2">Read-only, for up to 14 days, and every look is recorded. Only an org admin can grant it, even during an incident.</p>
                <form className="grid gap-2 md:grid-cols-[1.4fr_0.6fr_2fr_auto] md:items-end" onSubmit={e => submit(e, () => grantSupport(tenant, grant.email, grant.days, grant.reason), 'Support access granted', () => setGrant({ email: '', days: 3, reason: '' }))}>
                  <Field label="Collabov support email"><input type="email" required className={inputClass} value={grant.email} onChange={e => setGrant({ ...grant, email: e.target.value })} /></Field>
                  <Field label="Days"><input type="number" min={1} max={14} required className={inputClass} value={grant.days} onChange={e => setGrant({ ...grant, days: Number(e.target.value) })} /></Field>
                  <Field label="Why"><input required minLength={3} className={inputClass} value={grant.reason} onChange={e => setGrant({ ...grant, reason: e.target.value })} /></Field>
                  <Btn type="submit" variant="primary">Grant</Btn>
                </form>
                {sessions.map(s => {
                  const live = !s.revoked_at && new Date(s.ends_at) > new Date();
                  return (
                    <div key={s.id} className="mt-2 flex flex-wrap items-center gap-2 border-t-[0.5px] border-gv-line pt-2 text-[14px]">
                      <span className="min-w-0 flex-1">{s.reason} <span className="text-gv-fg3">· until {fmtDate(s.ends_at)} · {log.filter(l => l.session_id === s.id).length} look(s) recorded</span></span>
                      <Chip tone={live ? 'warn' : 'neutral'}>{live ? 'Active' : s.revoked_at ? 'Revoked' : 'Ended'}</Chip>
                      {live && <Btn size="sm" variant="danger" onClick={() => void act.run(() => revokeSupport(s.id), 'Access revoked').then(() => data.reload())}>Revoke</Btn>}
                    </div>
                  );
                })}
              </Panel>
            )}

            <Panel>
              <h2 className="mb-1 flex items-center gap-2 text-[15.5px] font-semibold"><ShieldCheck className="h-4 w-4" aria-hidden /> Data requests</h2>
              <p className="mb-2 text-[14px] text-gv-fg2">Subject access, export and erasure requests about people in your organisation. Your organisation handles its own part; Collabov handles only platform account data.</p>
              <form className="grid gap-2 md:grid-cols-[0.8fr_2fr_auto] md:items-end" onSubmit={e => submit(e, () => createDataRequest(tenant, dr.kind, dr.email), 'Request recorded', () => setDr({ kind: 'access', email: '' }))}>
                <Field label="Type"><select className={inputClass} value={dr.kind} onChange={e => setDr({ ...dr, kind: e.target.value })}><option value="access">Access</option><option value="export">Export</option><option value="erasure">Erasure</option></select></Field>
                <Field label="Person's email"><input type="email" required className={inputClass} value={dr.email} onChange={e => setDr({ ...dr, email: e.target.value })} /></Field>
                <Btn type="submit" variant="primary">Record request</Btn>
              </form>
              {requests.map(r => (
                <div key={r.id} className="mt-2 border-t-[0.5px] border-gv-line pt-2 text-[14px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1">{r.ref} · {r.kind} · {r.subject_email} <span className="text-gv-fg3">· due {fmtDate(r.due_on)}</span></span>
                    <Chip tone={r.status === 'open' ? (new Date(r.due_on) < new Date() ? 'bad' : 'warn') : r.status === 'refused' ? 'bad' : 'good'}>{r.status === 'open' ? 'Open' : r.status === 'refused' ? 'Refused' : 'Completed'}</Chip>
                    {r.status === 'open' && (
                      <>
                        {r.kind !== 'erasure' && r.subject_user && <Btn size="sm" onClick={() => void act.run(async () => setExported(await dataRequestExport(r.id)))}>See what we hold</Btn>}
                        <Btn size="sm" variant={r.kind === 'erasure' ? 'danger' : 'primary'} onClick={() => void act.run(async () => {
                          const res = await completeDataRequest(r.id);
                          toast(res === 'refused' ? 'Refused: the person is under legal hold' : 'Completed');
                        }).then(() => data.reload())}>{r.kind === 'erasure' ? 'Erase' : 'Mark provided'}</Btn>
                        <Btn size="sm" onClick={() => setRefusing(r.id)}>Refuse</Btn>
                      </>
                    )}
                  </div>
                  {r.refused_reason && <p className="text-[13.5px] text-gv-bad">{r.refused_reason}</p>}
                  {refusing === r.id && <ReasonForm label="Why refuse?" cta="Refuse request" tone="danger" onCancel={() => setRefusing(null)}
                                                    onSubmit={async reason => { await act.run(() => refuseDataRequest(r.id, reason), 'Refused'); setRefusing(null); data.reload(); }} />}
                </div>
              ))}
              {exported && (
                <div className="mt-3">
                  <Note>What this organisation holds about the person. Download it to send to them.</Note>
                  <pre className="mt-2 max-h-[320px] overflow-auto rounded-lg bg-gv-sunk p-3 text-[12.5px]">{JSON.stringify(exported, null, 2)}</pre>
                  <a className="text-[14px] text-gv-accent underline" download="data-request.json" href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(exported, null, 2))}`}>Download</a>
                </div>
              )}
            </Panel>

            <Panel>
              <h2 className="mb-1 text-[15.5px] font-semibold">Legal holds</h2>
              <p className="mb-2 text-[14px] text-gv-fg2">A person under legal hold cannot be erased until the hold is released.</p>
              <form className="grid gap-2 md:grid-cols-[1.4fr_2fr_auto] md:items-end" onSubmit={e => submit(e, () => placeHold(tenant, hold.user, hold.reason), 'Hold placed', () => setHold({ user: '', reason: '' }))}>
                <Field label="Person"><MemberSelect members={members} value={hold.user} onChange={v => setHold({ ...hold, user: v })} allowNone="Choose" label="Person" /></Field>
                <Field label="Reason"><input required minLength={3} className={inputClass} value={hold.reason} onChange={e => setHold({ ...hold, reason: e.target.value })} /></Field>
                <Btn type="submit" disabled={!hold.user}>Place hold</Btn>
              </form>
              {holds.map(h => (
                <div key={h.id} className="mt-2 flex flex-wrap items-center gap-2 border-t-[0.5px] border-gv-line pt-2 text-[14px]">
                  <span className="min-w-0 flex-1">{name(h.subject_user)} · {h.reason} <span className="text-gv-fg3">· since {fmtDate(h.placed_at)}</span></span>
                  {h.released_at ? <Chip tone="neutral">Released</Chip> : <Btn size="sm" onClick={() => void act.run(() => releaseHold(h.id), 'Hold released').then(() => data.reload())}>Release</Btn>}
                </div>
              ))}
            </Panel>
            <ErrorLine error={act.error} />
          </div>
        )}
      </Loaded>
    </>
  );
}

/** For Collabov support staff: the sessions customers granted them. */
export function SupportDesk() {
  const sessions = useLoad(() => mySupportSessions(), []);
  const [open, setOpen] = useState<{ tenant: string; data: Record<string, unknown> } | null>(null);
  const [error, setError] = useState('');
  return (
    <>
      <PageHeader eyebrow="Collabov staff" title="Support sessions" sub="You can read an organisation's records only while its org admin has granted a session. Every look is recorded." />
      <Loaded {...sessions} empty={l => l.length === 0 && 'No customer has granted you access.'}>
        {list => (
          <Panel pad={false}>
            {list.map(s => (
              <div key={s.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                <span className="min-w-0 flex-1">{s.tenant} <span className="block text-[13px] text-gv-fg3">{s.reason} · until {fmtDate(s.ends_at)}</span></span>
                <Chip tone={s.active ? 'good' : 'neutral'}>{s.active ? 'Active' : 'Ended'}</Chip>
                {s.active && <Btn size="sm" onClick={() => { setError(''); supportOverview(s.tenant_id).then(d => setOpen({ tenant: s.tenant, data: d })).catch(e => setError(e.message)); }}>Open read-only</Btn>}
              </div>
            ))}
          </Panel>
        )}
      </Loaded>
      <ErrorLine error={error} />
      {open && (
        <Panel className="mt-3">
          <h2 className="mb-2 text-[15.5px] font-semibold">{open.tenant} (read-only)</h2>
          <pre className="max-h-[480px] overflow-auto rounded-lg bg-gv-sunk p-3 text-[12.5px]">{JSON.stringify(open.data, null, 2)}</pre>
        </Panel>
      )}
    </>
  );
}
