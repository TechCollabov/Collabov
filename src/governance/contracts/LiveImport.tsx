import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Upload } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, Note, PageHeader, Panel, ProgressBar } from '../ui';
import { cx, inputClass } from '../lib';
import {
  ACCEPTED_MIME, DOC_TYPES, GovError, MAX_BYTES, createAgreement, docTypeLabel, getDocument, importDocument, listAgreements, listDocuments,
  type Agreement, type DocType, type DocumentRow,
} from './api';
import { P } from '../paths';

type Stage = 'uploading' | 'checking' | 'reading' | 'ready' | 'manual' | 'rejected' | 'error';
interface Upload {
  key: string;
  name: string;
  size: number;
  stage: Stage;
  id?: string;
  detail?: string;
}

const STAGE_TEXT: Record<Stage, string> = {
  uploading: 'Uploading',
  checking: 'Checking the file',
  reading: 'Reading the document',
  ready: 'Ready for review',
  manual: 'Ready for manual entry',
  rejected: 'Rejected',
  error: 'Failed',
};
const STAGE_PROGRESS: Record<Stage, number> = { uploading: 20, checking: 45, reading: 75, ready: 100, manual: 100, rejected: 100, error: 100 };
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Upload contract documents into an agreement; gov-ingest checks them and proposes items. */
export default function LiveImport() {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const tenant = ws.workspace.id;
  const canManage = ws.hasRole('org_admin', 'contract_manager', 'legal', 'procurement', 'engagement_owner', 'vendor_lead');

  const [agreements, setAgreements] = useState<Agreement[] | null>(null);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [loadError, setLoadError] = useState('');
  const [agreementId, setAgreementId] = useState<string>('new');
  const [newTitle, setNewTitle] = useState('');
  const [newSupplier, setNewSupplier] = useState('');
  const [docType, setDocType] = useState<DocType | ''>('');
  const [signed, setSigned] = useState(true);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [over, setOver] = useState(false);
  const [formError, setFormError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [a, d] = await Promise.all([listAgreements(tenant), listDocuments(tenant)]);
      setAgreements(a);
      setDocuments(d);
      setAgreementId(cur => (cur === 'new' && a.length ? a[0].id : cur));
      setLoadError('');
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load contracts');
    }
  }, [tenant]);
  useEffect(() => { void load(); }, [load]);

  const patch = (key: string, p: Partial<Upload>) => setUploads(list => list.map(u => (u.key === key ? { ...u, ...p } : u)));

  // Follow documents still being read until extraction settles.
  useEffect(() => {
    const reading = uploads.filter(u => u.stage === 'reading' && u.id);
    if (!reading.length) return;
    const t = setTimeout(async () => {
      for (const u of reading) {
        const doc = await getDocument(u.id!).catch(() => null);
        if (!doc) continue;
        if (doc.extraction_status === 'ready_for_review') patch(u.key, { stage: 'ready' });
        else if (doc.extraction_status === 'manual' || doc.extraction_status === 'failed') patch(u.key, { stage: 'manual' });
      }
      void load();
    }, 2500);
    return () => clearTimeout(t);
  }, [uploads, load]);

  const start = async (files: File[]) => {
    setFormError('');
    if (!files.length) return;
    let target = agreementId;
    if (target === 'new') {
      if (!newTitle.trim()) {
        setFormError('Name the agreement these documents belong to.');
        return;
      }
      try {
        const a = await createAgreement(tenant, newTitle, newSupplier);
        setAgreements(list => [a, ...(list ?? [])]);
        setAgreementId(a.id);
        setNewTitle('');
        setNewSupplier('');
        target = a.id;
      } catch (e) {
        setFormError(e instanceof Error ? e.message : 'Could not create the agreement');
        return;
      }
    }
    for (const file of files) {
      const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
      setUploads(list => [...list, { key, name: file.name, size: file.size, stage: 'uploading' }]);
      try {
        const res = await importDocument({
          tenant, agreementId: target, file, docType: docType || null, signed,
          onStage: s => patch(key, { stage: s }),
        });
        if (res.scan && res.scan.status !== 'clean') {
          patch(key, { id: res.id, stage: 'rejected', detail: res.scan.detail ?? 'The file did not pass the checks' });
        } else {
          patch(key, { id: res.id, stage: 'reading' });
        }
      } catch (e) {
        patch(key, { stage: 'error', detail: e instanceof GovError || e instanceof Error ? e.message : 'Upload failed' });
      }
    }
    void load();
    toast(files.length === 1 ? 'Document uploaded' : `${files.length} documents uploaded`);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (canManage) void start(Array.from(e.dataTransfer.files));
  };
  const onDrag = (e: DragEvent, v: boolean) => {
    e.preventDefault();
    setOver(v);
  };

  const recent = documents.slice(0, 20);

  return (
    <>
      <PageHeader eyebrow="Contracts" title="Import what you already signed" sub="Collabov checks each file and proposes items from it. Nothing is tracked until a person confirms it." />
      {loadError && <Note tone="bad" icon="warn" className="mb-3.5">{loadError} <button type="button" className="underline" onClick={() => void load()}>Try again</button></Note>}
      {!canManage && <Note tone="warn" icon="warn" className="mb-3.5">Your role can view contracts but not import them. Ask an org admin or contract manager.</Note>}

      <Panel className="mb-3.5">
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Agreement">
            <select className={inputClass} value={agreementId} onChange={e => setAgreementId(e.target.value)} disabled={!canManage}>
              {(agreements ?? []).map(a => <option key={a.id} value={a.id}>{a.title}{a.supplier_name ? ` · ${a.supplier_name}` : ''}</option>)}
              <option value="new">New agreement…</option>
            </select>
          </Field>
          <Field label="Document type">
            <select className={inputClass} value={docType} onChange={e => setDocType(e.target.value as DocType | '')} disabled={!canManage}>
              <option value="">Let Collabov suggest it</option>
              {DOC_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          {agreementId === 'new' && (
            <>
              <Field label="Agreement name"><input className={inputClass} value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="e.g. Managed IT services 2023" maxLength={200} /></Field>
              <Field label="Supplier"><input className={inputClass} value={newSupplier} onChange={e => setNewSupplier(e.target.value)} placeholder="e.g. Northbridge IT Services Ltd" maxLength={200} /></Field>
            </>
          )}
        </div>
        <div className="mt-3"><Checkbox checked={signed} onChange={setSigned} label="These are the signed versions" showLabel /></div>
        {formError && <p role="alert" className="mt-2 text-[14px] text-gv-bad">{formError}</p>}
      </Panel>

      <div
        onDragEnter={e => onDrag(e, true)}
        onDragOver={e => onDrag(e, true)}
        onDragLeave={e => onDrag(e, false)}
        onDrop={onDrop}
        className={cx('rounded-2xl border-[1.5px] border-dashed p-7 text-center transition-colors', over ? 'border-gv-accent bg-gv-accent-soft' : 'border-gv-line2 bg-gv-glass', !canManage && 'opacity-60')}
      >
        <Upload className="mx-auto h-[30px] w-[30px] text-gv-accent" aria-hidden />
        <div className="mt-2 font-semibold">Drop contract files here</div>
        <div className="text-[14px] text-gv-fg3">MSA, schedules, order forms, SOWs, amendments · PDF, Word, Excel, CSV or images · up to {MAX_BYTES / 1024 / 1024} MB</div>
        <input
          ref={fileInput}
          type="file"
          multiple
          className="sr-only"
          accept={Object.keys(ACCEPTED_MIME).join(',')}
          aria-label="Choose contract files"
          onChange={e => { void start(Array.from(e.target.files ?? [])); e.target.value = ''; }}
        />
        <Btn className="mt-3" onClick={() => fileInput.current?.click()} disabled={!canManage}>Choose files</Btn>
      </div>

      {uploads.length > 0 && (
        <Panel pad={false} className="mt-3.5">
          {uploads.map(u => (
            <div key={u.key} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
              <FileText className="h-5 w-5 text-gv-fg3" aria-hidden />
              <div className="min-w-0">
                <b className="block truncate">{u.name}</b>
                <div className="text-[13.5px] text-gv-fg3">{mb(u.size)} · {STAGE_TEXT[u.stage]}{u.detail ? ` · ${u.detail}` : ''}</div>
                <div className="mt-1.5"><ProgressBar value={STAGE_PROGRESS[u.stage]} /></div>
              </div>
              {u.id && (u.stage === 'ready' || u.stage === 'manual')
                ? <Link to={`${P.reviewContract}/${u.id}`} className="text-[14px] font-semibold text-gv-accent hover:underline">Review</Link>
                : <Chip tone={u.stage === 'rejected' || u.stage === 'error' ? 'bad' : 'accent'} dot={!['rejected', 'error'].includes(u.stage)}>{STAGE_TEXT[u.stage]}</Chip>}
            </div>
          ))}
        </Panel>
      )}

      <div className="mx-1 mb-2 mt-6 flex items-center gap-2"><h3 className="text-[15.5px] font-semibold">Your documents</h3><span className="text-gv-fg3">{documents.length}</span></div>
      {agreements === null && !loadError ? (
        <p className="mx-1 text-gv-fg3">Loading…</p>
      ) : recent.length === 0 ? (
        <Note>No documents yet. Start with the main agreement (the MSA), then add its schedules and order forms.</Note>
      ) : (
        <Panel pad={false}>
          {recent.map(d => <DocumentLine key={d.id} doc={d} />)}
        </Panel>
      )}
    </>
  );
}

export function DocumentLine({ doc }: { doc: DocumentRow }) {
  const status = doc.scan_status !== 'clean'
    ? (doc.scan_status === 'pending' ? ['Checking', 'accent'] : ['Rejected', 'bad'])
    : doc.extraction_status === 'ready_for_review' ? ['Ready for review', 'ai']
    : doc.extraction_status === 'manual' || doc.extraction_status === 'failed' ? ['Manual entry', 'warn']
    : ['Reading', 'accent'];
  return (
    <Link to={`${P.reviewContract}/${doc.id}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 transition-colors last:border-b-0 hover:bg-gv-sunk">
      <FileText className="h-5 w-5 text-gv-fg3" aria-hidden />
      <div className="min-w-0">
        <b className="block truncate">{doc.title}</b>
        <div className="truncate text-[13.5px] text-gv-fg3">
          {doc.agreement?.title ?? 'No agreement'} · {docTypeLabel(doc.doc_type ?? doc.proposed_type)}{!doc.doc_type && doc.proposed_type ? ' (suggested)' : ''}{doc.superseded_at ? ' · superseded' : ''}
        </div>
      </div>
      <Chip tone={status[1] as 'ai' | 'warn' | 'bad' | 'accent'}>{status[0]}</Chip>
    </Link>
  );
}
