import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, FileBarChart, Play } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, Field, Note, PageHeader, Panel } from '../ui';
import { cx, inputClass, td, th } from '../lib';
import { fmtDate, useLoad, useMembers } from './api';
import {
  download, exportData, listExports, listSchedules, reportColumns, reportDefinitions, requestExport, runReport, scheduleReport, setScheduleStatus,
  type ReportResult,
} from './opsApi';
import { ErrorLine, Loaded, useAction } from './parts';

/* P1.23 Phase 1 reports. Exports leave Collabov only after approval. */

const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1)).toISOString().slice(0, 10); };
const label = (k: string) => k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const show = (v: unknown) => v === null || v === undefined ? '—' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v);
const EXPORT_TONE = { pending_approval: 'warn', approved: 'good', refused: 'bad', downloaded: 'neutral' } as const;
const EXPORT_LABEL = { pending_approval: 'Awaiting approval', approved: 'Ready to download', refused: 'Not approved', downloaded: 'Downloaded' } as const;

export default function Reports() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const [params] = useSearchParams();
  const { members, name } = useMembers(tenant);
  const defs = useLoad(() => reportDefinitions(), []);
  const exportsList = useLoad(() => listExports(tenant), [tenant]);
  const schedules = useLoad(() => listSchedules(tenant), [tenant]);
  const [key, setKey] = useState('evidence_completeness');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const [result, setResult] = useState<ReportResult | null>(null);
  const [format, setFormat] = useState<'csv' | 'xlsx' | 'pdf'>('csv');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sched, setSched] = useState<{ cadence: 'weekly' | 'monthly'; recipients: string[] } | null>(null);
  const def = defs.data?.find(d => d.key === key);
  const canExport = !ws.hasRole('viewer') || ws.hasRole('org_admin', 'vendor_lead', 'contract_manager', 'legal', 'finance', 'risk_compliance', 'engagement_owner', 'procurement');

  const run = async () => {
    setBusy(true); setError('');
    try { setResult(await runReport(tenant, key, from, to)); } catch (e) { setError(e instanceof Error ? e.message : 'Could not run the report'); } finally { setBusy(false); }
  };
  useEffect(() => { setResult(null); }, [key]);
  // A link from a scheduled-report email opens the download.
  const wanted = params.get('export');
  useEffect(() => {
    if (!wanted) return;
    exportData(wanted).then(d => download(d, d.format)).catch(e => setError(e instanceof Error ? e.message : 'Could not download'));
  }, [wanted]);

  const fetchExport = (id: string) => void act.run(async () => { const d = await exportData(id); download(d, d.format); exportsList.reload(); });
  return (
    <>
      <PageHeader title="Reports" sub="Every figure shows how it is calculated. Exports leave Collabov only with approval, and every export is logged." />
      <Loaded {...defs}>
        {list => (
          <div className="flex flex-col gap-3.5">
            <Panel>
              <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] md:items-end">
                <Field label="Report">
                  <select className={inputClass} value={key} onChange={e => setKey(e.target.value)}>
                    {list.map(d => <option key={d.key} value={d.key}>{d.name}</option>)}
                  </select>
                </Field>
                <Field label="From"><input type="date" className={inputClass} value={from} onChange={e => setFrom(e.target.value)} /></Field>
                <Field label="To"><input type="date" className={inputClass} value={to} onChange={e => setTo(e.target.value)} /></Field>
                <Btn variant="primary" icon={<Play />} disabled={busy} onClick={() => void run()}>Run</Btn>
              </div>
              {def && (
                <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13.5px]">
                  <dt className="text-gv-fg3">Formula</dt><dd>{def.formula}</dd>
                  <dt className="text-gv-fg3">Source</dt><dd>{def.sources}</dd>
                  <dt className="text-gv-fg3">Included</dt><dd>{def.inclusion}</dd>
                  <dt className="text-gv-fg3">Refreshed</dt><dd>{def.refresh}</dd>
                </dl>
              )}
              <ErrorLine error={error} />
            </Panel>

            {result && (
              <Panel pad={false}>
                <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3">
                  <h2 className="flex-1 text-[15.5px] font-semibold">{result.name} <span className="font-normal text-gv-fg3">· {fmtDate(result.from)} to {fmtDate(result.to)}</span></h2>
                  {result.coverage && result.coverage.pct !== null && (
                    <Chip tone={result.coverage.pct < 100 ? 'warn' : 'good'}>Data coverage {result.coverage.pct}% ({result.coverage.with_data} of {result.coverage.engagements} engagements)</Chip>
                  )}
                  <span className="text-[13px] text-gv-fg3">{result.freshness ? `Latest data ${fmtDate(result.freshness)}` : 'No data in this period'}</span>
                </div>
                {result.coverage && result.coverage.pct !== null && result.coverage.pct < 100 && (
                  <Note tone="warn" className="mx-3.5 mt-2">Some engagements have no data for this period, so totals may be incomplete.</Note>
                )}
                <div className="mt-2 overflow-x-auto">
                  {result.rows.length === 0 ? <p className="px-3.5 pb-3.5 text-gv-fg3">Nothing to report for this period.</p> : (
                    <table className="w-full text-[14px]">
                      <thead><tr>{reportColumns(result).map(c => <th key={c} className={th}>{label(c)}</th>)}</tr></thead>
                      <tbody>{result.rows.map((r, i) => <tr key={i}>{reportColumns(result).map(c => <td key={c} className={td}>{show(r[c])}</td>)}</tr>)}</tbody>
                    </table>
                  )}
                </div>
                {canExport && (
                  <div className="flex flex-wrap items-center gap-2 border-t-[0.5px] border-gv-line px-3.5 py-3">
                    <label htmlFor="exp-format" className="text-[14px] text-gv-fg2">Export as</label>
                    <select id="exp-format" className={cx(inputClass, 'w-auto')} value={format} onChange={e => setFormat(e.target.value as typeof format)}>
                      <option value="csv">CSV</option><option value="xlsx">Excel</option><option value="pdf">PDF</option>
                    </select>
                    <Btn icon={<Download />} onClick={() => void act.run(async () => {
                      const r = await requestExport(tenant, key, format, { from, to });
                      exportsList.reload();
                      if (r.status === 'approved') fetchExport(r.id);
                    }, 'Export requested')}>Request export</Btn>
                    <Btn onClick={() => setSched(s => s ? null : { cadence: 'weekly', recipients: [ws.userId] })}>Schedule by email</Btn>
                  </div>
                )}
                {sched && (
                  <div className="flex flex-wrap items-end gap-3 border-t-[0.5px] border-gv-line px-3.5 py-3">
                    <Field label="How often">
                      <select className={inputClass} value={sched.cadence} onChange={e => setSched({ ...sched, cadence: e.target.value as 'weekly' | 'monthly' })}>
                        <option value="weekly">Weekly</option><option value="monthly">Monthly</option>
                      </select>
                    </Field>
                    <fieldset className="min-w-[240px] flex-1">
                      <legend className="mb-1 text-[13.5px] font-medium text-gv-fg2">Recipients</legend>
                      <div className="flex flex-wrap gap-1.5">
                        {members.map(m => {
                          const on = sched.recipients.includes(m.user_id);
                          return <button key={m.user_id} type="button" aria-pressed={on} onClick={() => setSched({ ...sched, recipients: on ? sched.recipients.filter(x => x !== m.user_id) : [...sched.recipients, m.user_id] })}
                                         className={cx('rounded-full border-[0.5px] px-2.5 py-1 text-[14px]', on ? 'border-gv-accent bg-gv-accent-soft text-gv-accent' : 'border-gv-line')}>{m.full_name}</button>;
                        })}
                      </div>
                    </fieldset>
                    <Btn variant="primary" disabled={sched.recipients.length === 0}
                         onClick={() => void act.run(() => scheduleReport(tenant, key, format, sched.cadence, sched.recipients), 'Schedule sent for approval').then(ok => { if (ok) { setSched(null); schedules.reload(); } })}>
                      Send for approval
                    </Btn>
                  </div>
                )}
                <div className="px-3.5 pb-3"><ErrorLine error={act.error} /></div>
              </Panel>
            )}

            <Panel pad={false}>
              <h2 className="flex items-center gap-2 px-3.5 pt-3 text-[15.5px] font-semibold"><FileBarChart className="h-4 w-4" aria-hidden /> Exports</h2>
              {(exportsList.data ?? []).length === 0 && <p className="px-3.5 pb-3.5 pt-1 text-gv-fg3">No exports yet.</p>}
              {(exportsList.data ?? []).map(x => (
                <div key={x.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                  <span className="min-w-0 flex-1">{list.find(d => d.key === x.report_key)?.name ?? x.report_key} · {x.format.toUpperCase()}
                    <span className="block text-[13px] text-gv-fg3">{name(x.requested_by)} · {fmtDate(x.created_at)}{x.filters?.from ? ` · ${x.filters.from} to ${x.filters.to}` : ''}{x.schedule_id ? ' · scheduled' : ''}</span>
                  </span>
                  <Chip tone={EXPORT_TONE[x.status]}>{EXPORT_LABEL[x.status]}</Chip>
                  {(x.status === 'approved' || x.status === 'downloaded') && x.requested_by === ws.userId && <Btn size="sm" icon={<Download />} onClick={() => fetchExport(x.id)}>Download</Btn>}
                </div>
              ))}
            </Panel>

            {(schedules.data ?? []).length > 0 && (
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Scheduled reports</h2>
                {(schedules.data ?? []).map(s => (
                  <div key={s.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                    <span className="min-w-0 flex-1">{list.find(d => d.key === s.report_key)?.name ?? s.report_key} · {s.cadence} · {s.format.toUpperCase()}
                      <span className="block text-[13px] text-gv-fg3">To {s.recipients.map(name).join(', ')} · next {fmtDate(s.next_run_on)}</span>
                    </span>
                    <Chip tone={s.status === 'active' ? 'good' : s.status === 'refused' ? 'bad' : s.status === 'paused' ? 'neutral' : 'warn'}>
                      {s.status === 'pending_approval' ? 'Awaiting approval' : label(s.status)}
                    </Chip>
                    {(s.status === 'active' || s.status === 'paused') && (s.created_by === ws.userId || ws.hasRole('org_admin')) && (
                      <Btn size="sm" onClick={() => void act.run(() => setScheduleStatus(s.id, s.status === 'active' ? 'paused' : 'active'), s.status === 'active' ? 'Paused' : 'Resumed').then(() => schedules.reload())}>
                        {s.status === 'active' ? 'Pause' : 'Resume'}
                      </Btn>
                    )}
                  </div>
                ))}
              </Panel>
            )}
          </div>
        )}
      </Loaded>
    </>
  );
}
