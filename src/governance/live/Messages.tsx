import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Lock, MessageSquarePlus, Send, Users } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, Field, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, textareaClass } from '../lib';
import { ago, fmtDate, useLoad, useMembers } from './api';
import { listEngagements } from './suppliersApi';
import {
  THREAD_KIND, getThread, inboxThreads, postMessage, recordThreads, startThread, threadMessages, threadPeople, threadRecipients,
  type InboxThread, type ThreadKind, type ThreadPerson,
} from './opsApi';
import { ErrorLine, Loaded, useAction } from './parts';

/* P1.21 Communications: talk in context, on the record. */

const ENTITY_LABEL: Record<string, string> = {
  exception: 'Exception', obligation: 'Obligation', work_item: 'Work item', change: 'Change', invoice: 'Invoice', dispute: 'Dispute',
  engagement: 'Engagement', supplier: 'Supplier', demand: 'Demand',
};
export function recordLink(entity: string | null, id: string | null, supplierSide = false): string | null {
  if (!entity || !id) return null;
  if (supplierSide) return entity === 'engagement' ? `/app/customers/engagements/${id}` : null;
  return ({ exception: `/app/exceptions/${id}`, engagement: `/app/engagements/${id}`, supplier: `/app/suppliers/${id}`, demand: `/app/demands/${id}` } as Record<string, string>)[entity] ?? null;
}

export default function Messages() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const supplierSide = ws.workspace.kind === 'supplier';
  const list = useLoad(() => inboxThreads(tenant), [tenant]);
  const [view, setView] = useState<'all' | 'records' | 'internal' | 'people'>('all');
  const shown = (list.data ?? []).filter(t => view === 'all' || (view === 'records' ? t.kind === 'operational' : view === 'internal' ? t.kind === 'internal' : t.kind === 'direct' || t.kind === 'group'));
  const tabs: ['all' | 'records' | 'internal' | 'people', string][] = supplierSide
    ? [['all', 'All'], ['records', 'On records'], ['people', 'Direct and group']]
    : [['all', 'All'], ['records', 'On records'], ['internal', 'Internal notes'], ['people', 'Direct and group']];
  return (
    <>
      <PageHeader title="Messages" sub={supplierSide ? 'Conversations with your customers, on the record.' : 'Talk with suppliers and colleagues in context. Internal notes are never shown to suppliers.'}
                  aside={<Link to="/app/messages/new"><Btn variant="primary" icon={<MessageSquarePlus />}>New message</Btn></Link>} />
      <div className="mb-3"><Tabs id="msg-view" value={view} onChange={setView} items={tabs} /></div>
      <Loaded {...list} empty={l => l.length === 0 && 'No conversations yet. Start one from a record, such as an exception, or with New message.'}>
        {() => (
          <Panel pad={false}>
            {shown.length === 0 && <p className="p-4 text-gv-fg3">Nothing here.</p>}
            {shown.map(t => <ThreadRow key={t.id} t={t} supplierSide={supplierSide} />)}
          </Panel>
        )}
      </Loaded>
      <p className="mt-3 text-[13px] text-gv-fg3">Email notifications come as digests. Replies sent by email are not captured; reply in Collabov.</p>
    </>
  );
}

function ThreadRow({ t, supplierSide }: { t: InboxThread; supplierSide: boolean }) {
  return (
    <Link to={`/app/messages/${t.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 transition-colors last:border-b-0 hover:bg-gv-sunk">
      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          {t.kind === 'internal' && <Lock className="h-3.5 w-3.5 text-gv-fg3" aria-label="Internal" />}
          <b className="truncate">{t.title}</b>
        </span>
        <span className="block truncate text-[13.5px] text-gv-fg3">
          {supplierSide ? `${t.customer} · ` : ''}{THREAD_KIND[t.kind]}{t.entity ? ` · ${ENTITY_LABEL[t.entity] ?? t.entity}` : ''}{t.engagement ? ` · ${t.engagement}` : ''}
        </span>
        {t.last_body && <span className="block truncate text-[14px] text-gv-fg2">{t.last_author}: {t.last_body}</span>}
      </span>
      <span className="text-right text-[13px] text-gv-fg3">{ago(t.last_message_at)}<span className="block">{t.messages} message{t.messages === 1 ? '' : 's'}</span></span>
    </Link>
  );
}

/** Composer with @mentions and a preview of who will see the message. */
function Composer({ threadId, people, onSent }: { threadId: string; people: ThreadPerson[]; onSent: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const [body, setBody] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ name: string; side: string }[] | null>(null);
  const others = people.filter(p => p.user_id !== ws.userId);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    if (!preview) { setPreview(await threadRecipients(threadId).catch(() => [])); return; }
    const ok = await act.run(() => postMessage(threadId, body, mentions), 'Sent');
    if (ok) { setBody(''); setMentions([]); setPreview(null); onSent(); }
  };
  return (
    <form onSubmit={e => void send(e)} className="mt-3 flex flex-col gap-2">
      <label htmlFor="msg-body" className="sr-only">Message</label>
      <textarea id="msg-body" className={textareaClass} rows={3} value={body} onChange={e => { setBody(e.target.value); setPreview(null); }} placeholder="Write a message" />
      {others.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[13.5px]">
          <span className="text-gv-fg3">Mention:</span>
          {others.map(p => {
            const on = mentions.includes(p.user_id);
            return (
              <button key={p.user_id} type="button" aria-pressed={on}
                      onClick={() => { setMentions(m => on ? m.filter(x => x !== p.user_id) : [...m, p.user_id]); setPreview(null); }}
                      className={cx('rounded-full border-[0.5px] px-2.5 py-0.5', on ? 'border-gv-accent bg-gv-accent-soft text-gv-accent' : 'border-gv-line hover:bg-gv-sunk')}>
                @{p.name}{p.side === 'supplier' && ws.workspace.kind !== 'supplier' ? ' (supplier)' : ''}
              </button>
            );
          })}
        </div>
      )}
      {preview && (
        <Note icon="mail">
          {preview.length === 0 ? 'Only you will see this.' : <>Will be seen by {preview.map(p => `${p.name}${p.side === 'supplier' ? ' (supplier)' : ''}`).join(', ')}.</>}
          {mentions.length > 0 && ' People you mention get a task.'} Press Send again to confirm.
        </Note>
      )}
      <div className="flex justify-end"><Btn type="submit" variant="primary" icon={<Send />} disabled={!body.trim()}>{preview ? 'Send' : 'Review and send'}</Btn></div>
      <ErrorLine error={act.error} />
    </form>
  );
}

export function ThreadView() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const supplierSide = ws.workspace.kind === 'supplier';
  const data = useLoad(async () => {
    const [thread, messages, people] = await Promise.all([getThread(id), threadMessages(id), threadPeople(id)]);
    return { thread, messages, people };
  }, [id]);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => { bottom.current?.scrollIntoView?.({ block: 'end' }); }, [data.data?.messages.length]);
  return (
    <Loaded {...data}>
      {({ thread, messages, people }) => {
        const link = recordLink(thread.entity, thread.entity_id, supplierSide);
        return (
          <>
            <PageHeader eyebrow={<>{thread.ref} · {THREAD_KIND[thread.kind]}{thread.entity ? <> · {link ? <Link className="text-gv-accent hover:underline" to={link}>{ENTITY_LABEL[thread.entity]}</Link> : ENTITY_LABEL[thread.entity]}</> : null}</>}
                        title={thread.title} />
            {thread.kind === 'internal' && <Note icon="shield" className="mb-3">Internal note. Suppliers never see it, and nothing tells them it exists.</Note>}
            <Panel>
              <ol className="flex flex-col gap-3">
                {messages.map(m => (
                  <li key={m.id} id={m.id} className={cx('max-w-[85%] rounded-xl px-3.5 py-2.5', m.mine ? 'self-end bg-gv-accent-soft' : 'self-start bg-gv-sunk')}>
                    <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-gv-fg3">
                      <b className="text-gv-fg2">{m.mine ? 'You' : m.author_name}</b>
                      {m.author_side === 'supplier' && !supplierSide && <Chip tone="neutral" dot={false}>Supplier</Chip>}
                      {m.author_side === 'customer' && supplierSide && <Chip tone="neutral" dot={false}>Customer</Chip>}
                      {m.ai_drafted && <Chip tone="ai" dot={false}>AI draft, sent by a person</Chip>}
                      <span>{fmtDate(m.created_at)} {new Date(m.created_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <p className="whitespace-pre-wrap text-[15px]">{m.body}</p>
                  </li>
                ))}
              </ol>
              <div ref={bottom} />
              <Composer threadId={thread.id} people={people} onSent={data.reload} />
            </Panel>
          </>
        );
      }}
    </Loaded>
  );
}

export function NewThread() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const supplierSide = ws.workspace.kind === 'supplier';
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { members } = useMembers(tenant);
  const engagements = useLoad(() => (supplierSide ? Promise.resolve([]) : listEngagements(tenant)), [tenant, supplierSide]);
  const entity = params.get('entity');
  const entityId = params.get('id');
  const [kind, setKind] = useState<ThreadKind>((params.get('kind') as ThreadKind) || (entity ? 'operational' : supplierSide ? 'operational' : 'direct'));
  const [title, setTitle] = useState(params.get('title') ?? '');
  const [engagement, setEngagement] = useState(params.get('engagement') ?? '');
  const [people, setPeople] = useState<string[]>([]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const customerTenant = supplierSide ? params.get('tenant') ?? '' : tenant;
  const kinds = useMemo<[ThreadKind, string][]>(() => supplierSide
    ? [['operational', 'About the engagement']]
    : entity ? [['operational', 'With the supplier'], ['internal', 'Internal note']]
      : [['direct', 'Direct'], ['group', 'Group'], ['operational', 'About an engagement'], ['internal', 'Internal note']], [supplierSide, entity]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const id = await startThread({ tenant: customerTenant, kind, title, body, entity, entityId, engagement: engagement || null, participants: people });
      navigate(`/app/messages/${id}`, { replace: true });
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not start the conversation'); } finally { setBusy(false); }
  };
  const others = members.filter(m => m.user_id !== ws.userId);
  return (
    <>
      <PageHeader eyebrow="Messages" title="New message" sub={entity ? `About this ${ENTITY_LABEL[entity]?.toLowerCase() ?? 'record'}; it appears on the record's timeline.` : undefined} />
      <Panel>
        <form onSubmit={e => void submit(e)} className="flex flex-col gap-3">
          {kinds.length > 1 && <Tabs id="thread-kind" value={kind} onChange={setKind} items={kinds} />}
          {kind === 'internal' && <Note icon="shield">Only people in your organisation see internal notes. The supplier never sees them or any sign of them.</Note>}
          {kind === 'operational' && !supplierSide && !entity && (
            <Field label="Engagement">
              <select className={inputClass} required value={engagement} onChange={e => setEngagement(e.target.value)}>
                <option value="">Choose an engagement</option>
                {(engagements.data ?? []).map(g => <option key={g.id} value={g.id}>{g.ref} {g.title}</option>)}
              </select>
            </Field>
          )}
          {(kind === 'direct' || kind === 'group') && (
            <fieldset>
              <legend className="mb-1 text-[13.5px] font-medium text-gv-fg2"><Users className="mr-1 inline h-4 w-4" aria-hidden />{kind === 'direct' ? 'Who (one person)' : 'Who'}</legend>
              <div className="flex flex-wrap gap-1.5">
                {others.map(m => {
                  const on = people.includes(m.user_id);
                  return (
                    <button key={m.user_id} type="button" aria-pressed={on}
                            onClick={() => setPeople(p => kind === 'direct' ? (on ? [] : [m.user_id]) : on ? p.filter(x => x !== m.user_id) : [...p, m.user_id])}
                            className={cx('rounded-full border-[0.5px] px-2.5 py-1 text-[14px]', on ? 'border-gv-accent bg-gv-accent-soft text-gv-accent' : 'border-gv-line hover:bg-gv-sunk')}>
                      {m.full_name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
          <Field label="Subject"><input className={inputClass} required minLength={2} maxLength={200} value={title} onChange={e => setTitle(e.target.value)} /></Field>
          <Field label="Message"><textarea className={textareaClass} required rows={4} value={body} onChange={e => setBody(e.target.value)} /></Field>
          <p className="text-[13px] text-gv-fg3">
            {kind === 'internal' ? 'Seen by everyone in your organisation.' : kind === 'operational' ? (supplierSide ? 'Seen by the customer and your colleagues on this engagement.' : 'Seen by your organisation and the supplier on this engagement, if they use Collabov.')
              : 'Seen only by the people you choose.'}
          </p>
          <div className="flex justify-end gap-2">
            <Btn onClick={() => navigate(-1)}>Cancel</Btn>
            <Btn type="submit" variant="primary" icon={<Send />} disabled={busy || (kind === 'direct' && people.length !== 1)}>Send</Btn>
          </div>
          <ErrorLine error={error} />
        </form>
      </Panel>
    </>
  );
}

/** Discussion threads on a record's timeline (M25-R02). */
export function RecordThreads({ entity, id, title, sharedWithSupplier }: { entity: string; id: string; title: string; sharedWithSupplier?: boolean }) {
  const ws = useWorkspace()!;
  const list = useLoad(() => recordThreads(entity, id), [entity, id]);
  const supplierSide = ws.workspace.kind === 'supplier';
  const q = (kind: string) => `/app/messages/new?entity=${entity}&id=${id}&kind=${kind}&title=${encodeURIComponent(title)}`;
  return (
    <Panel>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-[15.5px] font-semibold">Discussion</h2>
        {!supplierSide && <Link to={q('internal')}><Btn size="sm" icon={<Lock />}>Internal note</Btn></Link>}
        {(supplierSide || sharedWithSupplier) && <Link to={q('operational')}><Btn size="sm" icon={<MessageSquarePlus />}>{supplierSide ? 'Message the customer' : 'Discuss with supplier'}</Btn></Link>}
        {!supplierSide && !sharedWithSupplier && <Link to={q('operational')}><Btn size="sm" icon={<MessageSquarePlus />}>Discuss</Btn></Link>}
      </div>
      {(list.data ?? []).length === 0 && <p className="text-[14px] text-gv-fg3">No discussion yet.</p>}
      {(list.data ?? []).map(t => (
        <Link key={t.id} to={`/app/messages/${t.id}`} className="flex items-center gap-2 border-t-[0.5px] border-gv-line py-2 hover:text-gv-accent">
          {t.kind === 'internal' && <Lock className="h-3.5 w-3.5 text-gv-fg3" aria-label="Internal" />}
          <span className="min-w-0 flex-1 truncate">{t.title}</span>
          <span className="text-[13px] text-gv-fg3">{ago(t.last_message_at)}</span>
        </Link>
      ))}
    </Panel>
  );
}
