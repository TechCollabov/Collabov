import { useEffect, useState } from 'react';
import Seo from '../components/seo/Seo';
import { statusOverview, type Incident, type StatusOverview } from '../governance/live/supportApi';

/**
 * Collabov's public status page (spec: incident communication). Reads the
 * health check and posted incidents anonymously; refreshes every minute.
 */
const fmt = (d: string) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });

const SEV: Record<string, { label: string; cls: string }> = {
  critical: { label: 'Critical', cls: 'bg-red-100 text-red-800' },
  major: { label: 'Major', cls: 'bg-orange-100 text-orange-800' },
  minor: { label: 'Minor', cls: 'bg-amber-100 text-amber-800' },
  maintenance: { label: 'Planned maintenance', cls: 'bg-blue-100 text-blue-800' },
};

function headline(s: StatusOverview): { text: string; cls: string } {
  const live = s.active.filter(i => i.status !== 'scheduled');
  if (live.some(i => i.severity === 'critical') || s.service === 'down') return { text: 'Major outage', cls: 'bg-red-600' };
  if (live.some(i => i.severity === 'major')) return { text: 'Partial outage', cls: 'bg-orange-500' };
  if (live.length > 0 || s.service === 'degraded') return { text: 'Some systems degraded', cls: 'bg-amber-500' };
  return { text: 'All systems operational', cls: 'bg-emerald-600' };
}

function IncidentCard({ i }: { i: Incident }) {
  const sev = SEV[i.severity] ?? SEV.minor;
  return (
    <article className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${sev.cls}`}>{sev.label}</span>
        <h3 className="text-base font-semibold text-[#0B2D59]">{i.title}</h3>
      </div>
      {i.components && i.components.length > 0 && <p className="mt-1 text-sm text-gray-500">Affects: {i.components.join(', ')}</p>}
      {i.scheduled_for && <p className="mt-1 text-sm text-gray-500">Scheduled for {fmt(i.scheduled_for)} UK time</p>}
      <ol className="mt-3 space-y-2">
        {(i.updates ?? []).map((u, n) => (
          <li key={n} className="text-sm text-gray-700">
            <span className="font-semibold capitalize">{u.status}</span> <span className="text-gray-400">· {fmt(u.at)}</span>
            <p>{u.message}</p>
          </li>
        ))}
      </ol>
      {i.report_url && <p className="mt-3 text-sm"><a className="text-[#0070F3] underline" href={i.report_url} target="_blank" rel="noreferrer">Read the incident report</a></p>}
    </article>
  );
}

export default function StatusPage() {
  const [s, setS] = useState<StatusOverview | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () => statusOverview().then(v => { if (live) { setS(v); setError(false); } }).catch(() => { if (live) setError(true); });
    void load();
    const t = window.setInterval(load, 60000);
    return () => { live = false; window.clearInterval(t); };
  }, []);
  const head = s ? headline(s) : null;
  return (
    <main className="min-h-screen bg-gray-50 py-12">
      <Seo title="Service status" description="Live status of the Collabov service, current incidents and the last 30 days." path="/status" />
      <div className="container mx-auto max-w-3xl px-4 sm:px-8">
        <h1 className="mb-6 text-3xl font-bold text-[#0B2D59]">Collabov service status</h1>
        {error && !s && (
          <div role="alert" className="rounded-xl bg-red-600 p-5 text-white">
            We cannot reach the service right now. If this continues, email support@collabov.com.
          </div>
        )}
        {!s && !error && <p role="status" className="text-gray-500">Checking…</p>}
        {s && head && (
          <>
            <div className={`rounded-xl p-5 text-lg font-semibold text-white ${head.cls}`} role="status">{head.text}</div>
            <p className="mt-2 text-sm text-gray-500">Checked {fmt(s.checked_at)} UK time. This page refreshes every minute.</p>
            <section className="mt-8">
              <h2 className="mb-3 text-xl font-semibold text-[#0B2D59]">Current incidents and planned work</h2>
              {s.active.length === 0 ? <p className="text-gray-600">None.</p> : <div className="space-y-3">{s.active.map(i => <IncidentCard key={i.id} i={i} />)}</div>}
            </section>
            <section className="mt-8">
              <h2 className="mb-3 text-xl font-semibold text-[#0B2D59]">Last 30 days</h2>
              {s.recent.length === 0 ? <p className="text-gray-600">No incidents.</p> : <div className="space-y-3">{s.recent.map(i => <IncidentCard key={i.id} i={i} />)}</div>}
            </section>
          </>
        )}
        <section className="mt-10 rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-700">
          <h2 className="mb-2 text-base font-semibold text-[#0B2D59]">How we tell you about incidents</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>Critical (service down or data exposed): posted here within 30 minutes; organisation admins emailed within 1 hour, with updates every 2 hours.</li>
            <li>Major (a core feature such as import or approvals unavailable): posted within 1 hour; email within 4 hours.</li>
            <li>Minor (one non-core feature degraded): posted within 4 hours.</li>
            <li>Planned maintenance is announced at least 5 business days ahead and done outside 07:00 to 19:00 UK time.</li>
            <li>A written report goes to affected customers within 5 business days of a critical or major incident.</li>
          </ul>
        </section>
      </div>
    </main>
  );
}
