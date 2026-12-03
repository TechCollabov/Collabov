import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Compass, Send, Sparkles } from 'lucide-react';
import { COMPASS_SCORES, INTAKE_SCRIPT, type FactKind } from '../data';
import { P } from '../paths';
import { AiCard, Btn, Chip, Epi, Note, PageHeader, Panel } from '../ui';
import { cx, inputClass, softSpring, spring, useNarrow } from '../lib';

/* ====================== Conversational demand intake (P1.4) ====================== */

interface Bubble { from: 'me' | 'bot'; text: string }
type Fact = [string, string, FactKind];

export function Intake() {
  const navigate = useNavigate();
  // What the person typed on the first-visit screen, if anything.
  const typedNeed = (useLocation().state as { need?: string } | null)?.need;
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [facts, setFacts] = useState<Fact[]>([]);
  const [typing, setTyping] = useState(false);
  const [ready, setReady] = useState(false);
  const [say, setSay] = useState('');
  const threadEnd = useRef<HTMLDivElement>(null);

  // Plays the example conversation (stands in for the AI intake until the backend exists).
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    // With no backend, the assistant can't read their words yet: say so, then play the example.
    const script = typedNeed
      ? [
          { from: 'me' as const, text: typedNeed },
          { from: 'bot' as const, text: 'Thanks. In this preview the assistant can’t read your words yet, so here is an example conversation for a similar need.' },
          ...INTAKE_SCRIPT,
        ]
      : INTAKE_SCRIPT;
    let t = 350;
    script.forEach((turn, i) => {
      if (turn.from === 'bot') {
        timers.push(setTimeout(() => setTyping(true), t));
        t += 1000;
      }
      timers.push(setTimeout(() => {
        setTyping(false);
        setBubbles(b => [...b, { from: turn.from, text: turn.text }]);
        const turnFacts = turn.facts;
        if (turnFacts) setFacts(f => [...f, ...turnFacts]);
        if (i === script.length - 1) setReady(true);
      }, t));
      t += turn.from === 'bot' ? 900 : 500;
    });
    return () => timers.forEach(clearTimeout);
  }, [typedNeed]);

  useEffect(() => {
    threadEnd.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }, [bubbles, typing]);

  const send = (e: FormEvent) => {
    e.preventDefault();
    const v = say.trim();
    if (!v) return;
    setSay('');
    setBubbles(b => [...b, { from: 'me', text: v }]);
    setTyping(true);
    setTimeout(() => {
      setTyping(false);
      setBubbles(b => [...b, { from: 'bot', text: 'Noted and added to the brief. Anything else, or shall we compare delivery options?' }]);
      setFacts(f => [...f, ['Note', v, 'stated']]);
    }, 800);
  };

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Panel pad={false} className="flex min-h-[520px] flex-col">
        <div className="flex items-center gap-2.5 border-b-[0.5px] border-gv-line px-[18px] py-4">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-[#4a4ab0] to-[#6f6fe0] text-white"><Sparkles className="h-[15px] w-[15px]" aria-hidden /></span>
          <span><b>Collabov intake</b><div className="text-[13.5px] text-gv-fg3">Asks only what the brief needs · you can switch to a form any time</div></span>
        </div>
        <div className="flex flex-1 flex-col gap-3 p-[18px]" aria-live="polite">
          {bubbles.map((b, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, scale: 0.85, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={spring}
              className={cx(
                'max-w-[90%] rounded-[18px] px-3.5 py-2.5 leading-normal md:max-w-[78%]',
                b.from === 'me' ? 'origin-bottom-right self-end rounded-br-md bg-gv-accent text-gv-accent-ink' : 'origin-bottom-left self-start rounded-bl-md bg-gv-sunk',
              )}
            >
              {b.text}
            </motion.div>
          ))}
          {typing && <div className="gv-typing inline-flex gap-1 self-start rounded-[18px] rounded-bl-md bg-gv-sunk px-3.5 py-3" aria-label="Collabov is typing"><i /><i /><i /></div>}
          <div ref={threadEnd} />
        </div>
        <form onSubmit={send} className="flex gap-2 border-t-[0.5px] border-gv-line p-3">
          <input value={say} onChange={e => setSay(e.target.value)} placeholder="Describe what you need…" aria-label="Describe what you need" className={inputClass} />
          <Btn type="submit" variant="primary" aria-label="Send" icon={<Send />} />
        </form>
      </Panel>

      <Panel className="lg:sticky lg:top-0">
        <div className="mb-1 flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Brief</h3><Chip tone={ready ? 'good' : 'neutral'} dot={false}>{ready ? 'Ready' : 'Drafting'}</Chip></div>
        <div className="mb-2 flex gap-1.5"><Epi kind="stated" /><Epi kind="inferred" /><Epi kind="missing" /></div>
        {facts.length === 0 && <div className="py-2 text-[14px] text-gv-fg3">Facts appear here as you talk.</div>}
        <AnimatePresence initial={false}>
          {facts.map(([k, v, kind], i) => (
            <motion.div key={`${k}-${i}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={softSpring} className="flex items-start gap-2 border-b-[0.5px] border-gv-line py-2 text-[14px] last:border-b-0">
              <span className="w-[84px] flex-none text-gv-fg3">{k}</span>
              <span className="min-w-0 flex-1">{v}</span>
              <Epi kind={kind} short />
            </motion.div>
          ))}
        </AnimatePresence>
        <Btn variant="primary" className="mt-3 w-full justify-center" disabled={!ready} icon={<Compass />} onClick={() => navigate(P.compass)}>Compare delivery options</Btn>
      </Panel>
    </div>
  );
}

/* ====================== Decision Compass (P1.5) ====================== */

export function DecisionCompass() {
  const navigate = useNavigate();
  const [ref, narrow] = useNarrow<HTMLDivElement>(760);
  const [top, second] = COMPASS_SCORES;
  const closeCall = top[1] - second[1] <= 5;
  return (
    <>
      <PageHeader
        eyebrow="Decision Compass · 12 answers · same answers always give the same scores"
        title={closeCall ? `Close call: ${top[0]} or ${second[0]}` : `${top[0]} fits best`}
        aside={<Btn onClick={() => navigate(P.intake)}>Change answers</Btn>}
      />
      <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]')}>
        <Panel>
          {COMPASS_SCORES.map(([name, score], i) => (
            <div key={name} className="grid grid-cols-[110px_minmax(0,1fr)_36px] items-center gap-3 py-2 md:grid-cols-[170px_minmax(0,1fr)_44px]">
              <span className={i === 0 ? 'font-semibold' : 'font-medium'}>{name}</span>
              <span className="h-3 overflow-hidden rounded-md bg-gv-sunk">
                <motion.i
                  className={cx('block h-full rounded-md', i === 0 ? 'bg-gv-accent' : 'bg-gv-fg3')}
                  initial={{ width: 0 }}
                  animate={{ width: `${score}%` }}
                  transition={{ type: 'spring', stiffness: 90, damping: 18, delay: 0.1 + i * 0.08 }}
                />
              </span>
              <b className="text-right tabular-nums">{score}</b>
            </div>
          ))}
          <Note className="mt-3">Scores come from fixed rules. The explanation is written by AI and never changes a score. This is not a guarantee of savings or legal suitability.</Note>
        </Panel>
        <div className="flex flex-col gap-3">
          <AiCard label="Why · AI explanation">
            <p className="mb-0 mt-1.5">A fixed end date (June), a clear outcome (system live on Azure) and no internal Azure skills point to a fixed-scope project. Staff augmentation scores {top[1] - second[1]} points lower because you'd carry delivery risk yourself.</p>
          </AiCard>
          <Panel className="flex flex-col gap-2">
            <h3 className="text-[15.5px] font-semibold">Would change the result</h3>
            <ul className="list-disc pl-4 text-[14px] text-gv-fg2">
              <li>You hire an Azure engineer before March</li>
              <li>Scope becomes ongoing operations after go-live</li>
            </ul>
            <h3 className="mt-1.5 text-[15.5px] font-semibold">Missing</h3>
            <div className="flex items-center gap-2 text-[14px]"><Epi kind="missing" />Integration list · doesn't change the ranking</div>
          </Panel>
          <Btn variant="primary" className="justify-center" onClick={() => navigate(P.suppliers)}>Record decision and find suppliers</Btn>
        </div>
      </div>
    </>
  );
}

