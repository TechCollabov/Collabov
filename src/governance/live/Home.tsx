import { Link } from 'react-router-dom';
import { ArrowRight, Calendar, CheckSquare, FileText, ShieldAlert } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { Chip, Note, PageHeader, Panel } from '../ui';
import { listDocuments } from '../contracts/api';
import { daysFromToday, fmtDate, listApprovals, listExceptions, listKeyDates, useLoad, useMembers } from './api';
import { Loaded, SevChip } from './parts';

/** P1.18 command centre: what needs attention, for this person, today. */
export default function Home() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { name } = useMembers(tenant);
  const data = useLoad(async () => {
    const [approvals, exceptions, keyDates, documents] = await Promise.all([
      listApprovals(tenant, 'open'), listExceptions(tenant, true), listKeyDates(tenant), listDocuments(tenant),
    ]);
    return { approvals, exceptions, keyDates, documents };
  }, [tenant]);

  return (
    <>
      <PageHeader eyebrow={ws.workspace.name} title={`Hello, ${ws.userName.split(/[\s@]/)[0]}`} sub="What needs your attention across your suppliers and contracts." size="xl" />
      <Loaded {...data}>
        {({ approvals, exceptions, keyDates, documents }) => {
          const forMe = approvals.filter(a => a.requested_by !== ws.userId && (ws.workspace.roles.includes(a.approver_role) || ws.hasRole('org_admin')));
          const openDates = keyDates.filter(k => !k.decided_at);
          const dueSoon = openDates.filter(k => k.action_by && daysFromToday(k.action_by) <= 60);
          const ownerless = openDates.filter(k => !k.owner_user);
          const toReview = documents.filter(d => d.scan_status === 'clean' && (d.extraction_status === 'ready_for_review' || d.extraction_status === 'manual'));
          const tiles = [
            { to: '/app/approvals', icon: CheckSquare, label: 'Approvals waiting for you', n: forMe.length },
            { to: '/app/exceptions', icon: ShieldAlert, label: 'Open exceptions', n: exceptions.length, bad: exceptions.some(e => e.severity === 'critical') },
            { to: '/app/key-dates', icon: Calendar, label: 'Key dates to act on in 60 days', n: dueSoon.length },
            { to: '/app/contracts/review', icon: FileText, label: 'Documents in review', n: toReview.length },
          ];
          const nothing = !documents.length;
          return (
            <>
              {nothing && (
                <Note tone="accent" icon="info" className="mb-3.5">
                  Start with one contract: upload what you already signed and confirm what Collabov finds. <Link className="font-semibold underline" to="/app/contracts/import">Import a contract</Link>
                </Note>
              )}
              <div className="mb-3.5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {tiles.map(t => (
                  <Link key={t.to} to={t.to} className="group rounded-2xl border-[0.5px] border-gv-line bg-gv-card p-4 shadow-gv-sm transition-colors hover:border-gv-accent">
                    <t.icon className="h-5 w-5 text-gv-accent" aria-hidden />
                    <div className={`gv-display mt-2 text-[32px] font-[650] tabular-nums ${t.bad ? 'text-gv-bad' : ''}`}>{t.n}</div>
                    <div className="text-[14px] text-gv-fg2">{t.label}</div>
                  </Link>
                ))}
              </div>
              <div className="grid gap-3.5 lg:grid-cols-2">
                <Panel>
                  <h2 className="mb-2 flex items-center justify-between text-[15.5px] font-semibold">Needs attention <Link to="/app/exceptions" className="text-[14px] font-medium text-gv-accent hover:underline">All exceptions</Link></h2>
                  {ownerless.length > 0 && (
                    <Link to="/app/key-dates" className="mb-2 flex items-center justify-between rounded-lg bg-gv-bad-soft px-3 py-2 text-[14px] text-gv-bad">
                      {ownerless.length} key date{ownerless.length === 1 ? '' : 's'} without an owner <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  )}
                  {exceptions.length === 0 && !ownerless.length && <p className="text-gv-fg3">Nothing open. Exceptions appear here when an obligation, date or service level slips.</p>}
                  {exceptions.slice(0, 6).map(e => (
                    <Link key={e.id} to={`/app/exceptions/${e.id}`} className="flex items-center gap-2 border-b-[0.5px] border-gv-line py-2 last:border-b-0 hover:text-gv-accent">
                      <SevChip s={e.severity} /><span className="min-w-0 flex-1 truncate">{e.title}</span><span className="text-[13px] text-gv-fg3">{name(e.owner_user)}</span>
                    </Link>
                  ))}
                </Panel>
                <Panel>
                  <h2 className="mb-2 flex items-center justify-between text-[15.5px] font-semibold">Coming up <Link to="/app/key-dates" className="text-[14px] font-medium text-gv-accent hover:underline">Renewal pipeline</Link></h2>
                  {openDates.length === 0 && <p className="text-gv-fg3">No key dates yet. Confirm the renewal and notice dates in your contracts to see them here.</p>}
                  {openDates.slice(0, 6).map(k => {
                    const left = k.action_by ? daysFromToday(k.action_by) : null;
                    return (
                      <Link key={k.id} to="/app/key-dates" className="flex items-center gap-2 border-b-[0.5px] border-gv-line py-2 last:border-b-0 hover:text-gv-accent">
                        <span className="min-w-0 flex-1 truncate">{k.supplier_name || k.agreement_title} · {k.label}</span>
                        <Chip tone={left != null && left < 15 ? 'bad' : left != null && left < 46 ? 'warn' : 'neutral'}>Act by {fmtDate(k.action_by)}</Chip>
                      </Link>
                    );
                  })}
                </Panel>
              </div>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
