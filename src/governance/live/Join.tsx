import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { ROLE_LABEL, acceptInvitation, invitationPreview } from './api';

/* Invitations (P1.1): /join/<token> remembers the token, then the workspace
 * gate offers to accept it once the person is signed in with the invited email. */

const KEY = 'gv.join';
export const pendingJoin = {
  get: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  set: (t: string) => { try { localStorage.setItem(KEY, t); } catch { /* this visit only */ } },
  clear: () => { try { localStorage.removeItem(KEY); } catch { /* nothing stored */ } },
};

type Preview = Awaited<ReturnType<typeof invitationPreview>>;

const STATUS_TEXT: Record<string, string> = {
  used: 'This invitation has already been used. Ask the person who invited you for a new link.',
  revoked: 'This invitation was withdrawn. Ask the person who invited you for a new link.',
  expired: 'This invitation has expired. Ask the person who invited you for a new link.',
};

/** Public landing page for an invitation link. */
export default function JoinPage() {
  const { token = '' } = useParams();
  const { user, loading } = useAuth() as { user: unknown; loading?: boolean };
  const navigate = useNavigate();
  const [preview, setPreview] = useState<Preview | undefined>(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    invitationPreview(token).then(p => {
      setPreview(p);
      if (p?.status === 'open') pendingJoin.set(token);
    }).catch(e => setError(e instanceof Error ? e.message : 'Could not open this invitation'));
  }, [token]);

  useEffect(() => {
    if (!loading && user && preview?.status === 'open') navigate('/app', { replace: true });
  }, [user, loading, preview, navigate]);

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-lg flex-col justify-center px-4 py-12">
      <div className="rounded-2xl border border-gray-100 bg-white p-8 shadow-sm">
        <h1 className="!mb-3 !text-2xl font-bold text-[#0B2D59]">Join your team on Collabov</h1>
        {error && <p role="alert" className="text-red-600">{error}</p>}
        {preview === undefined && !error && <p className="text-gray-500">Opening your invitation…</p>}
        {preview === null && <p className="text-red-600">This invitation link is not valid. Check you copied all of it.</p>}
        {preview && preview.status !== 'open' && <p className="text-red-600">{STATUS_TEXT[preview.status]}</p>}
        {preview && preview.status === 'open' && (
          <>
            <p className="mb-6 text-gray-700">
              You've been invited to <b>{preview.organisation}</b> as <b>{ROLE_LABEL[preview.role]}</b>. Sign in or create an account
              with <b>{preview.email}</b> to accept.
            </p>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Link to="/signin" state={{ from: { pathname: '/app' } }} className="inline-flex flex-1 items-center justify-center rounded-lg bg-[#0070F3] px-5 py-3 font-semibold text-white hover:bg-blue-700">Sign in</Link>
              <Link to={`/signup?email=${encodeURIComponent(preview.email)}&org=${encodeURIComponent(preview.organisation)}`} className="inline-flex flex-1 items-center justify-center rounded-lg border-2 border-[#0070F3] px-5 py-3 font-semibold text-[#0070F3] hover:bg-blue-50">Create an account</Link>
            </div>
            <p className="mt-4 text-sm text-gray-500">The link works once and only for {preview.email}.</p>
          </>
        )}
      </div>
    </div>
  );
}

/** Shown by the workspace gate when an invitation is waiting to be accepted. */
export function AcceptInvitation({ token, onDone }: { token: string; onDone: (tenant: string | null) => void }) {
  const [preview, setPreview] = useState<Preview | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    invitationPreview(token).then(setPreview).catch(() => setPreview(null));
  }, [token]);
  const accept = async () => {
    setBusy(true); setError('');
    try {
      const t = await acceptInvitation(token);
      pendingJoin.clear();
      onDone(t);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not accept the invitation');
    } finally {
      setBusy(false);
    }
  };
  const dismiss = () => { pendingJoin.clear(); onDone(null); };
  if (preview === undefined) return <p className="text-gv-fg3">Opening your invitation…</p>;
  if (!preview || preview.status !== 'open') {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-gv-bad">{preview ? STATUS_TEXT[preview.status] : 'This invitation link is not valid.'}</p>
        <button type="button" className="self-end text-gv-accent underline" onClick={dismiss}>Continue</button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <p>Join <b>{preview.organisation}</b> as <b>{ROLE_LABEL[preview.role]}</b>. The invitation was sent to <b>{preview.email}</b>.</p>
      {error && <p role="alert" className="text-gv-bad">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="h-10 rounded-[10px] border-[0.5px] border-gv-line2 bg-gv-card px-4" onClick={dismiss}>Not now</button>
        <button type="button" className="h-10 rounded-[10px] bg-gv-accent px-4 font-medium text-gv-accent-ink disabled:opacity-50" disabled={busy} onClick={accept}>{busy ? 'Joining…' : 'Accept and join'}</button>
      </div>
    </div>
  );
}
