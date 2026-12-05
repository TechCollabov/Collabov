import { createContext, useCallback, useContext, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Building2, LogOut } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { cx, inputClass, softSpring } from './lib';
import { Btn, Field, Note, OptionCard } from './ui';
import { AcceptInvitation, pendingJoin } from './live/Join';
import { AcceptSupplierInvite, ReviewByoc, pendingLink, type PendingLink } from './live/Links';

/** The gov schema (organisations, approvals, contracts) behind row-level security. */
export const gov = supabase.schema('gov');

export type MemberRole =
  | 'org_admin' | 'vendor_lead' | 'contract_manager' | 'legal' | 'finance'
  | 'risk_compliance' | 'engagement_owner' | 'procurement' | 'viewer';

export interface Workspace {
  id: string;
  name: string;
  kind: string;
  roles: MemberRole[];
}

export interface WorkspaceApi {
  workspace: Workspace;
  workspaces: Workspace[];
  switchTo: (id: string) => void;
  hasRole: (...roles: MemberRole[]) => boolean;
  userId: string;
  userName: string;
  initials: string;
  signOut: () => Promise<void>;
}

/** Exported for tests; screens read it through useWorkspace. */
export const WorkspaceContext = createContext<WorkspaceApi | null>(null);

/** The signed-in workspace, or null when screens render without one (tests, previews). */
export function useWorkspace(): WorkspaceApi | null {
  return useContext(WorkspaceContext);
}

const CURRENT_KEY = 'gv.workspace';
const readCurrent = () => {
  try {
    return localStorage.getItem(CURRENT_KEY);
  } catch {
    return null;
  }
};

export function initialsOf(name: string): string {
  const parts = name.trim().split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
}

/** Turns a PostgREST error into words a person can act on. */
export function explain(error: { message?: string; code?: string } | null | undefined): string {
  if (!error) return 'Something went wrong. Try again.';
  if (error.code === 'PGRST106' || /schema must be one of/i.test(error.message ?? '')) {
    return 'The workspace service is still being set up. Try again in a few minutes.';
  }
  return error.message || 'Something went wrong. Try again.';
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; workspaces: Workspace[] };

/**
 * Loads the organisations the signed-in user belongs to. With none, shows the
 * first-run screen that creates one (the creator becomes its org admin).
 */
export function WorkspaceGate({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [currentId, setCurrentId] = useState<string | null>(readCurrent);
  const [joinToken, setJoinToken] = useState<string | null>(pendingJoin.get);
  const [pending, setPending] = useState<PendingLink | null>(pendingLink.get);

  const load = useCallback(async () => {
    if (!user) return;
    const { data, error } = await gov
      .from('memberships')
      .select('role, tenant:tenants(id, name, kind)')
      .eq('user_id', user.id);
    if (error) {
      setState({ status: 'error', message: explain(error) });
      return;
    }
    const byId = new Map<string, Workspace>();
    for (const row of (data ?? []) as unknown as { role: MemberRole; tenant: { id: string; name: string; kind: string } | null }[]) {
      if (!row.tenant) continue;
      const w = byId.get(row.tenant.id) ?? { ...row.tenant, roles: [] };
      w.roles.push(row.role);
      byId.set(w.id, w);
    }
    setState({ status: 'ready', workspaces: [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)) });
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const meta = (user?.user_metadata ?? {}) as { full_name?: string; organisation_name?: string };
  const userName = meta.full_name?.trim() || user?.email || '';

  const switchTo = useCallback((id: string) => {
    setCurrentId(id);
    try {
      localStorage.setItem(CURRENT_KEY, id);
    } catch {
      /* remembered for this visit only */
    }
  }, []);

  const api = useMemo<WorkspaceApi | null>(() => {
    if (state.status !== 'ready' || state.workspaces.length === 0) return null;
    const workspace = state.workspaces.find(w => w.id === currentId) ?? state.workspaces[0];
    return {
      workspace,
      workspaces: state.workspaces,
      switchTo,
      hasRole: (...roles) => roles.some(r => workspace.roles.includes(r)),
      userId: user?.id ?? '',
      userName,
      initials: initialsOf(userName),
      signOut,
    };
  }, [state, currentId, switchTo, userName, signOut, user]);

  if (state.status === 'loading') {
    return (
      <div className="gv fixed inset-0 grid place-items-center bg-gv-win" role="status" aria-label="Loading your workspace">
        <div className="h-9 w-9 animate-spin rounded-full border-2 border-gv-line2 border-t-gv-accent" />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <FirstRunFrame title="We couldn't open your workspace" onSignOut={signOut}>
        <Note tone="warn" icon="warn">{state.message}</Note>
        <div className="mt-4 flex justify-end"><Btn variant="primary" onClick={() => { setState({ status: 'loading' }); load(); }}>Try again</Btn></div>
      </FirstRunFrame>
    );
  }
  if (joinToken) {
    return (
      <FirstRunFrame title="You've been invited" onSignOut={signOut}>
        <AcceptInvitation token={joinToken} onDone={t => { setJoinToken(null); if (t) { switchTo(t); setState({ status: 'loading' }); load(); } }} />
      </FirstRunFrame>
    );
  }
  if (pending) {
    const finish = (t: string | null, path?: string) => {
      setPending(null);
      if (path) navigate(path, { replace: true });
      if (t) { switchTo(t); setState({ status: 'loading' }); load(); }
    };
    return pending.kind === 'supplier' ? (
      <FirstRunFrame title="A customer invited you" onSignOut={signOut}>
        <AcceptSupplierInvite token={pending.token} workspaces={state.workspaces} onDone={finish} />
      </FirstRunFrame>
    ) : (
      <FirstRunFrame title="Review the engagement your supplier prepared" onSignOut={signOut} wide>
        <ReviewByoc token={pending.token} workspaces={state.workspaces} onDone={finish} />
      </FirstRunFrame>
    );
  }
  if (!api) {
    return (
      <CreateWorkspace
        suggested={meta.organisation_name ?? ''}
        onCreated={id => { switchTo(id); setState({ status: 'loading' }); load(); }}
        onSignOut={signOut}
      />
    );
  }
  return <WorkspaceContext.Provider value={api}>{children}</WorkspaceContext.Provider>;
}

function FirstRunFrame({ title, sub, children, onSignOut, wide }: { title: string; sub?: string; children: ReactNode; onSignOut: () => Promise<void>; wide?: boolean }) {
  return (
    <div className="gv fixed inset-0 overflow-y-auto bg-gv-win">
      <div className={cx('mx-auto flex min-h-full flex-col justify-center px-4 py-10', wide ? 'max-w-[720px]' : 'max-w-[520px]')}>
        <motion.div
          initial={{ opacity: 0, y: 14, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={softSpring}
          className="rounded-2xl border-[0.5px] border-gv-line bg-gv-card p-6 shadow-gv md:p-8"
        >
          <span className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-[#1E3A5F] to-[#2E86AB] text-white">
            <Building2 className="h-5 w-5" aria-hidden />
          </span>
          <h1 className="gv-display mb-1 text-[24px] font-semibold">{title}</h1>
          {sub && <p className="mb-5 text-gv-fg2">{sub}</p>}
          {children}
        </motion.div>
        <button type="button" onClick={() => onSignOut()} className="mx-auto mt-4 flex items-center gap-1.5 text-[14px] text-gv-fg3 hover:text-gv-fg">
          <LogOut className="h-3.5 w-3.5" aria-hidden />Sign out
        </button>
      </div>
    </div>
  );
}

function CreateWorkspace({ suggested, onCreated, onSignOut }: { suggested: string; onCreated: (id: string) => void; onSignOut: () => Promise<void> }) {
  const [name, setName] = useState(suggested);
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    const { data, error: rpcError } = await gov.rpc('create_tenant', { p_name: name.trim(), p_kind: kind });
    setBusy(false);
    if (rpcError) setError(explain(rpcError));
    else onCreated(data as string);
  };

  return (
    <FirstRunFrame
      title="Set up your organisation"
      sub="Your workspace holds your suppliers, contracts and approvals. You'll be its admin and can invite colleagues later."
      onSignOut={onSignOut}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Organisation type">
          <OptionCard selected={kind === 'customer'} onSelect={() => setKind('customer')} title="We buy IT services" description="Govern your suppliers and contracts" />
          <OptionCard selected={kind === 'supplier'} onSelect={() => setKind('supplier')} title="We are a supplier" description="Work with your customers on Collabov" />
        </div>
        <Field label="Organisation name">
          <input className={cx(inputClass)} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Halden Group" autoFocus maxLength={120} required />
        </Field>
        {error && <Note tone="warn" icon="warn">{error}</Note>}
        <div className="flex justify-end">
          <Btn variant="primary" type="submit" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create workspace'}</Btn>
        </div>
      </form>
    </FirstRunFrame>
  );
}
