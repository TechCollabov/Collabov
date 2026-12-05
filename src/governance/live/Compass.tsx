import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Compass as CompassIcon } from 'lucide-react';
import '../theme.css';
import { useWorkspace } from '../workspace';
import { Btn, Chip, Field, Note, PageHeader, Panel } from '../ui';
import { cx, textareaClass } from '../lib';
import { fmtDate, useLoad, useMembers } from './api';
import {
  OPTION, QUESTIONS, claimCompass, compassByToken, decideCompass, explainCompass, listCompass, pendingCompass, saveCompass,
  type CompassResult, type CompassScore,
} from './intakeApi';
import { ErrorLine } from './parts';

/* P1.5 Decision Compass. Scores come from fixed rules in the database
 * (identical answers always give identical scores); the explanation is
 * written by AI or a template and never changes a score. */

const DISCLAIMER = 'This is not a guarantee of savings or legal suitability.';

function Questions({ answers, onChange }: { answers: Record<string, string>; onChange: (a: Record<string, string>) => void }) {
  return (
    <ol className="flex flex-col gap-3">
      {QUESTIONS.map((q, i) => (
        <li key={q.key}>
          <fieldset>
            <legend className="mb-1.5 text-[14.5px] font-semibold">{i + 1}. {q.q}</legend>
            <div className="flex flex-wrap gap-1.5">
              {q.options.map(([v, label]) => (
                <label key={v} className={cx('cursor-pointer rounded-full border-[0.5px] px-3 py-1.5 text-[13.5px] transition-colors',
                  answers[q.key] === v ? 'border-gv-accent bg-gv-accent-soft text-gv-accent' : 'border-gv-line hover:bg-gv-sunk')}>
                  <input type="radio" className="sr-only" name={q.key} value={v} checked={answers[q.key] === v} onChange={() => onChange({ ...answers, [q.key]: v })} />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        </li>
      ))}
    </ol>
  );
}

export function ScoreView({ r, explanation }: { r: CompassScore; explanation?: string | null }) {
  if (!r.complete) {
    const missing = QUESTIONS.filter(q => r.missing.includes(q.key));
    return (
      <Note tone="warn" icon="warn">
        No score yet. Answer {missing.length === 1 ? 'this question' : 'these questions'} first: {missing.map(q => q.q).join(' · ')}
      </Note>
    );
  }
  const ranking = r.ranking ?? [];
  const scores = r.scores ?? {};
  const [top, second] = ranking;
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-[13px] font-semibold uppercase tracking-[0.04em] text-gv-fg3">Recommendation</p>
        <p className="gv-display text-[22px] font-[650]">{OPTION[top]} {r.close_call && <Chip tone="warn">Close call with {OPTION[second]}</Chip>}</p>
      </div>
      <ul className="flex flex-col gap-2" aria-label="Scores">
        {ranking.map(o => (
          <li key={o} className="grid grid-cols-[150px_minmax(0,1fr)_40px] items-center gap-2 text-[14px]">
            <span>{OPTION[o]}</span>
            <span className="h-2.5 overflow-hidden rounded-full bg-gv-sunk">
              <motion.span className={cx('block h-full rounded-full', o === top ? 'bg-gv-accent' : 'bg-gv-fg3/50')} initial={{ width: 0 }} animate={{ width: `${scores[o]}%` }} />
            </span>
            <b className="text-right tabular-nums">{scores[o]}</b>
          </li>
        ))}
      </ul>
      {r.close_call && (
        <p className="text-[14px] text-gv-fg2">Deciding factors: {(r.drivers?.[top] ?? []).map(k => QUESTIONS.find(q => q.key === k)?.q.replace(/\?$/, '').toLowerCase()).join('; ')}.</p>
      )}
      {explanation && <div className="rounded-xl bg-gv-sunk p-3 text-[14.5px]"><b className="mb-1 block text-[13px] text-gv-fg3">Why</b>{explanation}</div>}
      <Note>Assumptions: your answers as given. Missing information or a change to the answers that drove the ranking would change the result. Scores come from fixed rules; the explanation never changes a score. {DISCLAIMER}</Note>
    </div>
  );
}

/** /compass — public mode before sign-up; the result is kept 30 days and moves into your organisation when you sign up. */
export function PublicCompass() {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [res, setRes] = useState<{ id: string; token: string | null; result: CompassScore; explanation?: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const t = pendingCompass.get();
    if (t) compassByToken(t).then(v => { if (v) { setAnswers(v.answers); setRes({ id: v.id, token: t, result: v.result, explanation: v.explanation }); } else pendingCompass.clear(); }).catch(() => {});
  }, []);
  const run = async () => {
    setBusy(true); setError('');
    try {
      const r = await saveCompass(answers, null);
      if (r.token) pendingCompass.set(r.token);
      setRes({ ...r, explanation: null });
      if (r.result.complete) {
        const e = await explainCompass(r.id, r.token);
        if (e?.explanation) setRes(x => (x ? { ...x, explanation: e.explanation } : x));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not score this');
    } finally { setBusy(false); }
  };
  return (
    <div className="gv min-h-screen bg-gv-win px-4 py-10 text-gv-fg">
      <div className="mx-auto max-w-3xl">
        <PageHeader eyebrow="Decision Compass" title="In-house, staff augmentation, dedicated team, managed service or project?" sub="Twelve questions. The same answers always give the same scores. No sign-up needed; your result is kept for 30 days." />
        <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Panel><Questions answers={answers} onChange={setAnswers} /><div className="mt-4 flex justify-end"><Btn variant="primary" icon={<CompassIcon />} disabled={busy} onClick={() => void run()}>Compare options</Btn></div></Panel>
          <Panel>
            {res ? <ScoreView r={res.result} explanation={res.explanation} /> : <p className="text-gv-fg3">Answer the questions and compare. Your result appears here.</p>}
            {res?.result.complete && (
              <div className="mt-3 flex flex-col gap-2">
                <p className="text-[14px]">Save it to record a decision with your rationale and approver.</p>
                <Link to="/signup" className="gv-press inline-flex h-10 items-center justify-center rounded-[10px] bg-gv-accent px-4 font-semibold text-gv-accent-ink">Create an account to keep it</Link>
                <Link to="/signin" state={{ from: { pathname: '/app/compass' } }} className="text-center text-[14px] text-gv-accent hover:underline">I have an account</Link>
              </div>
            )}
            <ErrorLine error={error} />
          </Panel>
        </div>
      </div>
    </div>
  );
}

/** /app/compass — inside a workspace: score, keep versions, record the decision. */
export default function CompassPage() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const [params] = useSearchParams();
  const demand = params.get('demand');
  const history = useLoad(() => listCompass(tenant, demand ?? undefined), [tenant, demand]);
  const { name } = useMembers(tenant);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [current, setCurrent] = useState<CompassResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [decision, setDecision] = useState({ option: '', rationale: '' });
  const pending = pendingCompass.get();

  useEffect(() => {
    if (!current && history.data?.length) { setCurrent(history.data[0]); setAnswers(history.data[0].answers); }
  }, [history.data, current]);

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await f(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong'); } finally { setBusy(false); }
  };
  const score = () => act(async () => {
    const r = await saveCompass(answers, tenant, demand, current?.id ?? null);
    if (r.result.complete) await explainCompass(r.id);
    const list = await history.reload().then(() => listCompass(tenant, demand ?? undefined));
    setCurrent(list.find(x => x.id === r.id) ?? null);
  });
  const claim = () => act(async () => {
    if (!pending) return;
    const id = await claimCompass(pending, tenant);
    pendingCompass.clear();
    const list = await listCompass(tenant);
    const c = list.find(x => x.id === id) ?? null;
    setCurrent(c);
    if (c) setAnswers(c.answers);
    void history.reload();
  });

  return (
    <>
      <PageHeader eyebrow={demand ? 'Demand' : 'Decide'} title="Decision Compass" sub="Compare in-house, staff augmentation, dedicated team, managed service and project outsourcing. You record the decision." />
      {pending && (
        <Note tone="accent" className="mb-3.5">You have a result from before you signed in. <button type="button" className="font-semibold underline" onClick={() => void claim()}>Save it to {ws.workspace.name}</button></Note>
      )}
      <div className="grid gap-3.5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <Panel>
          <Questions answers={answers} onChange={setAnswers} />
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            {current && <Btn onClick={() => { setCurrent(null); setAnswers({}); }}>Start again</Btn>}
            <Btn variant="primary" icon={<CompassIcon />} disabled={busy} onClick={() => void score()}>{current ? 'Recalculate (keeps the old version)' : 'Compare options'}</Btn>
          </div>
        </Panel>
        <div className="flex flex-col gap-3.5">
          <Panel>
            {current ? <ScoreView r={current.result} explanation={current.explanation} /> : <p className="text-gv-fg3">Answer all twelve questions to see the scores.</p>}
            {current?.result.complete && !current.decided_at && (
              <form className="mt-3 flex flex-col gap-2 border-t-[0.5px] border-gv-line pt-3" onSubmit={e => { e.preventDefault(); void act(async () => { await decideCompass(current.id, decision.option, decision.rationale); const l = await listCompass(tenant, demand ?? undefined); setCurrent(l.find(x => x.id === current.id) ?? null); void history.reload(); }); }}>
                <h3 className="text-[15px] font-semibold">Record your decision</h3>
                <Field label="Chosen option">
                  <select className="h-10 rounded-[10px] border-[0.5px] border-gv-line bg-gv-card px-3" required value={decision.option} onChange={e => setDecision({ ...decision, option: e.target.value })}>
                    <option value="">Choose…</option>
                    {(current.result.ranking ?? []).map(o => <option key={o} value={o}>{OPTION[o]} ({current.result.scores?.[o]})</option>)}
                  </select>
                </Field>
                <Field label="Rationale"><textarea className={textareaClass} rows={3} required value={decision.rationale} onChange={e => setDecision({ ...decision, rationale: e.target.value })} /></Field>
                <div className="flex justify-end"><Btn type="submit" variant="primary" disabled={busy}>Record decision</Btn></div>
              </form>
            )}
            {current?.decided_at && (
              <Note tone="good" icon="shield" className="mt-3">Decided: <b>{OPTION[current.decision ?? '']}</b> by {name(current.decided_by)} on {fmtDate(current.decided_at)}. {current.rationale}</Note>
            )}
            <ErrorLine error={error} />
          </Panel>
          {(history.data?.length ?? 0) > 1 && (
            <Panel pad={false}>
              <h3 className="px-3.5 pt-3 text-[14px] font-semibold">Versions</h3>
              {history.data!.map(h => (
                <button key={h.id} type="button" onClick={() => { setCurrent(h); setAnswers(h.answers); }}
                        className={cx('flex w-full items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2 text-left text-[14px] last:border-b-0', current?.id === h.id ? 'bg-gv-accent-soft' : 'hover:bg-gv-sunk')}>
                  <span className="flex-1">{fmtDate(h.created_at)} · {h.result.complete ? OPTION[h.result.ranking?.[0] ?? ''] : 'incomplete'}</span>
                  {h.decided_at && <Chip tone="good">Decided</Chip>}
                </button>
              ))}
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
