import { useState, type FormEvent, type ReactNode } from 'react';
import { Btn, Chip, Note } from '../ui';
import { cx, inputClass, textareaClass } from '../lib';
import type { Member } from './api';
import type { Severity } from './api';

/** Loading, error and empty states shared by live screens. */
export function Loaded<T>({ data, error, reload, empty, children }: {
  data: T | null; error: string; reload: () => void; empty?: (d: T) => ReactNode | false; children: (d: T) => ReactNode;
}) {
  if (error) {
    return <Note tone="bad" icon="warn">{error} <button type="button" className="underline" onClick={reload}>Try again</button></Note>;
  }
  if (data === null) return <p className="mx-1 text-gv-fg3" role="status">Loading…</p>;
  const e = empty?.(data);
  if (e) return <Note>{e}</Note>;
  return <>{children(data)}</>;
}

export function MemberSelect({ members, value, onChange, label, allowNone, id, disabled }: {
  members: Member[]; value: string; onChange: (v: string) => void; label?: string; allowNone?: string; id?: string; disabled?: boolean;
}) {
  return (
    <select id={id} aria-label={label} className={inputClass} value={value} onChange={e => onChange(e.target.value)} disabled={disabled}>
      {allowNone !== undefined && <option value="">{allowNone}</option>}
      {members.map(m => <option key={m.user_id} value={m.user_id}>{m.full_name} ({m.email})</option>)}
    </select>
  );
}

export const SEV_TONE: Record<Severity, 'neutral' | 'warn' | 'bad'> = { low: 'neutral', medium: 'warn', high: 'bad', critical: 'bad' };
export function SevChip({ s }: { s: Severity }) {
  return <Chip tone={SEV_TONE[s]}>{s[0].toUpperCase() + s.slice(1)}</Chip>;
}

/** A small form that asks for a reason before running an action. */
export function ReasonForm({ label, cta, tone = 'default', onSubmit, onCancel, placeholder }: {
  label: string; cta: string; tone?: 'default' | 'danger' | 'primary'; placeholder?: string;
  onSubmit: (reason: string) => Promise<void>; onCancel: () => void;
}) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!v.trim()) { setErr('This needs a reason.'); return; }
    setBusy(true); setErr('');
    try { await onSubmit(v.trim()); } catch (x) { setErr(x instanceof Error ? x.message : 'That did not work'); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-xl bg-gv-sunk p-3">
      <label className="flex flex-col gap-1.5 text-[13.5px] font-medium text-gv-fg2">{label}
        <textarea className={cx(textareaClass, 'min-h-[72px]')} value={v} onChange={e => setV(e.target.value)} placeholder={placeholder} autoFocus />
      </label>
      {err && <p role="alert" className="text-[14px] text-gv-bad">{err}</p>}
      <div className="flex justify-end gap-2">
        <Btn type="button" onClick={onCancel}>Cancel</Btn>
        <Btn type="submit" variant={tone === 'default' ? 'primary' : tone} disabled={busy}>{busy ? 'Saving…' : cta}</Btn>
      </div>
    </form>
  );
}

/** Run an async action with busy state and a toast or inline error. */
export function useAction(toast: (s: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true); setError('');
    try {
      await fn();
      if (ok) toast(ok);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work');
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

export function ErrorLine({ error }: { error: string }) {
  return error ? <p role="alert" className="mt-2 text-[14px] text-gv-bad">{error}</p> : null;
}
