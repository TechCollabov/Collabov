import { useEffect, useRef } from 'react';

/** Admin roles are signed out after 30 minutes without activity (spec: authentication). */
export const ADMIN_IDLE_MS = 30 * 60 * 1000;
/** A warning shows this long before the idle sign-out. */
export const IDLE_WARNING_MS = 2 * 60 * 1000;

const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
const STORE_KEY = 'collabov.lastActivity';

function readShared(): number {
  try {
    return Number(window.localStorage.getItem(STORE_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeShared(at: number) {
  try {
    window.localStorage.setItem(STORE_KEY, String(at));
  } catch {
    /* private mode: the per-tab timer still applies */
  }
}

/**
 * Calls onTimeout after `limitMs` without keyboard, pointer or scroll
 * activity, and onWarn shortly before. Activity in any open tab counts, so
 * working in a second tab does not sign the first one out.
 */
export function useIdleSignOut(
  enabled: boolean,
  onTimeout: () => void,
  onWarn?: (msLeft: number) => void,
  limitMs = ADMIN_IDLE_MS,
) {
  const timeout = useRef(onTimeout);
  const warn = useRef(onWarn);
  timeout.current = onTimeout;
  warn.current = onWarn;

  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    let warned = false;
    writeShared(last);
    const touch = () => {
      const now = Date.now();
      // Writing on every scroll event is wasteful; once a few seconds is enough.
      if (now - last > 5000) writeShared(now);
      last = now;
      warned = false;
    };
    ACTIVITY.forEach(e => window.addEventListener(e, touch, { passive: true }));
    const tick = window.setInterval(() => {
      const latest = Math.max(last, readShared());
      const idle = Date.now() - latest;
      if (idle >= limitMs) {
        window.clearInterval(tick);
        timeout.current();
      } else if (!warned && idle >= limitMs - IDLE_WARNING_MS) {
        warned = true;
        warn.current?.(limitMs - idle);
      }
    }, 15000);
    return () => {
      window.clearInterval(tick);
      ACTIVITY.forEach(e => window.removeEventListener(e, touch));
    };
  }, [enabled, limitMs]);
}
