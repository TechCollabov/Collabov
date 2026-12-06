import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Sparkles, Info, AlertTriangle, ShieldCheck, Mail, Clock } from 'lucide-react';
import type { FactKind, Rag, Tone } from './data';
import { cx, softSpring, spring } from './lib';
import { useIsPhone } from './phone';


/* ---------- Buttons ---------- */

type BtnVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'ghost-danger';
interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: BtnVariant;
  size?: 'sm' | 'md';
  icon?: ReactNode;
}

export function Btn({ variant = 'default', size = 'md', icon, className, children, ...rest }: BtnProps) {
  const base = 'gv-press inline-flex items-center gap-1.5 whitespace-nowrap font-medium disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none';
  const sizes = size === 'sm' ? 'h-8 px-3 text-[13.5px] rounded-[8px]' : 'h-10 px-4 text-[15px] rounded-[10px]';
  const variants: Record<BtnVariant, string> = {
    default: 'bg-gv-card border-[0.5px] border-gv-line2 hover:bg-gv-sunk',
    primary: 'bg-gv-accent text-gv-accent-ink shadow-[0_4px_12px_-4px_var(--gv-accent)] hover:brightness-110',
    ghost: 'text-gv-accent hover:bg-gv-accent-soft',
    danger: 'bg-gv-card border-[0.5px] border-gv-line2 text-gv-bad hover:bg-gv-sunk',
    'ghost-danger': 'text-gv-bad hover:bg-gv-bad-soft',
  };
  return (
    <button type="button" className={cx(base, sizes, variants[variant], className)} {...rest}>
      {icon && <span className="[&>svg]:h-[15px] [&>svg]:w-[15px]">{icon}</span>}
      {children}
    </button>
  );
}

/* ---------- Chips, RAG, epistemic labels ---------- */

const toneClass: Record<Tone, string> = {
  good: 'bg-gv-good-soft text-gv-good',
  warn: 'bg-gv-warn-soft text-gv-warn',
  bad: 'bg-gv-bad-soft text-gv-bad',
  accent: 'bg-gv-accent-soft text-gv-accent',
  ai: 'bg-gv-ai-soft text-gv-ai',
  neutral: 'bg-gv-sunk text-gv-fg2',
};

export function Chip({ tone = 'neutral', dot = true, children, className }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cx('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[13px] font-semibold', toneClass[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

const ragLabel: Record<Rag, string> = { g: 'On track', a: 'At risk', r: 'Off track' };
const ragTone: Record<Rag, string> = { g: 'text-gv-good', a: 'text-gv-warn', r: 'text-gv-bad' };
export function RagStatus({ rag }: { rag: Rag }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 text-[14px] font-semibold', ragTone[rag])}>
      <span className="h-[9px] w-[9px] rounded-full bg-current" aria-hidden />
      {ragLabel[rag]}
    </span>
  );
}

const epiLabel: Record<FactKind, string> = { stated: 'You said', inferred: 'AI-inferred', missing: 'Missing' };
const epiTone: Record<FactKind, string> = { stated: 'bg-gv-good-soft text-gv-good', inferred: 'bg-gv-ai-soft text-gv-ai', missing: 'bg-gv-warn-soft text-gv-warn' };
export function Epi({ kind, short }: { kind: FactKind; short?: boolean }) {
  return <span className={cx('rounded-[5px] px-1.5 py-px text-[12px] font-semibold', epiTone[kind])}>{short && kind === 'inferred' ? 'AI' : epiLabel[kind]}</span>;
}

/* ---------- Surfaces ---------- */

export function Panel({ className, children, pad = true }: { className?: string; children: ReactNode; pad?: boolean }) {
  return <div className={cx('min-w-0 rounded-[14px] border-[0.5px] border-gv-line bg-gv-card shadow-gv-sm', pad && 'px-[18px] py-4', className)}>{children}</div>;
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('text-[13px] font-semibold uppercase tracking-[0.04em] text-gv-fg3', className)}>{children}</div>;
}

export function PageHeader({ eyebrow, title, sub, size = 'l', aside }: { eyebrow?: ReactNode; title: ReactNode; sub?: ReactNode; size?: 'xl' | 'l'; aside?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start gap-3.5">
      <div className="min-w-[220px] flex-1">
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h2 className={cx('gv-display font-bold', size === 'xl' ? 'mb-1.5 mt-1 text-[25px] leading-tight md:text-[30px]' : 'text-[22px] font-[650]')}>{title}</h2>
        {sub && <div className="mt-0.5 text-gv-fg2">{sub}</div>}
      </div>
      {aside}
    </div>
  );
}

type NoteTone = 'neutral' | 'warn' | 'bad' | 'ai' | 'accent' | 'good';
const noteTone: Record<NoteTone, string> = {
  neutral: 'bg-gv-sunk text-gv-fg2',
  warn: 'bg-gv-warn-soft text-gv-warn',
  bad: 'bg-gv-bad-soft text-gv-bad',
  ai: 'bg-gv-ai-soft text-gv-ai',
  accent: 'bg-gv-accent-soft text-gv-accent',
  good: 'bg-gv-good-soft text-gv-good',
};
const noteIcon = { info: Info, warn: AlertTriangle, shield: ShieldCheck, mail: Mail, clock: Clock };
export function Note({ tone = 'neutral', icon = 'info', children, className }: { tone?: NoteTone; icon?: keyof typeof noteIcon; children: ReactNode; className?: string }) {
  const Icon = noteIcon[icon];
  return (
    <div className={cx('flex items-start gap-2.5 rounded-[11px] px-3 py-2.5 text-[14px]', noteTone[tone], className)}>
      <Icon className="mt-px h-4 w-4 flex-none" aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** Every AI-produced block sits in a labelled panel (spec: "AI content always sits in a labelled panel"). */
export function AiCard({ label, meta, children, className }: { label: string; meta?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cx('gv-ai-border relative min-w-0 rounded-[14px] px-[18px] py-4', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-gv-ai">
          <Sparkles className="h-[13px] w-[13px]" aria-hidden />
          {label}
        </span>
        {meta && <span className="text-[13px] text-gv-fg3">{meta}</span>}
      </div>
      {children}
    </div>
  );
}

export function SourceChip({ children, onClick, icon }: { children: ReactNode; onClick?: () => void; icon?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1 rounded-md bg-gv-sunk px-2 py-0.5 text-[13px] text-gv-fg2 hover:text-gv-accent [&>svg]:h-3 [&>svg]:w-3">
      {icon}
      {children}
    </button>
  );
}

export function SupplierMark({ color, mark, size = 28 }: { color: string; mark: string; size?: number }) {
  return (
    <span className="grid flex-none place-items-center rounded-lg font-bold text-white" style={{ background: color, width: size, height: size, fontSize: size > 36 ? 15 : 11, borderRadius: size > 36 ? 12 : 8 }}>
      {mark}
    </span>
  );
}

export function Avatar({ initials, size = 28 }: { initials: string; size?: number }) {
  return (
    <span className="grid flex-none place-items-center rounded-full bg-gradient-to-br from-[#d0805a] to-[#b0546e] font-semibold text-white" style={{ width: size, height: size, fontSize: size < 24 ? 9 : 11 }}>
      {initials}
    </span>
  );
}

export function Sev({ tone }: { tone: Tone }) {
  const c: Record<Tone, string> = { bad: 'bg-gv-bad', warn: 'bg-gv-warn', good: 'bg-gv-good', accent: 'bg-gv-accent', ai: 'bg-gv-ai', neutral: 'bg-gv-line2' };
  return <span className={cx('w-1 flex-none self-stretch rounded-sm', c[tone])} aria-hidden />;
}

/* ---------- Controls ---------- */

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx('relative h-[22px] w-[38px] flex-none rounded-full transition-colors', checked ? 'bg-gv-good' : 'bg-gv-line2')}
    >
      <motion.span layout transition={spring} className="absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white shadow" style={{ left: checked ? 18 : 2 }} />
    </button>
  );
}

export function Checkbox({ checked, onChange, label, showLabel }: { checked: boolean; onChange: (v: boolean) => void; label: string; showLabel?: boolean }) {
  if (showLabel) {
    return (
      <label className="inline-flex cursor-pointer items-center gap-2 text-[14.5px]">
        <Checkbox checked={checked} onChange={onChange} label={label} />
        <span>{label}</span>
      </label>
    );
  }
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx('grid h-[18px] w-[18px] flex-none place-items-center rounded-[5px] border-[1.5px] p-0 transition-colors', checked ? 'border-gv-good bg-gv-good text-white' : 'border-gv-line2')}
    >
      {checked && <DrawnCheck className="h-3 w-3 text-white" />}
    </button>
  );
}

/** Segmented tabs with a sliding indicator (shared layout animation). */
export function Tabs<K extends string>({ items, value, onChange, id }: { items: [K, string][]; value: K; onChange: (k: K) => void; id: string }) {
  return (
    <div role="tablist" className="gv-scroll-x mb-[18px] flex gap-0.5 rounded-[10px] bg-gv-sunk p-[3px]">
      {items.map(([k, label]) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={k === value}
          onClick={() => onChange(k)}
          className={cx('relative whitespace-nowrap rounded-lg px-3.5 py-1.5 text-[14px] font-medium transition-colors', k === value ? 'text-gv-fg' : 'text-gv-fg2 hover:text-gv-fg')}
        >
          {k === value && <motion.span layoutId={`tab-ind-${id}`} transition={spring} className="absolute inset-0 rounded-lg bg-gv-card shadow-gv-sm" />}
          <span className="relative">{label}</span>
        </button>
      ))}
    </div>
  );
}

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="mb-5 flex flex-wrap items-center gap-2" aria-label="Progress">
      {steps.map((s, i) => {
        const n = i + 1;
        const done = current > n;
        const on = current === n;
        return (
          <li key={s} className={cx('flex items-center gap-2 text-[14px] font-medium', on || done ? 'text-gv-fg' : 'text-gv-fg3')} aria-current={on ? 'step' : undefined}>
            {i > 0 && <span className="h-px w-7 bg-gv-line2" aria-hidden />}
            <span className={cx('grid h-[22px] w-[22px] place-items-center rounded-full text-[13px] transition-colors', done ? 'bg-gv-good text-white' : on ? 'bg-gv-accent text-gv-accent-ink' : 'bg-gv-sunk text-gv-fg2')}>{done ? '✓' : n}</span>
            {s}
          </li>
        );
      })}
    </ol>
  );
}

/** Large radio-style choice card. */
export function OptionCard({ selected, onSelect, title, description, leading }: { selected: boolean; onSelect: () => void; title: ReactNode; description?: ReactNode; leading?: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cx('flex w-full items-start gap-3 rounded-xl border bg-gv-card p-3.5 text-left transition-[border-color,box-shadow]', selected ? 'border-gv-accent shadow-[0_0_0_3.5px_var(--gv-accent-soft)]' : 'border-gv-line hover:border-gv-line2')}
    >
      {leading ?? (
        <span className={cx('mt-px grid h-[18px] w-[18px] flex-none place-items-center rounded-full border-[1.5px]', selected ? 'border-gv-accent' : 'border-gv-line2')}>
          {selected && <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring} className="h-[9px] w-[9px] rounded-full bg-gv-accent" />}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <b className="block">{title}</b>
        {description && <span className="block text-[14px] text-gv-fg3">{description}</span>}
      </span>
    </button>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  // Link the label to a single control by id, so its accessible name is just the label
  // (wrapping a select in its label would also read out the selected option).
  const id = useId();
  if (isValidElement<{ id?: string }>(children) && typeof children.type === 'string') {
    const controlId = children.props.id ?? id;
    return (
      <div className="flex flex-col gap-1.5 text-[13.5px] font-medium text-gv-fg2">
        <label htmlFor={controlId}>{label}</label>
        {cloneElement(children, { id: controlId })}
      </div>
    );
  }
  return (
    <label className="flex flex-col gap-1.5 text-[13.5px] font-medium text-gv-fg2">
      {label}
      {children}
    </label>
  );
}

export function ProgressBar({ value }: { value: number }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-gv-sunk" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <motion.div className="h-full rounded-full bg-gv-accent" initial={false} animate={{ width: `${value}%` }} transition={softSpring} />
    </div>
  );
}

export function DrawnCheck({ className }: { className?: string }) {
  return (
    <svg className={cx('gv-draw', className)} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

export function KV({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[14px]">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-gv-fg3">{k}</dt>
          <dd className="m-0 font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ---------- Motion helpers ---------- */

export function CountUp({ to, duration = 850 }: { to: number; duration?: number }) {
  const reduce = useReducedMotion();
  const [n, setN] = useState(reduce ? to : 0);
  const raf = useRef(0);
  useEffect(() => {
    if (reduce) {
      setN(to);
      return;
    }
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [to, duration, reduce]);
  return <>{n}</>;
}



export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto">{children}</div>;
}

/* ---------- Phone support ---------- */

/**
 * Screens that need room to work (contract review, the SOW line editor,
 * sourcing evaluation, the report builder) are read-only on a phone, with a
 * note to open them on a larger screen. Links still work; every control
 * inside is disabled.
 */
export function LargeScreenOnly({ what, children }: { what: string; children: ReactNode }) {
  const phone = useIsPhone();
  if (!phone) return <>{children}</>;
  return (
    <div data-testid="large-screen-only">
      <Note tone="accent" className="mb-3">
        <b>Open on a larger screen</b> to {what}. You can read everything here; editing needs a tablet or computer.
      </Note>
      <fieldset disabled aria-label={`Read-only view: ${what}`} className="m-0 min-w-0 border-0 p-0" style={{ minInlineSize: 0 }}>
        {children}
      </fieldset>
    </div>
  );
}
