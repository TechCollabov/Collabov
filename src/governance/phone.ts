import { useEffect, useState } from 'react';

/** Phones: 767 px wide or less (spec: devices and browsers). */
export const PHONE_QUERY = '(max-width: 767px)';

export function useIsPhone(): boolean {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !!window.matchMedia(PHONE_QUERY)?.matches;
  const [phone, setPhone] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(PHONE_QUERY);
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return phone;
}
