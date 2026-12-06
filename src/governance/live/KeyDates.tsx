import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { startRenewal } from './lifecycleApi';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass } from '../lib';
import {
  DATE_TYPE_LABEL, daysFromToday, decideKeyDate, fmtDate, listKeyDates, money, setKeyDate, updateAgreementTerms, useLoad, useMembers,
  type KeyDate,
} from './api';
import { ErrorLine, Loaded, MemberSelect, ReasonForm, useAction } from './parts';

/** P1.17: every key date with its action-by date, owner and decision. */
export default function KeyDates() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const dates = useLoad(() => listKeyDates(tenant), [tenant]);
  const [view, setView] = useState<'open' | 'decided'>('open');
  const [sel, setSel] = useState<string | null>(null);
  const { name } = useMembers(tenant);

  const yearOut = new Date(); yearOut.setFullYear(yearOut.getFullYear() + 1);
  const rows = (dates.data ?? []).filter(k => (view === 'open' ? !k.decided_at : !!k.decided_at));
  const soon = rows.filter(k => k.key_date && new Date(k.key_date) <= yearOut);
  const later = rows.filter(k => !soon.includes(k));

  return (
    <>
      <PageHeader title="Key dates and renewals" sub="Every renewal, notice deadline and expiry, sorted by the date you must act by." aside={<Chip dot={false}>Act-by = date − notice − buffer</Chip>} />
      <div className="mb-3"><Tabs id="kd-view" value={view} onChange={setView} items={[['open', 'Needs a decision'], ['decided', 'Decided']]} /></div>
      <Loaded data={dates.data} error={dates.error} reload={dates.reload}
              empty={() => rows.length === 0 && (view === 'open'
                ? <>No key dates waiting. They appear here once a key date in a contract is confirmed. <Link className="underline" to="/app/contracts/import">Import a contract</Link></>
                : 'No decisions recorded yet.')}>
        {() => (
          <div className="grid gap-3.5 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className="flex flex-col gap-3.5">
              {[['In the next 12 months', soon], ['Later', later]].map(([title, list]) => (list as KeyDate[]).length > 0 && (
                <Panel key={title as string} pad={false}>
                  <div className="px-3.5 pb-1 pt-3 text-[13px] font-semibold uppercase tracking-[0.04em] text-gv-fg3">{title as string}</div>
                  {(list as KeyDate[]).map(k => {
                    const left = k.action_by ? daysFromToday(k.action_by) : null;
                    const tone = left == null ? 'neutral' : left < 0 ? 'bad' : left <= 14 ? 'bad' : left <= 45 ? 'warn' : 'neutral';
                    return (
                      <button key={k.id} type="button" onClick={() => setSel(k.id)} aria-current={sel === k.id}
                              className={cx('grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 text-left transition-colors last:border-b-0', sel === k.id ? 'bg-gv-accent-soft' : 'hover:bg-gv-sunk')}>
                        <span className="min-w-0">
                          <b className="block truncate">{k.supplier_name || k.agreement_title || 'Agreement'} · {DATE_TYPE_LABEL[k.date_type ?? 'other'] ?? k.label}</b>
                          <span className="block truncate text-[13.5px] text-gv-fg3">
                            {fmtDate(k.key_date)} · owner {k.owner_user ? name(k.owner_user) : <span className="text-gv-bad">none</span>}{k.auto_renew ? ' · auto-renews' : ''}{k.contract_value != null ? ` · ${money(k.contract_value)}` : ''}
                          </span>
                        </span>
                        <span className="text-right">
                          {k.decided_at ? <Chip tone="good">Decided</Chip> : <Chip tone={tone}>{left == null ? 'No date' : left < 0 ? `Act-by passed ${-left} d ago` : `Act by ${fmtDate(k.action_by)}`}</Chip>}
                        </span>
                      </button>
                    );
                  })}
                </Panel>
              ))}
            </div>
            {sel && dates.data?.find(k => k.id === sel)
              ? <KeyDateDetail key={sel} k={dates.data.find(k => k.id === sel)!} onChanged={() => void dates.reload()} />
              : <Note>Select a date to set its owner, record the decision or update the agreement's renewal terms.</Note>}
          </div>
        )}
      </Loaded>
    </>
  );
}

function KeyDateDetail({ k, onChanged }: { k: KeyDate; onChanged: () => void }) {
  const ws = useWorkspace()!;
  const navigate = useNavigate();
  const { toast } = useShell();
  const { members, name } = useMembers(ws.workspace.id);
  const act = useAction(toast);
  const canEdit = ws.hasRole('org_admin', 'contract_manager', 'legal', 'procurement', 'engagement_owner', 'vendor_lead') || k.owner_user === ws.userId;
  const [owner, setOwner] = useState(k.owner_user ?? '');
  const [buffer, setBuffer] = useState(k.buffer_days);
  const [deciding, setDeciding] = useState(false);
  const [terms, setTerms] = useState({ value: k.contract_value == null ? '' : String(k.contract_value), auto: !!k.auto_renew, method: k.notice_method ?? '' });
  const notice = k.notice_months ? `${k.notice_months} month${k.notice_months === 1 ? '' : 's'}` : k.notice_days != null ? `${k.notice_days} days` : 'None';

  return (
    <Panel className="flex h-fit flex-col gap-3">
      <h2 className="gv-display text-[20px] font-[650]">{k.label}</h2>
      <KV rows={[
        ['Agreement', k.agreement_title ?? '—'],
        ['Supplier', k.supplier_name ?? '—'],
        ['Date', `${fmtDate(k.key_date)} · ${DATE_TYPE_LABEL[k.date_type ?? 'other'] ?? 'Other'}`],
        ['Notice', notice],
        ['Buffer', `${k.buffer_days} days`],
        ['Act by', <b key="a">{fmtDate(k.action_by)}</b>],
        ['Source', k.page ? <Link key="s" className="text-gv-accent hover:underline" to={`/app/contracts/review/${k.document_id}`}>Page {k.page}</Link> : <Link key="s" className="text-gv-accent hover:underline" to={`/app/contracts/review/${k.document_id}`}>Open document</Link>],
      ]} />
      {k.anchor && <blockquote className="rounded-lg border-l-2 border-gv-accent bg-gv-sunk px-3 py-2 text-[14px] text-gv-fg2">“{k.anchor}”</blockquote>}

      {k.decided_at ? (
        <Note tone="good" icon="info">Decided by {name(k.decided_by)} on {fmtDate(k.decided_at)}: {k.decision_note}</Note>
      ) : canEdit && (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)_110px] items-end gap-2">
            <Field label="Owner"><MemberSelect members={members} value={owner} onChange={setOwner} allowNone="Choose an owner…" /></Field>
            <Field label="Buffer (days)"><input type="number" min={0} max={365} className={inputClass} value={buffer} onChange={e => setBuffer(Number(e.target.value))} /></Field>
          </div>
          {(owner !== (k.owner_user ?? '') || buffer !== k.buffer_days) && (
            <div className="flex justify-end"><Btn size="sm" variant="primary" disabled={!owner || act.busy} onClick={() => void act.run(() => setKeyDate(k.id, owner || null, buffer), 'Key date updated').then(ok => { if (ok) void onChanged(); })}>Save</Btn></div>
          )}
          {deciding
            ? <ReasonForm label="What did you decide?" cta="Record decision" placeholder="e.g. Renew for 12 months at the current rate card" onCancel={() => setDeciding(false)}
                          onSubmit={async note => { await decideKeyDate(k.id, note); toast('Decision recorded'); setDeciding(false); onChanged(); }} />
            : <div className="flex flex-wrap gap-2">
                <Btn variant="primary" onClick={() => setDeciding(true)}>Record decision</Btn>
                {k.agreement_id && ['renewal', 'expiry', 'notice_deadline'].includes(k.date_type ?? '') && ws.hasRole('org_admin', 'vendor_lead', 'contract_manager', 'procurement') &&
                  <Btn onClick={() => void act.run(async () => { const rid = await startRenewal(k.id); navigate(`/app/renewals/${rid}`); })}>Open renewal brief</Btn>}
              </div>}
        </>
      )}

      {k.agreement_id && ws.hasRole('org_admin', 'contract_manager', 'legal', 'procurement', 'engagement_owner', 'vendor_lead') && (
        <div className="mt-1 border-t-[0.5px] border-gv-line pt-3">
          <div className="mb-2 text-[13px] font-semibold uppercase tracking-[0.04em] text-gv-fg3">Renewal terms for this agreement</div>
          <div className="flex flex-col gap-2">
            <Field label="Contract value (£)"><input type="number" min={0} className={inputClass} value={terms.value} onChange={e => setTerms({ ...terms, value: e.target.value })} /></Field>
            <Field label="Notice method"><input className={inputClass} value={terms.method} onChange={e => setTerms({ ...terms, method: e.target.value })} placeholder="e.g. Recorded letter to the registered office" /></Field>
            <Checkbox showLabel label="Renews automatically unless notice is given" checked={terms.auto} onChange={v => setTerms({ ...terms, auto: v })} />
            <div className="flex justify-end">
              <Btn size="sm" disabled={act.busy} onClick={() => void act.run(() => updateAgreementTerms(k.agreement_id!, {
                contract_value: terms.value === '' ? null : Number(terms.value), auto_renew: terms.auto, notice_method: terms.method.trim() || null,
              }), 'Renewal terms saved').then(ok => { if (ok) void onChanged(); })}>Save terms</Btn>
            </div>
          </div>
        </div>
      )}
      <ErrorLine error={act.error} />
    </Panel>
  );
}
