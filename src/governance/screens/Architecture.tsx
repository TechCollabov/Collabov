import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity, ArrowRight, Bot, Boxes, Cloud, Database, Globe, HardDrive, Mail, Pause, Play, Plug, RotateCcw,
  ScrollText, Server, ShieldHalf, Users,
} from 'lucide-react';
import { ARCH, CONTROL_LOOP, DATA_GROUPS, HOSTING, JOURNEYS, RECORD_RULE, type ArchNode, type NodeId } from '../architecture';
import { P } from '../paths';
import { useShell } from '../context';
import { Btn, Chip, KV, Note, PageHeader, Panel, Tabs, Toggle } from '../ui';
import { cx, softSpring, spring, td, th, useNarrow } from '../lib';

type Tab = 'workflows' | 'architecture' | 'data' | 'today';
const TABS: [Tab, string][] = [['workflows', 'Workflows'], ['architecture', 'Architecture'], ['data', 'Data model'], ['today', 'Today vs target']];

/** Reference screen: the spec's user journeys and technical architecture, and how far today's code is from it. */
export default function Architecture() {
  const { tab = 'workflows' } = useParams();
  const navigate = useNavigate();
  const active = (TABS.some(([k]) => k === tab) ? tab : 'workflows') as Tab;
  return (
    <>
      <PageHeader
        eyebrow="Reference · from the two-phase MVP spec"
        title="Workflows and architecture"
        sub="How work moves through Collabov, how the system is built to support it, and how today's code compares."
      />
      <Tabs id="arch" items={TABS} value={active} onChange={k => navigate(P.architecture(k), { replace: true })} />
      <AnimatePresence mode="wait">
        <motion.div key={active} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={softSpring}>
          {active === 'workflows' && <Workflows />}
          {active === 'architecture' && <ArchitectureDiagram />}
          {active === 'data' && <DataModel />}
          {active === 'today' && <TodayVsTarget />}
        </motion.div>
      </AnimatePresence>
    </>
  );
}

/* ====================== Workflows ====================== */

function Workflows() {
  const navigate = useNavigate();
  const [phase, setPhase] = useState<'all' | '1' | '2'>('all');
  const [sel, setSel] = useState('byov');
  const [ref, narrow] = useNarrow<HTMLDivElement>(780);
  const list = JOURNEYS.filter(j => phase === 'all' || String(j.phase) === phase);
  const j = JOURNEYS.find(x => x.id === sel) ?? JOURNEYS[0];

  return (
    <div ref={ref} className={cx('grid items-start gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[280px_minmax(0,1fr)]')}>
      <div className="flex flex-col gap-2">
        <Tabs id="journey-phase" items={[['all', 'All'], ['1', 'Phase 1'], ['2', 'Phase 2']]} value={phase} onChange={setPhase} />
        <Panel pad={false} className="p-1.5">
          {list.map(x => (
            <button key={x.id} type="button" onClick={() => setSel(x.id)} aria-current={x.id === sel} className={cx('relative flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 text-left', x.id !== sel && 'hover:bg-gv-sunk')}>
              {x.id === sel && <motion.span layoutId="journey-sel" transition={spring} className="absolute inset-0 rounded-xl bg-gv-accent-soft" />}
              <span className="relative grid h-6 w-6 flex-none place-items-center rounded-md bg-gv-card text-[11.5px] font-bold shadow-gv-sm">{x.letter}</span>
              <span className="relative min-w-0">
                <b className="block text-[12.5px]">{x.title}</b>
                <span className="text-[11.5px] text-gv-fg3">{x.who} · Phase {x.phase}</span>
              </span>
            </button>
          ))}
        </Panel>
      </div>

      <AnimatePresence mode="wait">
        <motion.div key={j.id} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={softSpring}>
          <Panel className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-gv-accent text-[13px] font-bold text-gv-accent-ink">{j.letter}</span>
              <h3 className="gv-display text-[18px] font-semibold">{j.title}</h3>
              <Chip dot={false}>{j.who}</Chip>
              <Chip tone={j.phase === 1 ? 'accent' : 'ai'} dot={false}>Phase {j.phase}</Chip>
            </div>
            <p className="m-0 text-gv-fg2">{j.outcome}</p>
            <ol className="relative mt-1 flex flex-col">
              {j.steps.map((s, i) => (
                <motion.li
                  key={i}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...softSpring, delay: i * 0.06 }}
                  className="relative grid grid-cols-[32px_minmax(0,1fr)] gap-3 pb-4 last:pb-0"
                >
                  {i < j.steps.length - 1 && (
                    <motion.span
                      aria-hidden
                      className="absolute left-[15px] top-8 w-0.5 origin-top bg-gv-line2"
                      style={{ bottom: 0 }}
                      initial={{ scaleY: 0 }}
                      animate={{ scaleY: 1 }}
                      transition={{ duration: 0.35, delay: 0.1 + i * 0.06 }}
                    />
                  )}
                  <span className="relative z-[1] grid h-8 w-8 place-items-center rounded-full border-2 border-gv-accent bg-gv-card text-[12px] font-bold text-gv-accent tabular-nums">{i + 1}</span>
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2 rounded-xl bg-gv-sunk px-3.5 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block">{s.text}</span>
                      {s.spec && <span className="gv-mono text-[11px] text-gv-fg3">{s.spec}</span>}
                    </span>
                    {s.screen && <Btn size="sm" variant="ghost" icon={<ArrowRight />} onClick={() => navigate(s.screen!)}>Open screen</Btn>}
                  </div>
                </motion.li>
              ))}
            </ol>
            {j.failure && <Note tone="warn" icon="warn"><b>If it goes wrong:</b> {j.failure}</Note>}
          </Panel>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/* ====================== Architecture diagram ====================== */

const ICONS: Record<NodeId, typeof Users> = {
  people: Users, web: Globe, api: Server, jobs: Boxes, policy: ShieldHalf, ai: Bot,
  db: Database, files: HardDrive, audit: ScrollText, connectors: Plug, email: Mail, observability: Activity,
};
const STATUS: Record<ArchNode['status'], { label: string; tone: 'good' | 'warn' | 'bad' }> = {
  matches: { label: 'Matches', tone: 'good' },
  partly: { label: 'Partly there', tone: 'warn' },
  gap: { label: 'Not built yet', tone: 'bad' },
};

function FlowArrow() {
  // A short connector with a dot travelling down it: requests flow top to bottom.
  return (
    <div aria-hidden className="relative mx-auto h-6 w-0.5 bg-gv-line2">
      <motion.span className="absolute left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-gv-accent" animate={{ top: ['0%', '100%'], opacity: [0, 1, 0] }} transition={{ duration: 1.4, repeat: Infinity, ease: 'easeInOut' }} />
    </div>
  );
}

function Row({ children, cols }: { children: ReactNode; cols: string }) {
  return <div className={cx('grid gap-2.5', cols)}>{children}</div>;
}

function ArchBox({ node: n, lit: on, showToday, onOpen, wide }: { node: ArchNode; lit: boolean; showToday: boolean; onOpen: (n: ArchNode) => void; wide?: boolean }) {
  const Icon = ICONS[n.id];
  return (
    <motion.button
      type="button"
      onClick={() => onOpen(n)}
      animate={{ scale: on ? 1.03 : 1 }}
      transition={spring}
      aria-pressed={on}
      className={cx(
        'gv-press flex min-w-0 flex-col items-start gap-1 rounded-xl border bg-gv-card px-3.5 py-3 text-left shadow-gv-sm transition-[border-color,box-shadow]',
        on ? 'border-gv-accent shadow-[0_0_0_4px_var(--gv-accent-soft)]' : 'border-gv-line hover:border-gv-line2',
        wide && 'w-full',
      )}
    >
      <span className="flex w-full items-center gap-2">
        <Icon className={cx('h-4 w-4 flex-none', on ? 'text-gv-accent' : 'text-gv-fg3')} aria-hidden />
        <b className="text-[13px]">{n.title}</b>
        {showToday && <span className="ml-auto"><Chip tone={STATUS[n.status].tone}>{STATUS[n.status].label}</Chip></span>}
      </span>
      <span className="line-clamp-2 text-[11.5px] text-gv-fg2">{showToday ? n.today : n.target}</span>
    </motion.button>
  );
}

function ArchitectureDiagram() {
  const { openInspector } = useShell();
  const [showToday, setShowToday] = useState(false);
  const [step, setStep] = useState(-1);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setStep(s => {
      if (s >= CONTROL_LOOP.length - 1) {
        setPlaying(false);
        return s;
      }
      return s + 1;
    }), 1500);
    return () => clearInterval(id);
  }, [playing]);

  const lit = new Set<NodeId>(step >= 0 ? CONTROL_LOOP[step].nodes : []);
  const open = (n: ArchNode) =>
    openInspector({
      title: n.title,
      subtitle: STATUS[n.status].label + ' today',
      body: <KV rows={[['Target', n.target], ['Why', n.requirement], ['Today', n.today]]} />,
    });

  // A plain function (not a component defined in render), so boxes keep their identity and animate smoothly.
  const node = (id: NodeId, wide = false) => <ArchBox key={id} node={ARCH[id]} lit={lit.has(id)} showToday={showToday} onOpen={open} wide={wide} />;

  return (
    <div className="grid grid-cols-1 items-start gap-3.5 xl:grid-cols-[minmax(0,1fr)_320px]">
      <Panel className="flex flex-col">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12.5px] text-gv-fg2">Click any box for details.</span>
          <span className="flex items-center gap-2 text-[12.5px]"><span>Show today's code</span><Toggle checked={showToday} onChange={setShowToday} label="Show today's code" /></span>
        </div>
        {node('people', true)}
        <FlowArrow />
        <div className="rounded-2xl border border-dashed border-gv-line2 p-2.5">
          <div className="mb-2 flex flex-wrap items-center gap-2 px-1 text-[11.5px] text-gv-fg3">
            <Cloud className="h-3.5 w-3.5" aria-hidden />
            <b className="text-gv-fg2">Hosting</b>
            <span>{showToday ? HOSTING.today : HOSTING.target}</span>
          </div>
          {node('web', true)}
          <FlowArrow />
          <Row cols="grid-cols-1 sm:grid-cols-3">
            {node('policy')}
            {node('api')}
            {node('ai')}
          </Row>
          <FlowArrow />
          <Row cols="grid-cols-1 sm:grid-cols-4">
            {node('jobs')}
            {node('db')}
            {node('files')}
            {node('audit')}
          </Row>
        </div>
        <FlowArrow />
        <Row cols="grid-cols-1 sm:grid-cols-3">
          {node('connectors')}
          {node('email')}
          {node('observability')}
        </Row>
      </Panel>

      <Panel className="flex flex-col gap-2.5 xl:sticky xl:top-0">
        <div className="flex flex-col gap-2">
          <h3 className="text-[14px] font-semibold">How an AI draft becomes an action</h3>
          <span className="flex gap-1.5">
            <Btn size="sm" variant="primary" icon={playing ? <Pause /> : <Play />} onClick={() => { if (!playing && step >= CONTROL_LOOP.length - 1) setStep(-1); setPlaying(p => !p); }}>{playing ? 'Pause' : 'Play'}</Btn>
            <Btn size="sm" aria-label="Reset" icon={<RotateCcw />} onClick={() => { setPlaying(false); setStep(-1); }} />
          </span>
        </div>
        <p className="m-0 text-[12px] text-gv-fg3">The control loop from the spec (P1.19). Each step lights up the parts of the system it uses.</p>
        <ol className="flex flex-col gap-1">
          {CONTROL_LOOP.map((s, i) => (
            <li key={i}>
              <button type="button" onClick={() => { setPlaying(false); setStep(i); }} aria-current={i === step} className={cx('relative flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px]', i !== step && 'hover:bg-gv-sunk', i < step && 'text-gv-fg3')}>
                {i === step && <motion.span layoutId="loop-step" transition={spring} className="absolute inset-0 rounded-lg bg-gv-accent-soft" />}
                <span className={cx('relative grid h-5 w-5 flex-none place-items-center rounded-full text-[10.5px] font-bold tabular-nums', i === step ? 'bg-gv-accent text-gv-accent-ink' : i < step ? 'bg-gv-good text-white' : 'bg-gv-sunk text-gv-fg2')}>{i < step ? '✓' : i + 1}</span>
                <span className="relative">{s.text}</span>
              </button>
            </li>
          ))}
        </ol>
        <Note>AI never sends, publishes, signs, awards, accepts, approves invoices, changes access or exports data. Step 8 stops anything consequential until a person approves.</Note>
      </Panel>
    </div>
  );
}

/* ====================== Data model ====================== */

function DataModel() {
  return (
    <>
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        {DATA_GROUPS.map((g, i) => (
          <motion.div key={g.group} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...softSpring, delay: i * 0.04 }} className={cx(g.phase === 2 && 'md:col-span-2')}>
            <Panel className="flex h-full flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2"><h3 className="text-[14px] font-semibold">{g.group}</h3>{g.phase === 2 && <Chip tone="ai" dot={false}>Phase 2</Chip>}</div>
              <div className="flex flex-wrap gap-1.5">{g.records.map(r => <span key={r} className="gv-mono rounded-md bg-gv-sunk px-2 py-1 text-[11.5px]">{r}</span>)}</div>
              <p className="m-0 text-[12.5px] text-gv-fg2">{g.relation}</p>
            </Panel>
          </motion.div>
        ))}
      </div>
      <Note className="mt-3.5">{RECORD_RULE}</Note>
    </>
  );
}

/* ====================== Today vs target ====================== */

function TodayVsTarget() {
  const nodes = Object.values(ARCH);
  // Hosting is shown as its own row (status: partly there), so it counts too.
  const count = (s: ArchNode['status']) => nodes.filter(n => n.status === s).length + (s === 'partly' ? 1 : 0);
  return (
    <>
      <div className="mb-3.5 grid grid-cols-3 gap-3">
        {(['matches', 'partly', 'gap'] as const).map(s => (
          <div key={s} className="rounded-[14px] border-[0.5px] border-gv-line bg-gv-card px-4 py-3.5 shadow-gv-sm">
            <span className="text-[12px] font-medium text-gv-fg2">{STATUS[s].label}</span>
            <span className={cx('gv-display block text-[26px] font-bold tabular-nums', s === 'partly' && 'text-gv-warn', s === 'gap' && 'text-gv-bad')}>{count(s)}</span>
          </div>
        ))}
      </div>
      <Panel pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[13px]">
            <thead><tr>{['Part', 'Target (spec)', 'Today (codebase)', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              <tr>
                <td className={cx(td, 'font-semibold')}>Hosting</td>
                <td className={cx(td, 'text-gv-fg2')}>{HOSTING.target}</td>
                <td className={cx(td, 'text-gv-fg2')}>{HOSTING.today}</td>
                <td className={td}><Chip tone="warn">Partly there</Chip></td>
              </tr>
              {nodes.map(n => (
                <tr key={n.id} className="[&:last-child>td]:border-b-0">
                  <td className={cx(td, 'font-semibold')}>{n.title}</td>
                  <td className={cx(td, 'text-gv-fg2')}>{n.target}</td>
                  <td className={cx(td, 'text-gv-fg2')}>{n.today}</td>
                  <td className={td}><Chip tone={STATUS[n.status].tone}>{STATUS[n.status].label}</Chip></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Note className="mt-3.5">
        The spec's components are recommendations: the tech lead may swap any of them for one that meets the same requirement. Supabase can stay as the database if
        it runs in the UK or EU and row-level security moves to organisation (tenant) keys. The biggest gaps before pilots are tenant isolation, a single API with a
        policy engine, and a tamper-evident audit trail.
      </Note>
    </>
  );
}
