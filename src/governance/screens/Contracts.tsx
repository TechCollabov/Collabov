import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, FileText, Upload } from 'lucide-react';
import { EXTRACTED_ITEMS, type ExtractedItem } from '../data';
import { P } from '../paths';
import { useShell } from '../context';
import { AiCard, Btn, Chip, CountUp, DrawnCheck, Field, Note, OptionCard, PageHeader, Panel, ProgressBar, SourceChip, Tabs } from '../ui';
import { cx, inputClass, softSpring, spring, textareaClass } from '../lib';
import { PdfIcon } from './parts';
import { useWorkspace } from '../workspace';
import LiveImport from '../contracts/LiveImport';
import LiveReview from '../contracts/LiveReview';

/* Signed into a workspace: the live screens. Without one (tests, previews): example data. */
export function ImportContracts() {
  return useWorkspace() ? <LiveImport /> : <ExampleImport />;
}
export function ContractReview() {
  return useWorkspace() ? <LiveReview /> : <ExampleReview />;
}

/* ====================== Import (P1.7 upload) ====================== */

const FILES: [string, string][] = [
  ['MSA_Northbridge_2023_signed.pdf', '48 pages · 3.1 MB'],
  ['Schedule2_Service_Levels.pdf', '12 pages · 0.8 MB'],
  ['Order_Form_Apr2023.pdf', '4 pages · 0.3 MB'],
];
const STAGES = ['Scanning for malware', 'Reading text', 'Finding clauses', 'Extracting items'];

function ExampleImport() {
  const navigate = useNavigate();
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState([0, 0, 0]);

  // Simulated extraction progress (no backend yet).
  useEffect(() => {
    const id = setInterval(() => {
      setProgress(p => p.map((v, i) => (v >= 100 ? 100 : Math.min(100, v + (i === 0 ? 14 : i === 1 ? 10 : 8) + Math.random() * 6))));
    }, 260);
    return () => clearInterval(id);
  }, []);
  const done = progress.every(v => v >= 100);

  const onDrag = (e: DragEvent, v: boolean) => {
    e.preventDefault();
    setOver(v);
  };

  return (
    <>
      <PageHeader eyebrow="Northbridge IT · Contracts" title="Import what you already signed" sub="Collabov reads the documents and proposes items. Nothing is final until a person confirms it." />
      <div
        onDragEnter={e => onDrag(e, true)}
        onDragOver={e => onDrag(e, true)}
        onDragLeave={e => onDrag(e, false)}
        onDrop={e => onDrag(e, false)}
        className={cx('rounded-2xl border-[1.5px] border-dashed p-7 text-center transition-colors', over ? 'border-gv-accent bg-gv-accent-soft' : 'border-gv-line2 bg-gv-glass')}
      >
        <Upload className="mx-auto h-[30px] w-[30px] text-gv-accent" aria-hidden />
        <div className="mt-2 font-semibold">Drop contract files here</div>
        <div className="text-[14px] text-gv-fg3">MSA, schedules, order forms, SOWs, amendments · PDF or Word</div>
      </div>

      <Panel pad={false} className="mt-3.5">
        {FILES.map(([name, meta], i) => {
          const p = progress[i];
          const stage = p >= 100 ? 'Done' : STAGES[Math.min(3, Math.floor(p / 25))];
          return (
            <div key={name} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
              <PdfIcon />
              <div className="min-w-0">
                <b className="block truncate">{name}</b>
                <div className="text-[13.5px] text-gv-fg3">{meta} · {stage}</div>
                <div className="mt-1.5"><ProgressBar value={p} /></div>
              </div>
              <Chip tone={p >= 100 ? 'good' : p > 0 ? 'accent' : 'neutral'} dot={p < 100}>{p >= 100 ? 'Read' : 'Reading'}</Chip>
            </div>
          );
        })}
      </Panel>

      <AnimatePresence>
        {done && (
          <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={softSpring}>
            <Panel className="mt-3.5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[15.5px] font-semibold">Proposed from 3 documents</h3>
                <Chip tone="ai">AI-extracted · needs confirmation</Chip>
              </div>
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
                {([[41, 'Obligations'], [3, 'Key dates'], [6, 'Service levels'], [1, 'Rate card · 14 roles']] as const).map(([v, l]) => (
                  <div key={l} className="min-w-0 rounded-xl bg-gv-sunk p-3.5">
                    <b className="gv-display block text-[28px] tabular-nums"><CountUp to={v} /></b>
                    <span className="text-[13.5px] text-gv-fg2">{l}</span>
                  </div>
                ))}
              </div>
              <Note tone="warn" icon="warn" className="mt-3"><b>1 conflict found.</b> The MSA says 90 days notice; the order form says 6 months. A legal reviewer decides which one applies.</Note>
              <div className="mt-3.5 flex justify-end"><Btn variant="primary" onClick={() => navigate(P.reviewContract)}>Review extracted items</Btn></div>
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/* ====================== Review queue (P1.7 / M09-R02) ====================== */

type Decision = 'confirmed' | 'rejected';

/** Source document with highlighted spans keyed to extracted item ids. */
function SourceDoc({ onSpan, flash }: { onSpan: (id: string) => void; flash: string | null }) {
  const M = ({ id, children, conflict }: { id: string; children: ReactNode; conflict?: boolean }) => (
    <mark data-span={id} onClick={() => onSpan(id)} className={cx('gv-span', conflict && 'is-conflict', flash === id && 'is-flash')}>{children}</mark>
  );
  const H = ({ children }: { children: ReactNode }) => <h4 className="mb-1.5 mt-[18px] font-sans text-[13.5px] uppercase tracking-[0.06em] text-gv-fg3">{children}</h4>;
  return (
    <div className="px-[22px] py-6 font-serif text-[15px] leading-[1.7] md:px-[34px] [&_p]:mb-2.5">
      <H>Master services agreement</H>
      <p>This Agreement is made between <M id="p1">Halden Group plc, a company registered in England under number 04418290</M> ("the Customer") and <M id="p2">Northbridge IT Services Ltd, company number 08812345</M> ("the Supplier").</p>
      <H>3. Term</H>
      <p>3.1 This Agreement commences on <M id="d1">1 April 2023</M> and continues for an initial term ending on <M id="d2">31 March 2027</M>.</p>
      <p>3.2 <M id="d3">Thereafter it renews automatically for successive periods of twelve (12) months</M> unless either party gives notice under clause 14.</p>
      <H>9. Charges and payment</H>
      <p>9.1 The Supplier shall invoice the Charges <M id="m1">monthly in arrears. The Customer shall pay each valid invoice within thirty (30) days</M> of receipt. 9.2 Time-and-materials work is charged at <M id="m2">the rates in Schedule 4</M>.</p>
      <H>14. Termination</H>
      <p>14.1 Either party may terminate this Agreement for convenience by giving <M id="n1" conflict>not less than ninety (90) days' written notice</M> to the other party, such notice to be served in accordance with clause 22.</p>
      <H>17. Limitation of liability</H>
      <p>17.2 Each party's total aggregate liability shall not exceed <M id="l1">125% of the Charges paid or payable in the twelve (12) months</M> preceding the event giving rise to the claim.</p>
      <H>Schedule 2. Service levels</H>
      <p>2.1 <M id="s1">Service Availability: 99.5% measured per calendar month, excluding Planned Maintenance</M>. 2.2 Priority 1 incidents: <M id="s2">response within 15 minutes, 24×7</M>, and <M id="s3">resolution within 4 hours</M>.</p>
      <H>Schedule 3. Reporting and compliance</H>
      <p>3.1 The Supplier shall deliver <M id="o1">a monthly service report by the fifth Business Day of each month</M>. 3.4 The Supplier shall <M id="o2">maintain professional indemnity insurance of not less than £5,000,000 and provide evidence annually</M>.</p>
      <p className="font-sans text-[13.5px] text-gv-fg3">… 41 more pages</p>
    </div>
  );
}

const confTone = { High: 'good', Medium: 'warn', Low: 'bad' } as const;

function ExampleReview() {
  const { toast, openInspector, closeInspector } = useShell();
  const [items, setItems] = useState<ExtractedItem[]>(EXTRACTED_ITEMS);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [tab, setTab] = useState<'items' | 'conflicts'>('items');
  const [selected, setSelected] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [noticeChoice, setNoticeChoice] = useState<'msa' | 'of'>('msa');
  const docRef = useRef<HTMLDivElement>(null);

  const reviewed = Object.keys(decisions).length;
  const groups = [...new Set(items.map(i => i.group))];

  const decide = (id: string, d: Decision) => setDecisions(prev => ({ ...prev, [id]: d }));
  useEffect(() => {
    if (reviewed === items.length) toast('All items reviewed · key dates and obligations are live');
  }, [reviewed, items.length, toast]);

  const showSpan = (id: string) => {
    setSelected(id);
    const el = docRef.current?.querySelector(`[data-span="${id}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setFlash(null);
    requestAnimationFrame(() => setFlash(id));
  };
  const showItem = (id: string) => {
    setTab('items');
    setSelected(id);
    setTimeout(() => document.querySelector(`[data-item="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  };

  const edit = (item: ExtractedItem) => {
    let label = item.label;
    let value = item.value;
    openInspector({
      title: 'Edit item',
      subtitle: item.group,
      body: (
        <div className="flex flex-col gap-3">
          <Field label="Label"><input className={inputClass} defaultValue={label} onChange={e => (label = e.target.value)} /></Field>
          <Field label="Value"><textarea className={textareaClass} rows={3} defaultValue={value} onChange={e => (value = e.target.value)} /></Field>
          <Note>Your edit is saved with the source clause so anyone can see what the document said and what you changed.</Note>
          <div className="flex justify-end gap-2">
            <Btn onClick={closeInspector}>Cancel</Btn>
            <Btn variant="primary" onClick={() => {
              setItems(list => list.map(i => (i.id === item.id ? { ...i, label, value } : i)));
              decide(item.id, 'confirmed');
              closeInspector();
              toast('Item edited and confirmed');
            }}>Save and confirm</Btn>
          </div>
        </div>
      ),
    });
  };

  const resolveConflict = () => {
    setItems(list => list.map(i => (i.id === 'n1' ? { ...i, conflict: false, value: noticeChoice === 'msa' ? '90 days written notice (MSA 14.1) · conflict resolved by legal' : '6 months (order form) · conflict resolved by legal' } : i)));
    decide('n1', 'confirmed');
    setTab('items');
    toast('Conflict resolved · notice period confirmed');
  };
  const conflictResolved = decisions.n1 === 'confirmed';

  return (
    <>
      <PageHeader
        title="Northbridge MSA and schedules"
        sub="Confirm, edit or reject each proposed item. Click an item to see where it came from."
        aside={
          <div className="min-w-[220px]">
            <div className="mb-1.5 flex justify-between text-[13.5px]"><span className="text-gv-fg2">Reviewed</span><b className="tabular-nums">{reviewed} of {items.length}</b></div>
            <ProgressBar value={(reviewed / items.length) * 100} />
          </div>
        }
      />
      <div className="grid grid-cols-1 items-start gap-3.5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <div ref={docRef} className="max-h-[420px] min-h-[420px] overflow-y-auto rounded-[14px] border-[0.5px] border-gv-line bg-gv-card shadow-gv-sm lg:sticky lg:top-0 lg:max-h-[calc(100dvh-230px)]">
          <div className="gv-glass-blur sticky top-0 z-[1] flex items-center gap-2 border-b-[0.5px] border-gv-line bg-gv-glass-strong px-3.5 py-2.5 text-[13.5px]">
            <FileText className="h-3.5 w-3.5" aria-hidden /><b>MSA_Northbridge_2023_signed.pdf</b><span className="text-gv-fg3">· page 1 of 48</span>
          </div>
          <SourceDoc onSpan={showItem} flash={flash} />
        </div>

        <div className="min-w-0">
          <Tabs id="review" items={[['items', 'Items'], ['conflicts', `Conflicts · ${conflictResolved ? 0 : 1}`]]} value={tab} onChange={setTab} />
          {tab === 'items' ? (
            <>
              <Note className="mb-3">Bulk confirm is off for this contract. It turns on once extraction accuracy passes the gate for your workspace. Payment, notice and liability items are always confirmed one by one.</Note>
              {groups.map(g => (
                <section key={g} className="mb-3.5">
                  <div className="mx-1 mb-2 flex items-center gap-2"><h3 className="text-[15.5px] font-semibold">{g}</h3><span className="text-gv-fg3">{items.filter(i => i.group === g).length}</span></div>
                  {items.filter(i => i.group === g).map(item => (
                    <ItemCard
                      key={item.id}
                      item={item}
                      decision={decisions[item.id]}
                      selected={selected === item.id}
                      onSelect={() => showSpan(item.id)}
                      onConfirm={() => decide(item.id, 'confirmed')}
                      onReject={() => decide(item.id, 'rejected')}
                      onEdit={() => edit(item)}
                      onConflict={() => setTab('conflicts')}
                    />
                  ))}
                </section>
              ))}
            </>
          ) : (
            <Panel className="flex flex-col gap-3">
              <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Termination notice period</h3><Chip tone={conflictResolved ? 'good' : 'warn'}>{conflictResolved ? 'Resolved' : 'Needs legal review'}</Chip></div>
              <div className="grid grid-cols-2 gap-2.5">
                <OptionCard selected={noticeChoice === 'msa'} onSelect={() => setNoticeChoice('msa')} title="90 days" description="MSA clause 14.1" />
                <OptionCard selected={noticeChoice === 'of'} onSelect={() => setNoticeChoice('of')} title="6 months" description="Order form, section 5" />
              </div>
              <AiCard label="Suggested · AI" className="!px-3.5 !py-3">
                <p className="mb-0 mt-1.5 text-[14px]">MSA clause 1.4 says the MSA prevails over order forms unless the order form expressly states otherwise. The order form doesn't.</p>
                <div className="mt-2"><SourceChip>MSA 1.4 · Order of precedence</SourceChip></div>
              </AiCard>
              <Field label="Reason for decision"><textarea className={textareaClass} rows={2} defaultValue="MSA 1.4 order of precedence applies; order form has no express override." /></Field>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13.5px] text-gv-fg3">Decided by: Legal reviewer (Dan Moss)</span>
                <Btn variant="primary" disabled={conflictResolved} onClick={resolveConflict}>Record decision</Btn>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

function ItemCard({ item, decision, selected, onSelect, onConfirm, onReject, onEdit, onConflict }: {
  item: ExtractedItem; decision?: Decision; selected: boolean;
  onSelect: () => void; onConfirm: () => void; onReject: () => void; onEdit: () => void; onConflict: () => void;
}) {
  const ok = decision === 'confirmed';
  const no = decision === 'rejected';
  return (
    <motion.div
      layout
      transition={spring}
      data-item={item.id}
      tabIndex={0}
      onClick={e => !(e.target as HTMLElement).closest('button') && onSelect()}
      onKeyDown={e => e.key === 'Enter' && onSelect()}
      className={cx(
        'mb-2 grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] gap-x-2.5 gap-y-1.5 rounded-xl border-[0.5px] px-3.5 py-3 transition-[border-color,box-shadow,opacity]',
        ok ? 'border-transparent bg-gv-good-soft' : 'border-gv-line bg-gv-card hover:border-gv-line2',
        no && 'opacity-50',
        selected && !ok && 'border-gv-accent shadow-[0_0_0_3px_var(--gv-accent-soft)]',
      )}
    >
      <span className="font-semibold">{item.label}</span>
      <span className="flex items-center gap-1.5">
        {item.individual && !ok && <span className="rounded-[5px] bg-gv-warn-soft px-1.5 py-px text-[12px] font-semibold text-gv-warn">Confirm individually</span>}
        {ok ? <DrawnCheck className="h-[18px] w-[18px] text-gv-good" /> : <Chip tone={confTone[item.confidence]}>{item.confidence}</Chip>}
      </span>
      <span className="col-span-2 text-[14px] text-gv-fg2">{item.value}</span>
      {!ok && (
        <span className="col-span-2 flex flex-wrap items-center gap-1.5">
          {no ? (
            <span className="text-[13.5px] text-gv-fg3">Rejected · will not be tracked</span>
          ) : item.conflict ? (
            <>
              <Chip tone="warn" dot={false}>Conflict</Chip>
              <Btn size="sm" onClick={onConflict}>Resolve conflict</Btn>
            </>
          ) : (
            <>
              <Btn size="sm" icon={<Check />} onClick={onConfirm}>Confirm</Btn>
              <Btn size="sm" onClick={onEdit}>Edit</Btn>
              <Btn size="sm" variant="ghost-danger" onClick={onReject}>Reject</Btn>
            </>
          )}
        </span>
      )}
    </motion.div>
  );
}

