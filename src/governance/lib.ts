import { useEffect, useState } from 'react';

/* Shared non-component helpers for the governance workspace. */

/** Spring presets tuned to feel like macOS sheet / control motion. */
export const spring = { type: 'spring', stiffness: 380, damping: 32, mass: 0.9 } as const;
export const softSpring = { type: 'spring', stiffness: 220, damping: 26 } as const;

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export const inputClass =
  'h-[34px] w-full rounded-[9px] border-[0.5px] border-gv-line2 bg-gv-card px-3 text-[13.5px] text-gv-fg outline-none transition-shadow focus:border-gv-accent focus:shadow-[0_0_0_3.5px_var(--gv-accent-soft)]';

export const textareaClass = inputClass.replace('h-[34px]', 'h-auto py-2.5 leading-normal resize-y');

/** Staggered rise-in for lists of cards. */
export const rise = {
  hidden: { opacity: 0.2, y: 10 },
  show: (i = 0) => ({ opacity: 1, y: 0, transition: { ...softSpring, delay: i * 0.04 } }),
};

/** Matches a container's width so grids can stack inside resizable panes. */
export function useNarrow<T extends HTMLElement>(breakpoint: number) {
  // Callback ref, so the observer follows the element when a step or tab swaps it.
  const [el, setEl] = useState<T | null>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < breakpoint));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, breakpoint]);
  return [setEl, narrow] as const;
}

export const th = 'whitespace-nowrap border-b-[0.5px] border-gv-line px-3 py-2 text-left text-[11.5px] font-semibold text-gv-fg3';
export const td = 'border-b-[0.5px] border-gv-line px-3 py-[11px] align-middle';
export const trClick = 'cursor-pointer transition-colors hover:bg-gv-sunk [&:last-child>td]:border-b-0';

/** Money formatting in pounds: gbp → £1,000.00, gbp0 → £1,000. */
export const gbp = (n: number) => `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const gbp0 = (n: number) => `£${n.toLocaleString('en-GB')}`;
