import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, Upload } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, td, th } from '../lib';
import { ago, fmtDate, useLoad } from './api';
import {
  CONNECTOR, SUPPLIER_TEMPLATE, addConnector, aiBudget, askContracts, importSuppliers, listConnectorJobs, listConnectors, listSkills, listToolCalls,
  parseCsv, resolveConnectorJob, searchDocuments, setAiSummary, setConnectorStatus, type Citation, type Connector, type ConnectorKind,
} from './intakeApi';
import { ErrorLine, Loaded, useAction } from './parts';
import { connectWithProvider } from './connectorsApi';

/* P1.20 connectors and P1.19 AI controls, for org admins. */

const STATUS_TONE: Record<Connector['status'], 'neutral' | 'good' | 'warn' | 'bad'> = {
  selected: 'neutral', authorised: 'neutral', active: 'good', degraded: 'warn', paused: 'neutral', revoked: 'bad',
};
const NEXT: Record<Connector['status'], [Connector['status'], string][]> = {
  selected: [['authorised', 'Authorise'], ['revoked', 'Remove']],
  authorised: [['active', 'Activate'], ['paused', 'Pause'], ['revoked', 'Revoke']],
  active: [['paused', 'Pause'], ['revoked', 'Revoke']],
  degraded: [['active', 'Retry now'], ['paused', 'Pause'], ['revoked', 'Revoke']],
  paused: [['active', 'Resume'], ['revoked', 'Revoke']],
  revoked: [],
};

const OAUTH: ConnectorKind[] = ['jira', 'docusign'];
const OAUTH_ERRORS: Record<string, string> = {
  expired: 'The connection request expired. Start again.',
  access_denied: 'Consent was not given, so nothing was connected.',
  denied: 'Consent was not given, so nothing was connected.',
  no_jira_site: 'That Atlassian account has no Jira site Collabov can read.',
  no_docusign_account: 'That DocuSign login has no account Collabov can use.',
  exchange_failed: 'The provider did not complete the connection. Try again.',
};

export function Connectors() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => ({ list: await listConnectors(tenant), jobs: await listConnectorJobs(tenant) }), [tenant]);
  const isAdmin = ws.hasRole('org_admin');
  const [params] = useSearchParams();
  const connected = params.get('connected');
  const oauthError = params.get('error');
  return (
    <>
      <PageHeader eyebrow="Settings" title="Connectors" sub="Connectors add evidence and convenience; nothing in Collabov depends on them. Only an org admin authorises one." />
      <Loaded {...data}>
        {({ list, jobs }) => (
          <div className="flex flex-col gap-3.5">
            {connected && <Note tone="good">{CONNECTOR[connected as ConnectorKind]?.name ?? connected} is connected.</Note>}
            {oauthError && <Note tone="bad" icon="warn">{OAUTH_ERRORS[oauthError] ?? 'Connecting did not finish. Try again.'}</Note>}
            <div className="grid gap-3 md:grid-cols-2">
              {(Object.keys(CONNECTOR) as ConnectorKind[]).map(kind => {
                const c = list.find(x => x.kind === kind);
                return (
                  <Panel key={kind}>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <h2 className="text-[15.5px] font-semibold">{CONNECTOR[kind].name}</h2>
                        <p className="text-[14px] text-gv-fg2">{CONNECTOR[kind].does}</p>
                      </div>
                      {c && <Chip tone={STATUS_TONE[c.status]}>{c.status[0].toUpperCase() + c.status.slice(1)}</Chip>}
                    </div>
                    {c && (
                      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13.5px]">
                        <dt className="text-gv-fg3">Scopes</dt><dd>{c.scopes.join(', ')}</dd>
                        <dt className="text-gv-fg3">Last success</dt><dd>{c.last_success_at ? ago(c.last_success_at) : 'Never'}</dd>
                        {c.last_error && <><dt className="text-gv-fg3">Last error</dt><dd className="text-gv-bad">{c.last_error} · {ago(c.last_error_at!)}</dd></>}
                        {c.consecutive_failures > 0 && <><dt className="text-gv-fg3">Failures in a row</dt><dd>{c.consecutive_failures}</dd></>}
                      </dl>
                    )}
                    {c?.status === 'revoked' && <Note className="mt-2">Revoked. Earlier records from this source stay, marked “source no longer accessible”.</Note>}
                    {c?.mapping_review && <Note tone="warn" className="mt-2">The source changed its fields. Review the mapping; nothing is re-mapped silently.</Note>}
                    {c && OAUTH.includes(kind) && c.status !== 'revoked' && !!(c.config?.site_name || c.config?.account_name) && (
                      <p className="mt-1 text-[13.5px] text-gv-fg3">Connected to {String(c.config.site_name ?? c.config.account_name)}</p>
                    )}
                    {(kind === 'entra_id' || kind === 'okta') && (
                      <p className="mt-2 text-[14px]"><Link className="text-gv-accent underline" to="/app/settings/sign-in">Set up single sign-on and provisioning</Link></p>
                    )}
                    {isAdmin && OAUTH.includes(kind) && (!c || ['selected', 'authorised', 'revoked'].includes(c.status)) && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Btn size="sm" variant="primary" disabled={act.busy}
                             onClick={() => void act.run(() => connectWithProvider(tenant, kind as 'jira' | 'docusign'))}>
                          {c?.status === 'revoked' ? 'Connect again' : `Connect ${CONNECTOR[kind].name}`}
                        </Btn>
                      </div>
                    )}
                    {isAdmin && kind !== 'entra_id' && kind !== 'okta' && !(OAUTH.includes(kind) && (!c || ['selected', 'authorised', 'revoked'].includes(c.status))) && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {!c && <Btn size="sm" variant="primary" onClick={() => void act.run(() => addConnector(tenant, kind), 'Selected').then(() => data.reload())}>Set up</Btn>}
                        {c && NEXT[c.status].map(([to, label]) => (
                          <Btn key={to} size="sm" variant={to === 'revoked' ? 'danger' : to === 'active' || to === 'authorised' ? 'primary' : 'default'}
                               onClick={() => void act.run(() => setConnectorStatus(c.id, to), label).then(() => data.reload())}>{label}</Btn>
                        ))}
                      </div>
                    )}
                  </Panel>
                );
              })}
            </div>
            {jobs.length > 0 && (
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Work waiting on connectors</h2>
                {jobs.map(j => (
                  <div key={j.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                    <span className="min-w-0 flex-1">{j.action.replace(/_/g, ' ')} <span className="text-[13px] text-gv-fg3">· {j.attempts} attempt{j.attempts === 1 ? '' : 's'}{j.last_error ? ` · ${j.last_error}` : ''}</span></span>
                    <Chip tone={j.status === 'needs_person' ? 'bad' : 'warn'}>{j.status === 'needs_person' ? 'Needs you' : 'Pending'}</Chip>
                    {isAdmin && j.status === 'needs_person' && (
                      <>
                        <Btn size="sm" onClick={() => void act.run(() => resolveConnectorJob(j.id, 'retry'), 'Retrying').then(() => data.reload())}>Retry</Btn>
                        <Btn size="sm" onClick={() => void act.run(() => resolveConnectorJob(j.id, 'manual'), 'Marked as done manually').then(() => data.reload())}>Done manually</Btn>
                      </>
                    )}
                  </div>
                ))}
              </Panel>
            )}
            <Note>Credentials are kept in a vault, never in Collabov's database. Collabov never overwrites a field the external system owns (for example Jira issue status or the DocuSign signed file).</Note>
            <ErrorLine error={act.error} />
          </div>
        )}
      </Loaded>
    </>
  );
}

export function AiSettings() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => {
    const [skills, budget, calls, cc] = await Promise.all([listSkills(), aiBudget(tenant), listToolCalls(tenant), import('./intakeApi').then(m => m.commandCentre(tenant))]);
    return { skills, budget, calls, summaryOn: cc.ai_summary_enabled };
  }, [tenant]);
  return (
    <>
      <PageHeader eyebrow="Settings" title="AI" sub="AI drafts and explains; people decide. AI never sends, signs, approves, accepts, exports or changes access." />
      <Loaded {...data}>
        {({ skills, budget, calls, summaryOn }) => (
          <div className="flex flex-col gap-3.5">
            <Panel>
              <h2 className="mb-2 text-[15.5px] font-semibold">This month</h2>
              <div className="h-2.5 overflow-hidden rounded-full bg-gv-sunk"><span className={cx('block h-full rounded-full', budget.ratio >= 1 ? 'bg-gv-bad' : budget.ratio >= 0.8 ? 'bg-gv-warn' : 'bg-gv-accent')} style={{ width: `${Math.min(100, budget.ratio * 100)}%` }} /></div>
              <p className="mt-1.5 text-[14px] text-gv-fg2">{Math.round(budget.ratio * 100)}% of the AI budget used. At 100% background skills pause; what you ask for keeps working up to 110%.</p>
              <div className="mt-3">
                <Checkbox showLabel checked={summaryOn} label="Show a daily summary of changes on the home page (AI, off by default)"
                          onChange={v => void act.run(() => setAiSummary(tenant, v), v ? 'Summary on' : 'Summary off').then(() => data.reload())} />
              </div>
            </Panel>
            <Panel pad={false}>
              <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Skills in use</h2>
              <div className="overflow-x-auto">
                <table className="mt-1 w-full text-[14px]">
                  <thead><tr><th className={th}>Skill</th><th className={th}>Agent</th><th className={th}>Does</th><th className={th}>Version</th><th className={th}>Status</th></tr></thead>
                  <tbody>
                    {skills.map(s => (
                      <tr key={s.skill}>
                        <td className={td}>{s.skill}</td><td className={td}>{s.agent}</td><td className={td}>{s.side_effect.replace('_', ' ')}{s.background ? ' · background' : ''}</td>
                        <td className={td}>{s.released_version ?? '1'}</td><td className={td}>{s.kill_switch ? <Chip tone="bad">Switched off</Chip> : <Chip tone="good">On</Chip>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            <Panel pad={false}>
              <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">AI tool calls</h2>
              {calls.length === 0 && <p className="px-3.5 pb-3.5 pt-1 text-gv-fg3">None recorded.</p>}
              {calls.map(c => (
                <div key={c.id} className="flex items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2 text-[14px] last:border-b-0">
                  <Chip tone={c.allowed ? 'good' : 'bad'}>{c.allowed ? 'Allowed' : 'Denied'}</Chip>
                  <span className="min-w-0 flex-1">{c.tool} <span className="text-gv-fg3">· {c.skill ?? '—'}{c.reason ? ` · ${c.reason}` : ''}</span></span>
                  <span className="text-[13px] text-gv-fg3">{fmtDate(c.created_at)}</span>
                </div>
              ))}
            </Panel>
            <ErrorLine error={act.error} />
          </div>
        )}
      </Loaded>
    </>
  );
}

/** P1.22 search and 'ask your contracts'. */
export function AskContracts() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const [mode, setMode] = useState<'ask' | 'search'>('ask');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ answer: string; citations: Citation[]; fallback?: boolean } | null>(null);
  const [docs, setDocs] = useState<{ document_id: string; title: string; file_name: string }[] | null>(null);
  const [error, setError] = useState('');
  const go = async () => {
    if (q.trim().length < 3) return;
    setBusy(true); setError('');
    try {
      if (mode === 'ask') {
        const r = await askContracts(tenant, q.trim());
        if (!r) setError('AI is delayed; try searching instead.');
        setAnswer(r);
      } else {
        setDocs(await searchDocuments(tenant, q.trim()));
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not search'); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader eyebrow="Contracts" title="Ask your contracts" sub="Answers cite the clause and page they come from, and only use documents you are allowed to see." />
      <div className="mb-3"><Tabs id="ask-mode" value={mode} onChange={setMode} items={[['ask', 'Ask a question'], ['search', 'Search documents']]} /></div>
      <Panel>
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void go(); }}>
          <label htmlFor="ask-q" className="sr-only">{mode === 'ask' ? 'Question' : 'Search'}</label>
          <input id="ask-q" className={inputClass} value={q} onChange={e => setQ(e.target.value)} placeholder={mode === 'ask' ? 'e.g. How much notice do we need to give Northbridge?' : 'Title, file name or clause'} />
          <Btn type="submit" variant="primary" icon={<Search />} disabled={busy}>{mode === 'ask' ? 'Ask' : 'Search'}</Btn>
        </form>
        {mode === 'ask' && answer && (
          <div className="mt-3">
            <p className="text-[15px]">{answer.answer}</p>
            {answer.citations.length > 0 && (
              <ol className="mt-2 flex flex-col gap-1.5 text-[14px]">
                {answer.citations.map(c => (
                  <li key={c.n} className="rounded-lg bg-gv-sunk px-3 py-2">
                    <b>[{c.n}]</b> <Link className="text-gv-accent hover:underline" to={`/app/contracts/review/${c.document_id}`}>{c.document}</Link>{c.page ? `, page ${c.page}` : ''} · {c.label}
                    {c.anchor && <span className="block text-[13px] italic text-gv-fg2">“{c.anchor}”</span>}
                  </li>
                ))}
              </ol>
            )}
            {answer.fallback && <Note className="mt-2">AI is not available right now, so these are the matching passages.</Note>}
          </div>
        )}
        {mode === 'search' && docs && (
          <div className="mt-3">
            {docs.length === 0 && <p className="text-gv-fg3">No accessible document matches.</p>}
            {docs.map(d => <Link key={d.document_id} to={`/app/contracts/review/${d.document_id}`} className="block border-b-[0.5px] border-gv-line py-2 last:border-b-0 hover:text-gv-accent">{d.title} <span className="text-[13px] text-gv-fg3">· {d.file_name}</span></Link>)}
          </div>
        )}
        <ErrorLine error={error} />
      </Panel>
    </>
  );
}

/** Supplier list import (M29-R03): all rows or none, with a row-level error report. */
export function SupplierImport({ onDone }: { onDone: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const input = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<{ row: number; field: string | null; error: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState('');
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true); setErrors([]); setFail('');
    try {
      const rows = parseCsv(await f.text());
      const r = await importSuppliers(ws.workspace.id, rows);
      if (r.errors.length) setErrors(r.errors);
      else { toast(`${r.imported} supplier${r.imported === 1 ? '' : 's'} imported`); onDone(); }
    } catch (e) { setFail(e instanceof Error ? e.message : 'Could not import'); } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const template = `data:text/csv;charset=utf-8,${encodeURIComponent(SUPPLIER_TEMPLATE)}`;
  return (
    <Panel>
      <h2 className="mb-1 text-[15.5px] font-semibold">Import a supplier list</h2>
      <p className="mb-2 text-[14px] text-gv-fg2">CSV with columns name, supplier_type, risk_tier, contact_name, contact_email, country, relationship_since. If any row is wrong nothing is imported. <a className="text-gv-accent underline" href={template} download="supplier-list-template.csv">Download the template</a></p>
      <input ref={input} type="file" accept=".csv,text/csv" className="sr-only" id="supplier-csv" onChange={e => void pick(e.target.files?.[0])} />
      <Btn icon={<Upload />} disabled={busy} onClick={() => input.current?.click()}>Choose a CSV file</Btn>
      {errors.length > 0 && (
        <div className="mt-3">
          <Note tone="bad" icon="warn">Nothing was imported. Fix these rows and try again.</Note>
          <table className="mt-2 w-full text-[14px]"><thead><tr><th className={th}>Row</th><th className={th}>Field</th><th className={th}>Problem</th></tr></thead>
            <tbody>{errors.map((e, i) => <tr key={i}><td className={td}>{e.row}</td><td className={td}>{e.field ?? '—'}</td><td className={td}>{e.error}</td></tr>)}</tbody></table>
        </div>
      )}
      <ErrorLine error={fail} />
    </Panel>
  );
}
