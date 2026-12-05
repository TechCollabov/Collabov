import { useState, type FormEvent } from 'react';
import { Copy, Mail, UserPlus } from 'lucide-react';
import { useWorkspace, type MemberRole } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, Note, PageHeader, Panel, TableWrap } from '../ui';
import { cx, inputClass, td, th } from '../lib';
import {
  rolesFor, roleName, fmtDate, invite, joinLink, listInvitations, listMembers, membersCached, removeMember, revokeInvitation,
  setMemberRoles, useLoad, type Member,
} from './api';
import { ErrorLine, Loaded, useAction } from './parts';

/** P1.1: members, roles and invitations (single-use link, 7 days, role ceiling). */
export default function People() {
  const ws = useWorkspace()!;
  const kind = ws.workspace.kind;
  const { toast } = useShell();
  const tenant = ws.workspace.id;
  const isAdmin = ws.hasRole('org_admin');
  const members = useLoad(() => listMembers(tenant), [tenant]);
  const invites = useLoad(() => listInvitations(tenant), [tenant]);
  const [editing, setEditing] = useState<string | null>(null);
  const act = useAction(toast);

  const grantable = (r: MemberRole) => isAdmin || r === 'viewer' || ws.workspace.roles.includes(r);
  const refresh = () => { void members.reload(); void invites.reload(); void membersCached(tenant, true); };

  return (
    <>
      <PageHeader eyebrow="Settings" title="People and roles" sub="Invite colleagues and choose what each person can do. Invitations are single-use and expire after 7 days." />
      <InviteForm tenant={tenant} grantable={grantable} onSent={refresh} />

      <div className="mx-1 mb-2 mt-6 flex items-center gap-2"><h2 className="text-[15.5px] font-semibold">Members</h2><span className="text-gv-fg3">{members.data?.length ?? ''}</span></div>
      <Loaded {...members}>
        {list => (
          <Panel pad={false}>
            <TableWrap>
              <table className="w-full border-collapse text-[14.5px]">
                <thead><tr>{['Person', 'Roles', 'Joined', ''].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {list.map(m => (
                    <tr key={m.user_id}>
                      <td className={td}><b className="block">{m.full_name}</b><span className="text-[13.5px] text-gv-fg3">{m.email}</span></td>
                      <td className={td}>
                        {editing === m.user_id
                          ? <RoleEditor member={m} onCancel={() => setEditing(null)} onSave={async roles => {
                              if (await act.run(() => setMemberRoles(tenant, m.user_id, roles), 'Roles updated')) { setEditing(null); refresh(); }
                            }} />
                          : <div className="flex flex-wrap gap-1">{m.roles.map(r => <Chip key={r} dot={false} tone={r === 'org_admin' ? 'accent' : 'neutral'}>{roleName(kind, r)}</Chip>)}</div>}
                      </td>
                      <td className={cx(td, 'whitespace-nowrap text-gv-fg3')}>{fmtDate(m.joined_at)}</td>
                      <td className={cx(td, 'whitespace-nowrap text-right')}>
                        {isAdmin && editing !== m.user_id && (
                          <div className="flex justify-end gap-1">
                            <Btn size="sm" variant="ghost" onClick={() => setEditing(m.user_id)}>Change roles</Btn>
                            <Btn size="sm" variant="ghost-danger" onClick={() => {
                              if (window.confirm(`Remove ${m.full_name} from ${ws.workspace.name}?`)) void act.run(() => removeMember(tenant, m.user_id), 'Member removed').then(ok => { if (ok) void refresh(); });
                            }}>Remove</Btn>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Panel>
        )}
      </Loaded>
      <ErrorLine error={act.error} />

      <div className="mx-1 mb-2 mt-6"><h2 className="text-[15.5px] font-semibold">Invitations</h2></div>
      <Loaded {...invites} empty={l => l.length === 0 && 'No invitations yet.'}>
        {list => (
          <Panel pad={false}>
            {list.map(i => {
              const status = i.accepted_at ? ['Joined', 'good'] : i.revoked_at ? ['Withdrawn', 'neutral'] : new Date(i.expires_at) < new Date() ? ['Expired', 'warn'] : ['Waiting', 'accent'];
              return (
                <div key={i.id} className="flex flex-wrap items-center justify-between gap-2 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                  <div><b>{i.email}</b><div className="text-[13.5px] text-gv-fg3">{roleName(kind, i.role)} · sent {fmtDate(i.created_at)} · expires {fmtDate(i.expires_at)}</div></div>
                  <div className="flex items-center gap-2">
                    <Chip tone={status[1] as 'good'}>{status[0]}</Chip>
                    {status[0] === 'Waiting' && <Btn size="sm" variant="ghost-danger" onClick={() => void act.run(() => revokeInvitation(i.id), 'Invitation withdrawn').then(ok => { if (ok) void refresh(); })}>Withdraw</Btn>}
                  </div>
                </div>
              );
            })}
          </Panel>
        )}
      </Loaded>
    </>
  );
}

function InviteForm({ tenant, grantable, onSent }: { tenant: string; grantable: (r: MemberRole) => boolean; onSent: () => void }) {
  const kind = useWorkspace()!.workspace.kind;
  const { toast } = useShell();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('viewer');
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const act = useAction(toast);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) { act.setError('Enter a valid email address.'); return; }
    let token = '';
    const ok = await act.run(async () => { token = (await invite(tenant, email.trim(), role)).token; }, 'Invitation created');
    if (ok) { setLink({ email: email.trim(), url: joinLink(token) }); setEmail(''); onSent(); }
  };
  const copy = async () => {
    if (!link) return;
    try { await navigator.clipboard.writeText(link.url); toast('Link copied'); } catch { toast('Copy the link from the box'); }
  };
  return (
    <Panel>
      <form onSubmit={submit} className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_220px_auto]">
        <Field label="Colleague's work email"><input type="email" className={inputClass} value={email} onChange={e => setEmail(e.target.value)} placeholder="name@company.co.uk" /></Field>
        <Field label="Role">
          <select className={inputClass} value={role} onChange={e => setRole(e.target.value as MemberRole)}>
            {rolesFor(kind).filter(grantable).map(r => <option key={r} value={r}>{roleName(kind, r)}</option>)}
          </select>
        </Field>
        <Btn type="submit" variant="primary" icon={<UserPlus />} disabled={act.busy}>{act.busy ? 'Inviting…' : 'Invite'}</Btn>
      </form>
      <ErrorLine error={act.error} />
      {link && (
        <div className="mt-3 flex flex-col gap-2">
          <Note tone="accent" icon="info">Send this link to {link.email}. It works once, only for that email, and expires in 7 days.</Note>
          <div className="flex gap-2">
            <input readOnly aria-label="Invitation link" className={cx(inputClass, 'gv-mono text-[13px]')} value={link.url} onFocus={e => e.target.select()} />
            <Btn icon={<Copy />} onClick={copy}>Copy</Btn>
            <a className="gv-press inline-flex h-10 items-center gap-1.5 rounded-[10px] border-[0.5px] border-gv-line2 bg-gv-card px-4 text-[15px] font-medium hover:bg-gv-sunk"
               href={`mailto:${encodeURIComponent(link.email)}?subject=${encodeURIComponent('Join us on Collabov')}&body=${encodeURIComponent(`You're invited to our Collabov workspace. Open this link to join (it expires in 7 days):\n\n${link.url}`)}`}>
              <Mail className="h-[15px] w-[15px]" aria-hidden />Email
            </a>
          </div>
        </div>
      )}
    </Panel>
  );
}

function RoleEditor({ member, onSave, onCancel }: { member: Member; onSave: (r: MemberRole[]) => void; onCancel: () => void }) {
  const kind = useWorkspace()!.workspace.kind;
  const [roles, setRoles] = useState<MemberRole[]>(member.roles);
  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-1.5 sm:grid-cols-2">
        {rolesFor(kind).map(r => (
          <Checkbox key={r} showLabel label={roleName(kind, r)} checked={roles.includes(r)} onChange={v => setRoles(x => (v ? [...x, r] : x.filter(y => y !== r)))} />
        ))}
      </div>
      <div className="flex gap-2"><Btn size="sm" variant="primary" disabled={!roles.length} onClick={() => onSave(roles)}>Save roles</Btn><Btn size="sm" onClick={onCancel}>Cancel</Btn></div>
    </div>
  );
}
