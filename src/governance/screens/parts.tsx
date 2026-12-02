import type { Tone } from '../data';
import { cx } from '../lib';

export interface TimelineEvent {
  at: number; // 0–100 % along the axis
  label: string;
  tone: Tone;
  up?: boolean;
}

const dot: Record<Tone, string> = { bad: 'bg-gv-bad', warn: 'bg-gv-warn', good: 'bg-gv-good', accent: 'bg-gv-accent', ai: 'bg-gv-ai', neutral: 'bg-gv-fg3' };

/** Horizontal key-date timeline. Scrolls sideways on narrow screens instead of overlapping labels. */
export function Timeline({ months, events, today, label }: { months: [string, number][]; events: TimelineEvent[]; today: number; label: string }) {
  return (
    <div className="gv-scroll-x">
      <div className="relative mx-12 mb-1 mt-2.5 h-[110px] min-w-[520px]" role="img" aria-label={label}>
        <div className="absolute inset-x-0 top-[52px] h-0.5 rounded bg-gv-line2" />
        {months.map(([m, at]) => (
          <span key={m} className="absolute top-[92px] -translate-x-1/2 text-[10.5px] text-gv-fg3" style={{ left: `${at}%` }}>{m}</span>
        ))}
        <div className="absolute bottom-5 top-9 w-0.5 bg-gv-accent" style={{ left: `${today}%` }}>
          <span className="absolute left-1.5 top-[22px] text-[10.5px] font-semibold text-gv-accent">Today</span>
        </div>
        {events.map(e => (
          <div key={e.label} className={cx('absolute flex -translate-x-1/2 items-center gap-1', e.up ? 'top-0.5 flex-col-reverse' : 'top-11 flex-col')} style={{ left: `${e.at}%` }}>
            <i className={cx('block h-[18px] w-[18px] rounded-full border-[3px] border-gv-card shadow-[0_0_0_1px_var(--gv-line2)]', dot[e.tone])} />
            <span className="whitespace-nowrap text-[11px] text-gv-fg2">{e.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ActivityTimeline({ items }: { items: { when: string; text: string; now?: boolean }[] }) {
  return (
    <ol className="relative pl-[18px] before:absolute before:bottom-1.5 before:left-[5px] before:top-1.5 before:w-[1.5px] before:bg-gv-line2">
      {items.map((it, i) => (
        <li key={i} className="relative pb-3.5 text-[12.5px]">
          <span className={cx('absolute -left-[17px] top-[5px] h-2.5 w-2.5 rounded-full border-2', it.now ? 'border-gv-accent bg-gv-accent' : 'border-gv-fg3 bg-gv-card')} />
          <div className="text-[11.5px] text-gv-fg3">{it.when}</div>
          {it.text}
        </li>
      ))}
    </ol>
  );
}

export function PdfIcon({ kind = 'PDF' }: { kind?: 'PDF' | 'XLS' }) {
  return (
    <span className={cx('grid h-10 w-[34px] flex-none place-items-center rounded-md text-[9.5px] font-bold', kind === 'PDF' ? 'bg-gv-bad-soft text-gv-bad' : 'bg-gv-good-soft text-gv-good')}>{kind}</span>
  );
}
