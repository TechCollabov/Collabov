import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, Download, FileText, Plus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { AiCard, Btn, Checkbox, Chip, DrawnCheck, Field, Note, OptionCard, PageHeader, Panel, ProgressBar, Tabs } from '../ui';
import { cx, inputClass, textareaClass } from '../lib';
import { P } from '../paths';
import { DATE_TYPE_LABEL } from '../live/api';
import {
  DOC_TYPES, KIND_LABEL, KIND_ORDER, activateItems, addManualItem, bulkConfirm, bulkEligible, chooseLatest, confidenceBand, docTypeLabel,
  getDocument, isPending, listDocuments, listFlags, listItems, resolveFlag, reviewItem, signedFileUrl, updateDocument,
  type ConflictCandidate, type DocType, type DocumentRow, type Flag, type Item, type ItemKind,
} from './api';
import { DocumentLine } from './LiveImport';

const confTone = { High: 'good', Medium: 'warn', Low: 'bad' } as const;
const FLAG_TITLE: Record<Flag['kind'], string> = {
  missing_schedule: 'Missing schedule',
  unsigned: 'Not signed',
  expired: 'Expired',
  conflict: 'Conflicting values',
  orphan_amendment: 'Amendment without an agreement',
  competing_latest: 'Two latest versions',
  no_renewal_date: 'No renewal or end date',
  non_english: 'Not in English',
  default_precedence: 'Order of precedence not stated',
};
/** Conflict fields are "notice:<clause>" or "rate:<role>:<unit>" (gov.detect_conflicts). */
function conflictSubject(field: string): string {
  const [kind, a, unit] = field.split(':');
  if (kind === 'rate') return `rates for ${a}${unit ? ` (per ${unit})` : ''}`;
  return a && a !== 'notice' ? `notice periods for ${a.replace(/_/g, ' ')}` : 'notice periods';
}
function conflictValue(field: string, v: string | null): string {
  if (v == null) return '—';
  const [kind, , unit] = field.split(':');
  const n = Number(v);
  if (kind === 'rate') return `${Number.isFinite(n) ? `£${n.toLocaleString('en-GB')}` : v} per ${unit || 'day'}`;
  return Number.isFinite(n) ? `${n} days` : v;
}
const LEGAL_FLAGS: Flag['kind'][] = ['conflict', 'default_precedence'];
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');
const fmtDate = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/** /app/contracts/review: the organisation's documents; /app/contracts/review/:id: one document's review queue. */
export default function LiveReview() {
  const { documentId } = useParams();
  return documentId ? <ReviewDocument id={documentId} key={documentId} /> : <DocumentList />;
}

function DocumentList() {
  const ws = useWorkspace()!;
  const [docs, setDocs] = useState<DocumentRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    listDocuments(ws.workspace.id).then(setDocs, e => setError(msg(e)));
  }, [ws.workspace.id]);
  return (
    <>
      <PageHeader eyebrow="Contracts" title="Review extracted items" sub="Choose a document to confirm, edit or reject what Collabov found in it." aside={<Link to={P.importContracts}><Btn variant="primary" icon={<Plus />}>Import documents</Btn></Link>} />
      {error && <Note tone="bad" icon="warn">{error}</Note>}
      {docs === null && !error ? <p className="mx-1 text-gv-fg3">Loading…</p>
        : docs && docs.length === 0 ? <Note>No documents yet. <Link to={P.importContracts} className="font-semibold underline">Import your first contract</Link>.</Note>
        : docs && <Panel pad={false}>{docs.map(d => <DocumentLine key={d.id} doc={d} />)}</Panel>}
    </>
  );
}

function ReviewDocument({ id }: { id: string }) {
  const ws = useWorkspace()!;
  const { user } = useAuth();
  const { toast, openInspector, closeInspector } = useShell();
  const [doc, setDoc] = useState<DocumentRow | null | undefined>(undefined);
  const [items, setItems] = useState<Item[]>([]);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'items' | 'flags'>('items');
  const [selected, setSelected] = useState<string | null>(null);

  const canManage = ws.hasRole('org_admin', 'contract_manager', 'legal', 'procurement', 'engagement_owner', 'vendor_lead');
  const isLegal = ws.hasRole('org_admin', 'legal');

  const load = useCallback(async () => {
    try {
      const d = await getDocument(id);
      setDoc(d);
      if (!d) return;
      const [i, f] = await Promise.all([listItems(id), listFlags(d)]);
      setItems(i);
      setFlags(f);
      setError('');
    } catch (e) {
      setError(msg(e));
      setDoc(cur => (cur === undefined ? null : cur));
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (doc?.storage_path && doc.scan_status === 'clean') void signedFileUrl(doc.storage_path).then(setFileUrl);
  }, [doc?.storage_path, doc?.scan_status]);

  // Still being read: check again shortly.
  const reading = doc && doc.scan_status === 'clean' && ['not_started', 'queued', 'running'].includes(doc.extraction_status);
  useEffect(() => {
    if (!reading) return;
    const t = setTimeout(() => void load(), 3000);
    return () => clearTimeout(t);
  }, [reading, doc, load]);

  /** Runs a change, reports the database's own words if it refuses, then reloads. */
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast(done);
      closeInspector();
    } catch (e) {
      toast(msg(e));
    } finally {
      setBusy(false);
      await load();
    }
  };

  const visible = items.filter(i => i.status !== 'superseded');
  const reviewed = visible.filter(i => !isPending(i)).length;
  const eligible = visible.filter(bulkEligible);
  const confirmedCount = items.filter(i => i.status === 'confirmed').length;
  const activeCount = items.filter(i => i.status === 'active').length;
  const groups = useMemo(() => KIND_ORDER.filter(k => visible.some(i => i.kind === k)), [visible]);

  if (doc === undefined) return <p className="mx-1 text-gv-fg3">Loading…</p>;
  if (doc === null) {
    return (
      <>
        <PageHeader title="Document not found" sub="It may have been removed, or it belongs to another organisation." />
        {error && <Note tone="bad" icon="warn" className="mb-3">{error}</Note>}
        <Link to={P.reviewContract} className="font-semibold text-gv-accent hover:underline">Back to documents</Link>
      </>
    );
  }

  const blocked = doc.scan_status === 'infected' || doc.scan_status === 'rejected';
  const manual = doc.extraction_status === 'manual' || doc.extraction_status === 'failed';
  const fromAi = items.some(i => i.source === 'extraction');

  /* ------------------------------ item actions ------------------------------ */

  const confirm = (item: Item) => {
    if (item.kind === 'key_date' && (!item.key_date || !item.owner_user)) return edit(item, true);
    void act(() => reviewItem({ item: item.id, decision: 'confirm' }), 'Item confirmed');
  };

  const edit = (item: Item, keyDateCheck = false) => {
    const f = { label: item.label, value: item.value_text, date: item.key_date ?? '', notice: item.notice_days?.toString() ?? '', note: '', own: true };
    openInspector({
      title: keyDateCheck ? 'Confirm key date' : 'Edit item',
      subtitle: KIND_LABEL[item.kind],
      body: (
        <form className="flex flex-col gap-3" onSubmit={e => {
          e.preventDefault();
          const changed = f.label !== item.label || f.value !== item.value_text || f.date !== (item.key_date ?? '') || f.notice !== (item.notice_days?.toString() ?? '');
          void act(() => reviewItem({
            item: item.id,
            decision: changed ? 'edit' : 'confirm',
            note: f.note || undefined,
            label: f.label,
            valueText: f.value,
            keyDate: f.date || null,
            noticeDays: f.notice === '' ? null : Number(f.notice),
            owner: item.kind === 'key_date' && f.own ? user?.id ?? null : null,
          }), changed ? 'Item edited and confirmed' : 'Item confirmed');
        }}>
          {keyDateCheck && <Note>A key date needs a date and an owner before it is tracked. The owner gets the reminder before the action-by date.</Note>}
          <Field label="Label"><input className={inputClass} defaultValue={f.label} onChange={e => (f.label = e.target.value)} required /></Field>
          <Field label="Value"><textarea className={textareaClass} rows={3} defaultValue={f.value} onChange={e => (f.value = e.target.value)} /></Field>
          {(item.kind === 'key_date' || item.kind === 'notice_term') && (
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Date"><input type="date" className={inputClass} defaultValue={f.date} onChange={e => (f.date = e.target.value)} required={item.kind === 'key_date'} /></Field>
              <Field label="Notice (days)"><input type="number" min={0} className={inputClass} defaultValue={f.notice} onChange={e => (f.notice = e.target.value)} /></Field>
            </div>
          )}
          {item.kind === 'key_date' && <OwnerToggle initial={!!item.owner_user || keyDateCheck} onChange={v => (f.own = v)} />}
          <Field label="Note (optional)"><input className={inputClass} onChange={e => (f.note = e.target.value)} placeholder="Why you changed it" /></Field>
          {item.anchor && <Note>The document says: “{item.anchor}”. Your edit is saved alongside it.</Note>}
          <div className="flex justify-end gap-2">
            <Btn type="button" onClick={closeInspector}>Cancel</Btn>
            <Btn type="submit" variant="primary" disabled={busy}>Save and confirm</Btn>
          </div>
        </form>
      ),
    });
  };

  const reject = (item: Item) => {
    let note = '';
    openInspector({
      title: 'Reject item',
      subtitle: item.label,
      body: (
        <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); void act(() => reviewItem({ item: item.id, decision: 'reject', note }), 'Item rejected'); }}>
          <Field label="Reason"><textarea className={textareaClass} rows={3} required onChange={e => (note = e.target.value)} placeholder="e.g. Misread: this clause applies to the previous contract" /></Field>
          <div className="flex justify-end gap-2">
            <Btn type="button" onClick={closeInspector}>Cancel</Btn>
            <Btn type="submit" variant="danger" disabled={busy}>Reject</Btn>
          </div>
        </form>
      ),
    });
  };

  const addItem = () => {
    const f = { kind: 'obligation' as ItemKind, label: '', value: '', page: '', date: '', notice: '', unit: 'days', dateType: 'renewal' };
    openInspector({
      title: 'Add an item',
      subtitle: doc.title,
      body: (
        <form className="flex flex-col gap-3" onSubmit={e => {
          e.preventDefault();
          void act(() => addManualItem({
            tenant: doc.tenant_id, document: doc.id, kind: f.kind, label: f.label, valueText: f.value,
            page: f.page ? Number(f.page) : null, keyDate: f.date || null,
            noticeDays: f.notice === '' || f.unit === 'months' ? null : Number(f.notice),
            noticeMonths: f.notice !== '' && f.unit === 'months' ? Number(f.notice) : null,
            dateType: f.kind === 'key_date' ? f.dateType : null,
          }), 'Item added for review');
        }}>
          <Field label="Type">
            <select className={inputClass} defaultValue={f.kind} onChange={e => (f.kind = e.target.value as ItemKind)}>
              {KIND_ORDER.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </Field>
          <Field label="Label"><input className={inputClass} required onChange={e => (f.label = e.target.value)} placeholder="e.g. Monthly service report" /></Field>
          <Field label="What the contract says"><textarea className={textareaClass} rows={3} onChange={e => (f.value = e.target.value)} placeholder="e.g. Supplier delivers by the 5th business day of each month" /></Field>
          <div className="grid grid-cols-3 gap-2.5">
            <Field label="Page"><input type="number" min={1} className={inputClass} onChange={e => (f.page = e.target.value)} /></Field>
            <Field label="Date"><input type="date" className={inputClass} onChange={e => (f.date = e.target.value)} /></Field>
            <Field label="Notice"><input type="number" min={0} className={inputClass} onChange={e => (f.notice = e.target.value)} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <Field label="Notice in">
              <select className={inputClass} defaultValue="days" onChange={e => (f.unit = e.target.value)}>
                <option value="days">Days</option>
                <option value="months">Calendar months</option>
              </select>
            </Field>
            <Field label="Kind of date">
              <select className={inputClass} defaultValue="renewal" onChange={e => (f.dateType = e.target.value)}>
                {Object.entries(DATE_TYPE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
          </div>
          <Note>Items you add go to review like any other, so a second look is recorded.</Note>
          <div className="flex justify-end gap-2">
            <Btn type="button" onClick={closeInspector}>Cancel</Btn>
            <Btn type="submit" variant="primary" disabled={busy}>Add item</Btn>
          </div>
        </form>
      ),
    });
  };

  const activate = () => void act(async () => {
    try {
      const n = await activateItems(doc.id);
      toast(n === 1 ? '1 item is now live' : `${n} items are now live`);
    } catch (e) {
      // The database names the blocking flag kinds; say them in words and show the flags.
      const m = msg(e).match(/Resolve or acknowledge these first: (.+)$/);
      if (!m) throw e;
      const names = m[1].split(',').map(k => FLAG_TITLE[k.trim() as Flag['kind']] ?? k.trim());
      setTab('flags');
      throw new Error(`Clear these flags first: ${names.join(', ')}`);
    }
  });

  return (
    <>
      <PageHeader
        eyebrow={<Link to={P.reviewContract} className="hover:underline">{doc.agreement?.title ?? 'Contracts'}</Link>}
        title={doc.title}
        sub={reading ? 'Collabov is reading this document. Items appear here as soon as it finishes.' : 'Confirm, edit or reject each proposed item. Nothing is tracked until a person confirms it.'}
        aside={visible.length > 0 && (
          <div className="min-w-[220px]">
            <div className="mb-1.5 flex justify-between text-[13.5px]"><span className="text-gv-fg2">Reviewed</span><b className="tabular-nums">{reviewed} of {visible.length}</b></div>
            <ProgressBar value={(reviewed / visible.length) * 100} />
          </div>
        )}
      />
      {error && <Note tone="bad" icon="warn" className="mb-3">{error}</Note>}

      <div className="grid grid-cols-1 items-start gap-3.5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        {/* Source document */}
        <div className="flex flex-col gap-3.5 lg:sticky lg:top-0">
          <Panel>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Document type">
                <select
                  className={inputClass}
                  value={doc.doc_type ?? ''}
                  disabled={!canManage || doc.executed}
                  onChange={e => void act(() => updateDocument(doc.id, { doc_type: (e.target.value || null) as DocType | null }), 'Document type saved')}
                >
                  <option value="">{doc.proposed_type ? `Suggested: ${docTypeLabel(doc.proposed_type)}` : 'Not set'}</option>
                  {DOC_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Field>
              <div className="flex items-end pb-2">
                <Checkbox checked={doc.signed} onChange={v => canManage && !doc.executed && void act(() => updateDocument(doc.id, { signed: v }), v ? 'Marked as signed' : 'Marked as not signed')} label="Signed version" showLabel />
              </div>
            </div>
          </Panel>
          <div className="min-h-[420px] overflow-hidden rounded-[14px] border-[0.5px] border-gv-line bg-gv-card shadow-gv-sm">
            <div className="gv-glass-blur flex items-center gap-2 border-b-[0.5px] border-gv-line bg-gv-glass-strong px-3.5 py-2.5 text-[13.5px]">
              <FileText className="h-3.5 w-3.5" aria-hidden /><b className="truncate">{doc.file_name}</b>
              {fileUrl && <a href={fileUrl} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-gv-accent hover:underline"><Download className="h-3.5 w-3.5" aria-hidden />Open</a>}
            </div>
            {blocked ? (
              <div className="p-5"><Note tone="bad" icon="warn">This file did not pass the checks{doc.scan_detail ? `: ${doc.scan_detail}` : ''}. Upload a clean copy.</Note></div>
            ) : fileUrl && doc.mime_type === 'application/pdf' ? (
              <iframe title={`${doc.file_name} preview`} src={`${fileUrl}#page=${items.find(i => i.id === selected)?.page ?? 1}`} className="h-[calc(100dvh-330px)] min-h-[420px] w-full bg-white" />
            ) : fileUrl && doc.mime_type.startsWith('image/') ? (
              <img src={fileUrl} alt={doc.file_name} className="w-full" />
            ) : (
              <p className="p-5 text-[14px] text-gv-fg3">{fileUrl ? 'Preview is available for PDFs and images. Use Open to view this file.' : 'Preparing preview…'}</p>
            )}
          </div>
        </div>

        {/* Items and flags */}
        <div className="min-w-0">
          <Tabs id="review" items={[['items', `Items · ${visible.length}`], ['flags', `Flags · ${flags.length}`]]} value={tab} onChange={setTab} />
          {tab === 'items' ? (
            <>
              {fromAi && <Note tone="ai" className="mb-3">These are AI readings of the document, not legal advice. Check each one against the clause it came from.</Note>}
              {manual && <Note tone="warn" icon="warn" className="mb-3">AI reading isn't available for this document. Add the items you need to track by hand; they go to review like any other.</Note>}
              {reading && <Panel className="mb-3"><div className="flex items-center gap-2 text-gv-fg2"><span className="h-2 w-2 animate-pulse rounded-full bg-gv-accent" />Reading the document…</div></Panel>}

              {canManage && !blocked && (
                <div className="mb-3 flex flex-wrap gap-2">
                  <Btn size="sm" icon={<Plus />} onClick={addItem}>Add item</Btn>
                  {eligible.length > 0 && (
                    <Btn size="sm" icon={<Check />} disabled={busy} onClick={() => void act(async () => {
                      const n = await bulkConfirm(eligible.map(i => i.id));
                      toast(`${n} items confirmed`);
                    })}>Confirm {eligible.length} high-confidence items</Btn>
                  )}
                </div>
              )}

              {!reading && visible.length === 0 && !blocked && <Note>No items yet.{canManage ? ' Add the obligations, dates and service levels you want to track.' : ''}</Note>}

              {groups.map(g => (
                <section key={g} className="mb-3.5">
                  <div className="mx-1 mb-2 flex items-center gap-2"><h3 className="text-[15.5px] font-semibold">{KIND_LABEL[g]}</h3><span className="text-gv-fg3">{visible.filter(i => i.kind === g).length}</span></div>
                  {visible.filter(i => i.kind === g).map(item => (
                    <ItemCard
                      key={item.id}
                      item={item}
                      canManage={canManage}
                      busy={busy}
                      selected={selected === item.id}
                      onSelect={() => setSelected(item.id)}
                      onConfirm={() => confirm(item)}
                      onEdit={() => edit(item)}
                      onReject={() => reject(item)}
                    />
                  ))}
                </section>
              ))}

              {(confirmedCount > 0 || activeCount > 0) && (
                <Panel className="mt-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-[14px]">
                      <b>{confirmedCount} confirmed</b>{activeCount > 0 && <span className="text-gv-fg3"> · {activeCount} live</span>}
                      <div className="text-gv-fg3">Making items live starts reminders and obligation tracking. Open flags must be cleared first.</div>
                    </div>
                    {canManage && confirmedCount > 0 && <Btn variant="primary" disabled={busy} onClick={activate}>Make confirmed items live</Btn>}
                  </div>
                </Panel>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-2.5">
              {flags.length === 0 && <Note>No open flags on this document.</Note>}
              {flags.map(f => (
                <FlagCard key={f.id} flag={f} items={items} canManage={canManage} isLegal={isLegal} busy={busy}
                  onResolve={(status, note, winner) => act(() => resolveFlag(f.id, status, note, winner), status === 'resolved' ? 'Flag resolved' : 'Flag acknowledged')}
                  onChoose={(document, note) => act(() => chooseLatest(f.id, document, note), 'Latest version chosen')}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function OwnerToggle({ initial, onChange }: { initial: boolean; onChange: (v: boolean) => void }) {
  const [v, setV] = useState(initial);
  return <Checkbox checked={v} onChange={x => { setV(x); onChange(x); }} label="I'll own this date" showLabel />;
}

function ItemCard({ item, canManage, busy, selected, onSelect, onConfirm, onEdit, onReject }: {
  item: Item; canManage: boolean; busy: boolean; selected: boolean;
  onSelect: () => void; onConfirm: () => void; onEdit: () => void; onReject: () => void;
}) {
  const band = confidenceBand(item.confidence);
  const done = item.status === 'confirmed' || item.status === 'active';
  const rejected = item.status === 'rejected';
  const pending = isPending(item);
  return (
    <div
      data-item={item.id}
      tabIndex={0}
      onClick={e => !(e.target as HTMLElement).closest('button') && onSelect()}
      onKeyDown={e => e.key === 'Enter' && onSelect()}
      className={cx(
        'mb-2 grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1.5 rounded-xl border-[0.5px] px-3.5 py-3 transition-[border-color,box-shadow,opacity]',
        done ? 'border-transparent bg-gv-good-soft' : 'border-gv-line bg-gv-card hover:border-gv-line2',
        rejected && 'opacity-50',
        selected && !done && 'border-gv-accent shadow-[0_0_0_3px_var(--gv-accent-soft)]',
      )}
    >
      <span className="font-semibold">{item.label}</span>
      <span className="flex items-center gap-1.5">
        {item.always_review && pending && <span className="rounded-[5px] bg-gv-warn-soft px-1.5 py-px text-[12px] font-semibold text-gv-warn">Confirm individually</span>}
        {item.status === 'active' ? <Chip tone="good">Live</Chip>
          : done ? <DrawnCheck className="h-[18px] w-[18px] text-gv-good" />
          : band ? <Chip tone={confTone[band]}>{band}</Chip>
          : item.source === 'manual' ? <Chip tone="neutral" dot={false}>Added by hand</Chip> : null}
      </span>
      <span className="col-span-2 text-[14px] text-gv-fg2">
        {item.value_text}
        {item.key_date && <> · <b>{fmtDate(item.key_date)}</b></>}
        {item.notice_days != null && <> · {item.notice_days} days' notice</>}
        {item.action_by && item.kind === 'key_date' && <> · act by {fmtDate(item.action_by)}</>}
      </span>
      {(item.anchor || item.page) && (
        <span className="col-span-2 text-[13px] text-gv-fg3">
          {item.page ? `Page ${item.page}` : ''}{item.page && item.anchor ? ' · ' : ''}{item.anchor ? <q className="italic">{item.anchor.length > 220 ? `${item.anchor.slice(0, 220)}…` : item.anchor}</q> : null}
        </span>
      )}
      {rejected && <span className="col-span-2 text-[13.5px] text-gv-fg3">Rejected · {item.review_note}</span>}
      {done && item.edited && <span className="col-span-2 text-[13px] text-gv-fg3">Edited during review{item.review_note ? ` · ${item.review_note}` : ''}</span>}
      {pending && canManage && (
        <span className="col-span-2 flex flex-wrap items-center gap-1.5">
          <Btn size="sm" icon={<Check />} disabled={busy} onClick={onConfirm}>Confirm</Btn>
          <Btn size="sm" disabled={busy} onClick={onEdit}>Edit</Btn>
          <Btn size="sm" variant="ghost-danger" disabled={busy} onClick={onReject}>Reject</Btn>
        </span>
      )}
    </div>
  );
}

function FlagCard({ flag, items, canManage, isLegal, busy, onResolve, onChoose }: {
  flag: Flag; items: Item[]; canManage: boolean; isLegal: boolean; busy: boolean;
  onResolve: (status: 'resolved' | 'acknowledged', note: string, winner?: string) => Promise<void>;
  onChoose: (document: string, note: string) => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const conflictCandidates = flag.kind === 'conflict' ? (flag.data.candidates as ConflictCandidate[] | undefined) ?? [] : [];
  const [winner, setWinner] = useState<string | undefined>(flag.data.prevailing_item);
  const versionCandidates = flag.kind === 'competing_latest' ? (flag.data.candidates as string[] | undefined) ?? [] : [];
  const [latest, setLatest] = useState<string | undefined>(versionCandidates[1]);
  const needsLegal = LEGAL_FLAGS.includes(flag.kind);
  const allowed = needsLegal ? isLegal : canManage;
  const itemLabel = (id: string) => items.find(i => i.id === id)?.label;

  return (
    <Panel className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15.5px] font-semibold">{FLAG_TITLE[flag.kind]}</h3>
        <Chip tone={needsLegal ? 'warn' : 'neutral'}>{needsLegal ? 'Needs legal review' : 'Open'}</Chip>
      </div>
      <p className="text-[14px] text-gv-fg2">{flag.kind === 'conflict' ? `Documents in this agreement give different ${conflictSubject(flag.detail)}. Choose the one that applies.` : flag.detail}</p>

      {conflictCandidates.length > 0 && (
        <>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {conflictCandidates.map(c => (
              <OptionCard key={c.item_id} selected={winner === c.item_id} onSelect={() => setWinner(c.item_id)}
                title={conflictValue(flag.detail, c.value)} description={`${docTypeLabel(c.doc_type as DocType)}${itemLabel(c.item_id) ? ` · ${itemLabel(c.item_id)}` : ''}`} />
            ))}
          </div>
          {flag.data.prevailing_item && (
            <AiCard label="Suggested by precedence" className="!px-3.5 !py-3">
              <p className="mb-0 mt-1.5 text-[14px]">By the agreement's order of precedence, the {docTypeLabel(conflictCandidates.find(c => c.item_id === flag.data.prevailing_item)?.doc_type as DocType).toLowerCase()} prevails unless a document expressly overrides it.</p>
            </AiCard>
          )}
        </>
      )}

      {versionCandidates.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {versionCandidates.map((d, n) => (
            <OptionCard key={d} selected={latest === d} onSelect={() => setLatest(d)} title={n === 0 ? 'Earlier upload' : 'This upload'} description={<Link to={`${P.reviewContract}/${d}`} className="underline">Open document</Link>} />
          ))}
        </div>
      )}

      {allowed ? (
        <>
          <Field label="Reason for decision"><textarea className={textareaClass} rows={2} value={note} onChange={e => setNote(e.target.value)} /></Field>
          <div className="flex flex-wrap justify-end gap-2">
            {flag.kind === 'competing_latest' ? (
              <Btn variant="primary" disabled={busy || !note.trim() || !latest} onClick={() => void onChoose(latest!, note)}>Use this version</Btn>
            ) : (
              <>
                {flag.kind !== 'conflict' && <Btn disabled={busy || !note.trim()} onClick={() => void onResolve('acknowledged', note)}>Acknowledge</Btn>}
                <Btn variant="primary" disabled={busy || !note.trim() || (flag.kind === 'conflict' && !winner)} onClick={() => void onResolve('resolved', note, flag.kind === 'conflict' ? winner : undefined)}>
                  {flag.kind === 'conflict' ? 'Record decision' : flag.kind === 'default_precedence' ? 'Confirm default order' : 'Resolve'}
                </Btn>
              </>
            )}
          </div>
        </>
      ) : (
        <p className="text-[13.5px] text-gv-fg3">{needsLegal ? 'A legal reviewer or org admin decides this.' : 'A contract manager or org admin clears this.'}</p>
      )}
    </Panel>
  );
}
