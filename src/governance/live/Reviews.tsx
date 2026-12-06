import { useState } from 'react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, Field, KV, Note, PageHeader, Panel, Tabs, Toggle } from '../ui';
import { cx, textareaClass } from '../lib';
import { fmtDate, useLoad } from './api';
import { ErrorLine, Loaded, ReasonForm, useAction } from './parts';
import {
  challengeGrade, listGradeChallenges, listReviewsAbout, moderateReview, moderateReviewResponse, myGrade, publicSupplierProfile,
  resolveGradeChallenge, respondToReview, reviewQueue, setReviewConsent,
} from './lifecycleApi';

const stars = (n: number) => `${'★'.repeat(n)}${'☆'.repeat(5 - n)}`;

/** Collabov staff: reviews and responses awaiting moderation, and grade challenges. */
export function PlatformReviewsPage() {
  const [view, setView] = useState<'queue' | 'challenges'>('queue');
  return (
    <>
      <PageHeader title="Review moderation" sub="Publish or reject each review within 5 business days. Redact personal data or claims that cannot be supported; say why when rejecting." />
      <div className="mb-3"><Tabs id="mod-view" value={view} onChange={setView} items={[['queue', 'Awaiting moderation'], ['challenges', 'Grade challenges']]} /></div>
      {view === 'queue' ? <Queue /> : <Challenges />}
    </>
  );
}

function Queue() {
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => reviewQueue(), []);
  const [ask, setAsk] = useState<{ id: string; kind: 'review' | 'response'; publish: boolean; redact?: string } | null>(null);
  const done = (ok: boolean) => { if (ok) { setAsk(null); void data.reload(); } };
  return (
    <Loaded {...data} empty={d => d.length === 0 && 'Nothing waiting.'}>
      {list => (
        <Panel pad={false}>
          {list.map(r => (
            <div key={`${r.kind}${r.id}`} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <Chip tone={r.kind === 'review' ? 'accent' : 'neutral'}>{r.kind === 'review' ? 'Review' : 'Supplier response'}</Chip> <b>{r.supplier}</b> <span className="text-gv-fg3">· from {r.first_name} at {r.customer} · due {fmtDate(r.due)}</span>
                  <span className="block text-[14px]"><b>{stars(r.rating)} {r.title}</b></span>
                  <span className="block whitespace-pre-wrap text-[14px] text-gv-fg2">{r.body}</span>
                  {r.response && <span className="mt-1 block rounded-xl bg-gv-sunk p-2 text-[14px]"><b>Response:</b> {r.response}</span>}
                </span>
                <Btn size="sm" variant="primary" onClick={() => setAsk({ id: r.id, kind: r.kind, publish: true })}>Publish</Btn>
                {r.kind === 'review' && <Btn size="sm" onClick={() => setAsk({ id: r.id, kind: r.kind, publish: true, redact: r.body })}>Redact and publish</Btn>}
                <Btn size="sm" variant="danger" onClick={() => setAsk({ id: r.id, kind: r.kind, publish: false })}>Reject</Btn>
              </div>
              {ask?.id === r.id && ask.kind === r.kind && (
                <div className="mt-2 flex flex-col gap-2">
                  {ask.redact !== undefined && <Field label="Published text"><textarea className={cx(textareaClass, 'min-h-[96px]')} value={ask.redact} onChange={e => setAsk({ ...ask, redact: e.target.value })} /></Field>}
                  <ReasonForm label={ask.publish ? 'Moderation note' : 'Why it is rejected (the author sees this)'} cta={ask.publish ? 'Publish' : 'Reject'} tone={ask.publish ? 'primary' : 'danger'} onCancel={() => setAsk(null)}
                    onSubmit={n => act.run(() => r.kind === 'review' ? moderateReview(r.id, ask.publish, n, ask.redact ?? null) : moderateReviewResponse(r.id, ask.publish, n), ask.publish ? 'Published' : 'Rejected').then(done)} />
                </div>
              )}
            </div>
          ))}
          <div className="px-3.5"><ErrorLine error={act.error} /></div>
        </Panel>
      )}
    </Loaded>
  );
}

function Challenges() {
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => listGradeChallenges(), []);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Loaded {...data} empty={d => d.length === 0 && 'No grade challenges.'}>
      {list => (
        <Panel pad={false}>
          {list.map(c => (
            <div key={c.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 text-[14px]">{c.reason}<span className="block text-gv-fg3">Raised {fmtDate(c.created_at)} · answer by {fmtDate(c.due_date)}{c.resolution ? ` · ${c.resolution}` : ''}</span></span>
                <Chip tone={c.status === 'open' ? 'warn' : 'good'}>{c.status === 'open' ? 'Open' : 'Resolved'}</Chip>
                {c.status === 'open' && <Btn size="sm" onClick={() => setOpen(c.id)}>Resolve</Btn>}
              </div>
              {open === c.id && <div className="mt-2"><ReasonForm label="Resolution (the supplier sees this)" cta="Resolve" onCancel={() => setOpen(null)}
                onSubmit={r => act.run(() => resolveGradeChallenge(c.id, r), 'Challenge resolved').then(ok => { if (ok) { setOpen(null); void data.reload(); } })} /></div>}
            </div>
          ))}
          <div className="px-3.5"><ErrorLine error={act.error} /></div>
        </Panel>
      )}
    </Loaded>
  );
}

/** Supplier side: consent to show reviews and grade, respond once, challenge the grade. */
export function SupplierReputation() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const isAdmin = ws.hasRole('org_admin');
  const data = useLoad(async () => {
    const [grade, reviews, challenges] = await Promise.all([myGrade(tenant), listReviewsAbout(tenant), listGradeChallenges(tenant)]);
    return { grade, reviews, challenges };
  }, [tenant]);
  const [respond, setRespond] = useState<string | null>(null);
  const [challenge, setChallenge] = useState(false);
  const done = (ok: boolean) => { if (ok) { setRespond(null); setChallenge(false); void data.reload(); } };
  return (
    <>
      <PageHeader title="Reviews and grade" sub="Customers review you after an engagement closes or has run for 90 days. Reviews and your grade are shown in the directory only if you agree." />
      <Loaded {...data}>
        {({ grade, reviews, challenges }) => (
          <div className="flex flex-col gap-3.5">
            <Panel>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex-1">
                  <h2 className="text-[15.5px] font-semibold">Show reviews and grade in the directory</h2>
                  <p className="text-[13.5px] text-gv-fg3">You can change this at any time. Delivery metrics are never shown publicly.</p>
                </div>
                <Toggle label="Show reviews and grade" checked={!!grade.consent} onChange={v => { if (isAdmin) void act.run(() => setReviewConsent(tenant, v), v ? 'Reviews shown' : 'Reviews hidden').then(done); }} />
              </div>
              {!isAdmin && <p className="mt-1 text-[13px] text-gv-fg3">Only a supplier admin can change this.</p>}
            </Panel>
            <Panel>
              <h2 className="mb-2 text-[15.5px] font-semibold">Your grade</h2>
              <KV rows={[
                ['Grade', grade.graded ? <span className="text-[20px] font-semibold">{grade.grade}</span> : 'Not graded yet: needs at least 3 customers'],
                ['Score', grade.score != null ? `${Number(grade.score).toFixed(0)} / 100` : '—'],
                ['Customers contributing', String(grade.contributors)],
                ['Method', `${grade.method_version}: 40% service levels met, 30% deliverables accepted first time, 20% evidence on time, 10% exceptions`],
              ]} />
              {challenges.filter(c => c.status === 'open').length > 0 && <Note icon="clock" className="mt-2">Your challenge is with Collabov; we answer within 10 business days.</Note>}
              {challenges.filter(c => c.status === 'resolved').map(c => <p key={c.id} className="mt-2 text-[14px]"><b>Challenge answered:</b> {c.resolution}</p>)}
              {isAdmin && grade.graded && !challenges.some(c => c.status === 'open') && (
                challenge ? <div className="mt-2"><ReasonForm label="What is wrong with the grade (at least 10 characters)" cta="Send challenge" onCancel={() => setChallenge(false)} onSubmit={r => act.run(() => challengeGrade(tenant, r), 'Challenge sent').then(done)} /></div>
                  : <div className="mt-2 flex justify-end"><Btn size="sm" onClick={() => setChallenge(true)}>Challenge the grade</Btn></div>
              )}
            </Panel>
            <Panel pad={false}>
              <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Published reviews</h2>
              {reviews.length === 0 ? <p className="px-3.5 pb-3 text-[14px] text-gv-fg3">No published reviews yet.</p> : reviews.map(r => (
                <div key={r.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                  <b className="text-[14px]">{stars(r.rating)} {r.title}</b> <span className="text-[13.5px] text-gv-fg3">· {r.author_first_name} · {fmtDate(r.created_at)}</span>
                  <p className="whitespace-pre-wrap text-[14px] text-gv-fg2">{r.body}</p>
                  {r.response && <p className="mt-1 rounded-xl bg-gv-sunk p-2 text-[14px]"><b>Your response</b> ({r.response_status === 'published' ? 'published' : r.response_status === 'pending' ? 'awaiting moderation' : 'not published'}): {r.response}</p>}
                  {!r.response && r.response_status === 'none' && (isAdmin || ws.hasRole('engagement_owner')) && (
                    respond === r.id ? <div className="mt-2"><ReasonForm label="Your response (you can respond once)" cta="Send for moderation" onCancel={() => setRespond(null)} onSubmit={t => act.run(() => respondToReview(r.id, t), 'Response sent for moderation').then(done)} /></div>
                      : <div className="mt-1 flex justify-end"><Btn size="sm" onClick={() => setRespond(r.id)}>Respond</Btn></div>
                  )}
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

/** Directory card: grade and reviews where the supplier agreed to show them. */
export function PublicReputation({ supplierTenant }: { supplierTenant: string }) {
  const [open, setOpen] = useState(false);
  const data = useLoad(() => (open ? publicSupplierProfile(supplierTenant) : Promise.resolve(null)), [supplierTenant, open]);
  if (!open) return <button type="button" className="self-start text-[13.5px] text-gv-accent hover:underline" onClick={() => setOpen(true)}>Grade and reviews</button>;
  const p = data.data;
  if (data.error) return <p className="text-[13.5px] text-gv-fg3">{data.error}</p>;
  if (!p) return <p className="text-[13.5px] text-gv-fg3">Loading…</p>;
  return (
    <div className="rounded-xl bg-gv-sunk p-2.5 text-[14px]">
      <p>{p.grade ? <>Grade <b>{p.grade}</b> {p.grade_label && <span className="text-gv-fg3">({p.grade_label}, {p.method_version})</span>}</> : <span className="text-gv-fg3">No grade shown.</span>}</p>
      {p.reviews_note && <p className="text-[13px] text-gv-fg3">{p.reviews_note}</p>}
      {p.reviews.map((r, i) => (
        <div key={i} className="mt-1.5"><b>{stars(r.rating)} {r.title}</b> <span className="text-gv-fg3">· {r.first_name}</span><span className="block text-gv-fg2">{r.body}</span>
          {r.response && <span className="block text-gv-fg3">Supplier: {r.response}</span>}</div>
      ))}
    </div>
  );
}
