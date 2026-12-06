import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useShell } from '../context';
import { useWorkspace } from '../workspace';
import { Btn, Chip, Field, Note, PageHeader, Panel, Tabs } from '../ui';
import { inputClass } from '../lib';
import { fmtDateTime, useLoad } from './api';
import { Loaded, useAction } from './parts';
import { track } from '../../lib/analytics';
import {
  SEVERITIES, TYPES, addToSupportRequest, answerSupportRequest, guessModule, incidentReportsDue, lastScreen, listModules,
  mySupportRequests, postIncident, publishIncidentReport, statusOverview, submitSupportRequest, supportQueue, supportTagSummary,
  updateIncident, type IncidentSeverity, type MyRequest, type QueueItem, type Severity, type SupportType,
} from './supportApi';

/* ------------------------- Customer and supplier side ------------------------- */

const STATUS_TONE = { open: 'warn', answered: 'good', closed: 'neutral' } as const;

/** The in-app contact form: every request is tagged with module, type and severity. */
export function ContactSupport() {
  const ws = useWorkspace();
  const { toast } = useShell();
  const tenant = ws?.workspace.id ?? null;
  const screen = lastScreen();
  const modules = useLoad(listModules, []);
  const mine = useLoad(mySupportRequests, []);
  const [module, setModule] = useState(() => guessModule(screen));
  const [type, setType] = useState<SupportType>('bug');
  const [severity, setSeverity] = useState<Severity>('S3');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sent, setSent] = useState<{ ref: string; due: string } | null>(null);
  const act = useAction(toast);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      const r = await submitSupportRequest({ tenant, module, type, severity, subject: subject.trim(), body: body.trim(), screen });
      track('support_contact_opened', tenant ?? undefined);
      setSent({ ref: r.ref, due: r.response_due });
      setSubject(''); setBody('');
      await mine.reload();
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <h2 className="text-[16px] font-semibold">Contact support</h2>
        <p className="mt-1 text-[14px] text-gv-fg2">We answer 09:00 to 17:30 UK time, Monday to Friday, excluding bank holidays.</p>
        {sent && (
          <Note tone="good" className="mt-3">
            Sent as <b>{sent.ref}</b>. We will reply by {fmtDateTime(sent.due)}, and email you when we do.
          </Note>
        )}
        <form onSubmit={submit} className="mt-3 flex flex-col gap-3">
          <Field label="What is it about?">
            <select className={inputClass} value={module} onChange={e => setModule(e.target.value)}>
              {(modules.data ?? [{ code: module, name: 'Loading…' }]).map(m => <option key={m.code} value={m.code}>{m.name}</option>)}
            </select>
          </Field>
          <Field label="Kind of request">
            <select className={inputClass} value={type} onChange={e => setType(e.target.value as SupportType)}>
              {TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
          <fieldset>
            <legend className="mb-1 text-[13.5px] font-medium">How urgent?</legend>
            <div className="flex flex-col gap-1.5">
              {SEVERITIES.map(s => (
                <label key={s.value} className="flex items-start gap-2 text-[13.5px]">
                  <input type="radio" name="severity" value={s.value} checked={severity === s.value} onChange={() => setSeverity(s.value)} className="mt-1" />
                  <span><b>{s.label}.</b> <span className="text-gv-fg2">{s.hint}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Subject">
            <input className={inputClass} value={subject} onChange={e => setSubject(e.target.value)} maxLength={200} required minLength={3} />
          </Field>
          <Field label="What happened, and what did you expect?">
            <textarea className={inputClass} rows={4} value={body} onChange={e => setBody(e.target.value)} maxLength={8000} required />
          </Field>
          {act.error && <Note tone="bad" icon="warn">{act.error}</Note>}
          <Btn type="submit" variant="primary" disabled={act.busy || subject.trim().length < 3 || !body.trim()}>
            {act.busy ? 'Sending…' : 'Send to support'}
          </Btn>
          <p className="text-[12.5px] text-gv-fg3">
            Support staff see your records only if your org admin grants a support session under Settings, Privacy.
            You can also email <a className="underline" href="mailto:support@collabov.com">support@collabov.com</a>.
            Service problems affecting everyone are posted on the <Link className="underline" to="/status">status page</Link>.
          </p>
        </form>
      </Panel>
      <Loaded data={mine.data} error={mine.error} reload={mine.reload}>
        {list => list.length > 0 && (
          <Panel>
            <h2 className="text-[15px] font-semibold">Your requests</h2>
            <ul className="mt-2 flex flex-col gap-2">{list.map(r => <MyRequestRow key={r.id} r={r} onChanged={mine.reload} />)}</ul>
          </Panel>
        )}
      </Loaded>
    </div>
  );
}

function MyRequestRow({ r, onChanged }: { r: MyRequest; onChanged: () => void }) {
  const { toast } = useShell();
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState('');
  const act = useAction(toast);
  return (
    <li className="rounded-[10px] border-[0.5px] border-gv-line p-2.5 text-[13.5px]">
      <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="min-w-0 flex-1 truncate"><b>{r.ref}</b> {r.subject}</span>
        <Chip tone={STATUS_TONE[r.status]}>{r.status}</Chip>
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          <p className="text-gv-fg3">Sent {fmtDateTime(r.created_at)} · {r.first_response_at ? `answered ${fmtDateTime(r.first_response_at)}` : `reply due ${fmtDateTime(r.response_due)}`}</p>
          {r.replies.map((x, i) => (
            <p key={i} className={x.from_staff ? 'rounded-lg bg-gv-sunk p-2' : 'p-2'}><b>{x.from_staff ? 'Collabov support' : 'You'}:</b> {x.body}</p>
          ))}
          <label className="sr-only" htmlFor={`more-${r.id}`}>Add to this request</label>
          <textarea id={`more-${r.id}`} className={inputClass} rows={2} placeholder="Add more detail" value={more} onChange={e => setMore(e.target.value)} />
          {act.error && <Note tone="bad" icon="warn">{act.error}</Note>}
          <Btn size="sm" type="button" disabled={act.busy || !more.trim()}
            onClick={() => void act.run(async () => { await addToSupportRequest(r.id, more.trim()); setMore(''); onChanged(); }, 'Added to your request')}>
            Add to request
          </Btn>
        </div>
      )}
    </li>
  );
}

/* ------------------------------- Collabov staff ------------------------------- */

type DeskTab = 'requests' | 'tags' | 'incidents';

export function SupportDeskPage() {
  const [tab, setTab] = useState<DeskTab>('requests');
  return (
    <>
      <PageHeader title="Support desk and status" sub="Customer and supplier requests by response target, the weekly tag review, and incident communication." />
      <Tabs id="desk" value={tab} onChange={setTab} items={[['requests', 'Requests'], ['tags', 'Weekly tags'], ['incidents', 'Incidents and status page']]} />
      {tab === 'requests' && <RequestsTab />}
      {tab === 'tags' && <TagsTab />}
      {tab === 'incidents' && <IncidentsTab />}
    </>
  );
}

function RequestsTab() {
  const [status, setStatus] = useState<'open' | 'answered' | 'closed'>('open');
  const q = useLoad(() => supportQueue(status), [status]);
  return (
    <div className="flex flex-col gap-3">
      <Field label="Show">
        <select className={inputClass} value={status} onChange={e => setStatus(e.target.value as typeof status)}>
          <option value="open">Waiting for us</option><option value="answered">Answered</option><option value="closed">Closed</option>
        </select>
      </Field>
      <Loaded data={q.data} error={q.error} reload={q.reload} empty={d => d.length === 0 && 'Nothing here.'}>
        {list => <div className="flex flex-col gap-2">{list.map(t => <QueueRow key={t.id} t={t} onChanged={q.reload} />)}</div>}
      </Loaded>
    </div>
  );
}

function QueueRow({ t, onChanged }: { t: QueueItem; onChanged: () => void }) {
  const { toast } = useShell();
  const modules = useLoad(listModules, []);
  const [reply, setReply] = useState('');
  const [module, setModule] = useState(t.module);
  const [type, setType] = useState<SupportType>(t.type);
  const act = useAction(toast);
  const send = (close: boolean) => void act.run(async () => {
    await answerSupportRequest(t.id, reply.trim(), close, module, type);
    setReply('');
    onChanged();
  }, close ? 'Answered and closed' : 'Answer sent');
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-2">
        <b>{t.ref}</b>
        <Chip tone={t.severity === 'S1' || t.severity === 'S2' ? 'bad' : 'neutral'}>{t.severity}</Chip>
        <Chip>{t.module} {t.module_name}</Chip>
        <Chip>{t.type}</Chip>
        {t.overdue && <Chip tone="bad">overdue</Chip>}
        <span className="ml-auto text-[13px] text-gv-fg3">due {fmtDateTime(t.response_due)}</span>
      </div>
      <h3 className="mt-2 text-[15px] font-semibold">{t.subject}</h3>
      <p className="text-[13px] text-gv-fg3">{t.email} · {t.organisation ?? 'no workspace'} · {t.screen || 'no screen'} · {fmtDateTime(t.created_at)}</p>
      <p className="mt-2 whitespace-pre-wrap text-[14px]">{t.body}</p>
      {t.replies.map((x, i) => <p key={i} className="mt-1.5 rounded-lg bg-gv-sunk p-2 text-[13.5px]"><b>{x.from_staff ? 'Support' : 'Customer'}:</b> {x.body}</p>)}
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Field label="Module tag">
          <select className={inputClass} value={module} onChange={e => setModule(e.target.value)}>
            {(modules.data ?? [{ code: module, name: t.module_name }]).map(m => <option key={m.code} value={m.code}>{m.code} {m.name}</option>)}
          </select>
        </Field>
        <Field label="Type tag">
          <select className={inputClass} value={type} onChange={e => setType(e.target.value as SupportType)}>
            {TYPES.map(x => <option key={x.value} value={x.value}>{x.value}</option>)}
          </select>
        </Field>
      </div>
      <label className="sr-only" htmlFor={`reply-${t.id}`}>Answer</label>
      <textarea id={`reply-${t.id}`} className={`${inputClass} mt-2`} rows={3} placeholder="Answer (emailed to the person)" value={reply} onChange={e => setReply(e.target.value)} />
      {act.error && <Note tone="bad" icon="warn">{act.error}</Note>}
      <div className="mt-2 flex gap-2">
        <Btn size="sm" variant="primary" type="button" disabled={act.busy || !reply.trim()} onClick={() => send(false)}>Send answer</Btn>
        <Btn size="sm" type="button" disabled={act.busy || !reply.trim()} onClick={() => send(true)}>Send and close</Btn>
      </div>
    </Panel>
  );
}

function TagsTab() {
  const [days, setDays] = useState(7);
  const s = useLoad(() => supportTagSummary(days), [days]);
  return (
    <div className="flex flex-col gap-3">
      <Field label="Period">
        <select className={inputClass} value={days} onChange={e => setDays(Number(e.target.value))}>
          <option value={7}>Last 7 days (weekly review)</option><option value={30}>Last 30 days (monthly pilot summary)</option>
        </select>
      </Field>
      <Loaded data={s.data} error={s.error} reload={s.reload} empty={d => d.length === 0 && 'No requests in this period.'}>
        {rows => (
          <Panel pad={false}>
            <table className="w-full text-[14px]">
              <thead><tr className="text-left text-gv-fg3"><th className="p-2.5">Module</th><th className="p-2.5">Type</th><th className="p-2.5 text-right">Requests</th><th className="p-2.5 text-right">Open</th><th className="p-2.5 text-right">Met target</th></tr></thead>
              <tbody>{rows.map(r => (
                <tr key={`${r.module}-${r.type}`} className="border-t-[0.5px] border-gv-line">
                  <td className="p-2.5">{r.module} {r.module_name}</td><td className="p-2.5">{r.type}</td>
                  <td className="p-2.5 text-right">{r.requests}</td><td className="p-2.5 text-right">{r.open}</td><td className="p-2.5 text-right">{r.met_target}</td>
                </tr>
              ))}</tbody>
            </table>
          </Panel>
        )}
      </Loaded>
    </div>
  );
}

const SEV_HINT: Record<IncidentSeverity, string> = {
  critical: 'Service down or data exposed. Status page within 30 minutes; every org admin is emailed now and on each update (every 2 hours).',
  major: 'A core feature unavailable (import, approvals). Status page within 1 hour; org admins are emailed.',
  minor: 'One non-core feature degraded. Status page within 4 hours; no email.',
  maintenance: 'Planned work, announced at least 5 business days ahead, outside 07:00 to 19:00 UK time. Org admins are emailed.',
};

function IncidentsTab() {
  const { toast } = useShell();
  const status = useLoad(statusOverview, []);
  const due = useLoad(incidentReportsDue, []);
  const [severity, setSeverity] = useState<IncidentSeverity>('major');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [components, setComponents] = useState('');
  const [when, setWhen] = useState('');
  const act = useAction(toast);
  const post = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      await postIncident(severity, title.trim(), message.trim(), components.split(',').map(c => c.trim()).filter(Boolean),
        severity === 'maintenance' && when ? new Date(when).toISOString() : null);
      setTitle(''); setMessage(''); setComponents(''); setWhen('');
      await status.reload();
    }, 'Posted to the status page');
  };
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex flex-col gap-3">
        <Loaded data={due.data} error={due.error} reload={due.reload}>
          {list => list.length > 0 && (
            <Note tone="warn" icon="warn">
              Written reports due: {list.map(r => `${r.title} (by ${fmtDateTime(r.report_due)}${r.overdue ? ', overdue' : ''})`).join('; ')}.
            </Note>
          )}
        </Loaded>
        <Loaded data={status.data} error={status.error} reload={status.reload}>
          {s => (
            <>
              <h2 className="mx-1 text-[15px] font-semibold">Open incidents</h2>
              {s.active.length === 0 && <Note>No open incidents. The status page shows all systems normal.</Note>}
              {s.active.map(i => <ActiveIncident key={i.id} id={i.id} title={i.title} severity={i.severity} status={i.status ?? ''} onChanged={() => { void status.reload(); void due.reload(); }} />)}
              <h2 className="mx-1 mt-2 text-[15px] font-semibold">Resolved in the last 30 days</h2>
              {s.recent.length === 0 && <Note>None.</Note>}
              {s.recent.map(i => <ResolvedIncident key={i.id} id={i.id} title={i.title} reportUrl={i.report_url ?? null} onChanged={() => { void status.reload(); void due.reload(); }} />)}
            </>
          )}
        </Loaded>
      </div>
      <Panel>
        <h2 className="text-[16px] font-semibold">Post an incident</h2>
        <form onSubmit={post} className="mt-2 flex flex-col gap-2.5">
          <Field label="Severity">
            <select className={inputClass} value={severity} onChange={e => setSeverity(e.target.value as IncidentSeverity)}>
              <option value="critical">Critical</option><option value="major">Major</option><option value="minor">Minor</option><option value="maintenance">Planned maintenance</option>
            </select>
          </Field>
          <p className="text-[12.5px] text-gv-fg3">{SEV_HINT[severity]}</p>
          <Field label="Title"><input className={inputClass} value={title} onChange={e => setTitle(e.target.value)} required minLength={3} /></Field>
          <Field label="Affected (comma separated)"><input className={inputClass} value={components} onChange={e => setComponents(e.target.value)} placeholder="Sign-in, Contract import" /></Field>
          {severity === 'maintenance' && <Field label="Starts at"><input type="datetime-local" className={inputClass} value={when} onChange={e => setWhen(e.target.value)} required /></Field>}
          <Field label="First update"><textarea className={inputClass} rows={3} value={message} onChange={e => setMessage(e.target.value)} required /></Field>
          {act.error && <Note tone="bad" icon="warn">{act.error}</Note>}
          <Btn type="submit" variant="primary" disabled={act.busy}>Post to status page</Btn>
          <Link to="/status" className="text-[13px] text-gv-accent underline">Open the public status page</Link>
        </form>
      </Panel>
    </div>
  );
}

function ActiveIncident({ id, title, severity, status, onChanged }: { id: string; title: string; severity: string; status: string; onChanged: () => void }) {
  const { toast } = useShell();
  const [next, setNext] = useState(status === 'investigating' ? 'identified' : status === 'identified' ? 'monitoring' : 'resolved');
  const [msg, setMsg] = useState('');
  const act = useAction(toast);
  return (
    <Panel>
      <div className="flex items-center gap-2"><Chip tone={severity === 'critical' || severity === 'major' ? 'bad' : 'warn'}>{severity}</Chip><b className="flex-1">{title}</b><Chip>{status}</Chip></div>
      <div className="mt-2 grid gap-2 sm:grid-cols-[160px_minmax(0,1fr)]">
        <label className="sr-only" htmlFor={`st-${id}`}>New status</label>
        <select id={`st-${id}`} className={inputClass} value={next} onChange={e => setNext(e.target.value)}>
          <option value="investigating">Investigating</option><option value="identified">Identified</option><option value="monitoring">Monitoring</option><option value="resolved">Resolved</option>
        </select>
        <label className="sr-only" htmlFor={`msg-${id}`}>Update</label>
        <input id={`msg-${id}`} className={inputClass} placeholder="What has changed" value={msg} onChange={e => setMsg(e.target.value)} />
      </div>
      {act.error && <Note tone="bad" icon="warn">{act.error}</Note>}
      <Btn size="sm" className="mt-2" type="button" disabled={act.busy || !msg.trim()}
        onClick={() => void act.run(async () => { await updateIncident(id, next, msg.trim()); setMsg(''); onChanged(); }, 'Status page updated')}>Post update</Btn>
    </Panel>
  );
}

function ResolvedIncident({ id, title, reportUrl, onChanged }: { id: string; title: string; reportUrl: string | null; onChanged: () => void }) {
  const { toast } = useShell();
  const [url, setUrl] = useState('');
  const act = useAction(toast);
  return (
    <Panel>
      <b>{title}</b>
      {reportUrl
        ? <p className="mt-1 text-[13.5px]">Report: <a className="text-gv-accent underline" href={reportUrl} target="_blank" rel="noreferrer">{reportUrl}</a></p>
        : (
          <div className="mt-2 flex gap-2">
            <label className="sr-only" htmlFor={`rep-${id}`}>Report link</label>
            <input id={`rep-${id}`} className={inputClass} placeholder="https:// link to the written report" value={url} onChange={e => setUrl(e.target.value)} />
            <Btn size="sm" type="button" disabled={act.busy || !url.startsWith('https://')}
              onClick={() => void act.run(async () => { await publishIncidentReport(id, url.trim()); onChanged(); }, 'Report sent to org admins')}>Send report</Btn>
          </div>
        )}
      {act.error && <Note tone="bad" icon="warn">{act.error}</Note>}
    </Panel>
  );
}
