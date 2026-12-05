import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, Trash2 } from 'lucide-react';
import { P } from '../paths';
import { useShell } from '../context';
import { Btn, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, softSpring, td, th } from '../lib';

/* P1.26 Privacy, data requests and support access — UI only, example data. */

type Tab = 'requests' | 'account' | 'workspace' | 'support';
const TABS: [Tab, string][] = [['requests', 'Data requests'], ['account', 'My account'], ['workspace', 'Workspace data'], ['support', 'Support access']];

interface DataRequest { ref: string; who: string; type: string; received: string; due: string; status: string; tone: 'good' | 'warn' | 'bad' | 'accent'; note?: string }
const REQUESTS: DataRequest[] = [
  { ref: 'DSR-012', who: 'J. Patel · Northbridge engineer named in timesheets', type: 'Access', received: '25 Nov 2026', due: '25 Dec 2026', status: 'In progress', tone: 'accent' },
  { ref: 'DSR-011', who: 'L. Brennan · former Pixel Forge contractor', type: 'Erasure', received: '18 Nov 2026', due: '18 Dec 2026', status: 'Partly refused', tone: 'warn', note: 'Name kept on 3 signed timesheets and invoice KD-1107 under legal hold for dispute DS-003. Contact details deleted.' },
  { ref: 'DSR-009', who: 'Sam Okafor · Halden user', type: 'Portability', received: '2 Oct 2026', due: '2 Nov 2026', status: 'Completed 14 Oct', tone: 'good' },
];

export default function PrivacySettings() {
  const { tab = 'requests' } = useParams();
  const navigate = useNavigate();
  const active = (TABS.some(([k]) => k === tab) ? tab : 'requests') as Tab;
  return (
    <>
      <PageHeader eyebrow="Settings" title="Privacy and data" sub="Data requests, your own account, what happens to workspace data, and who from Collabov support can see it." />
      <Tabs id="privacy" items={TABS} value={active} onChange={k => navigate(P.privacySettings(k), { replace: true })} />
      <AnimatePresence mode="wait">
        <motion.div key={active} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={softSpring}>
          {active === 'requests' && <Requests />}
          {active === 'account' && <MyAccount />}
          {active === 'workspace' && <WorkspaceData />}
          {active === 'support' && <SupportAccess />}
        </motion.div>
      </AnimatePresence>
    </>
  );
}

function Requests() {
  const { toast, openInspector } = useShell();
  const open = (r: DataRequest) =>
    openInspector({
      title: `${r.ref} · ${r.type}`,
      subtitle: r.who,
      body: (
        <div className="flex flex-col gap-3">
          <KV rows={[['Received', r.received], ['Due', `${r.due} (one month)`], ['Status', r.status], ['Identity', 'Confirmed by email on the received date']]} />
          {r.note && <Note tone="warn" icon="warn">{r.note}</Note>}
          <Note>Halden Group controls this data, and Collabov processes it on Halden's behalf. Halden decides the response; Collabov helps by finding and exporting the records.</Note>
          <Btn variant="primary" className="self-start" onClick={() => toast('Records found in 4 engagements · export ready for review')}>Find records for this person</Btn>
        </div>
      ),
    });
  return (
    <>
      <Panel pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[14.5px]">
            <thead><tr>{['Ref', 'Person', 'Request', 'Received', 'Due', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {REQUESTS.map(r => (
                <tr key={r.ref} onClick={() => open(r)} className="cursor-pointer transition-colors hover:bg-gv-sunk [&:last-child>td]:border-b-0">
                  <td className={cx(td, 'gv-mono')}>{r.ref}</td>
                  <td className={td}>{r.who}</td>
                  <td className={td}>{r.type}</td>
                  <td className={cx(td, 'tabular-nums')}>{r.received}</td>
                  <td className={cx(td, 'tabular-nums')}>{r.due}</td>
                  <td className={td}><Chip tone={r.tone}>{r.status}</Chip></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Note className="mt-3">Requests arrive from the public data rights page or from your own users. The deadline is one month from receipt; it can be extended by two months for complex requests if the person is told within the first month.</Note>
    </>
  );
}

function MyAccount() {
  const { toast } = useShell();
  const [confirmText, setConfirmText] = useState('');
  const [step, setStep] = useState<'idle' | 'confirm' | 'requested'>('idle');
  const ready = confirmText.trim().toLowerCase() === 'delete my account';
  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
      <Panel className="flex flex-col gap-3">
        <h3 className="text-[15.5px] font-semibold">Download my data</h3>
        <p className="m-0 text-gv-fg2">A copy of your profile, sign-in history, notification settings and the messages and approvals you made, as JSON and CSV.</p>
        <Btn icon={<Download />} className="self-start" onClick={() => toast('Export requested · we email a download link within 24 hours')}>Request my data</Btn>
      </Panel>
      <Panel className="flex flex-col gap-3">
        <h3 className="text-[15.5px] font-semibold text-gv-bad">Delete my account</h3>
        <ul className="m-0 list-disc pl-4 text-[14px] text-gv-fg2">
          <li>Your sign-in, profile and notification settings are deleted within 30 days.</li>
          <li>Approvals and decisions you made stay on Halden Group's records with your name, because they are part of signed contract history. Halden Group controls them.</li>
          <li>If you are the only workspace admin, assign another admin first.</li>
        </ul>
        <AnimatePresence mode="wait">
          {step === 'idle' && (
            <motion.div key="idle" exit={{ opacity: 0 }}>
              <Btn variant="danger" icon={<Trash2 />} onClick={() => setStep('confirm')}>Delete my account</Btn>
            </motion.div>
          )}
          {step === 'confirm' && (
            <motion.div key="confirm" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0 }} transition={softSpring} className="flex flex-col gap-2.5">
              <Field label='Type "delete my account" to confirm'>
                <input className={inputClass} value={confirmText} onChange={e => setConfirmText(e.target.value)} aria-label="Confirm account deletion" />
              </Field>
              <div className="flex gap-2">
                <Btn onClick={() => { setStep('idle'); setConfirmText(''); }}>Cancel</Btn>
                <Btn variant="danger" disabled={!ready} onClick={() => { setStep('requested'); toast('Account deletion scheduled · you can cancel for 14 days'); }}>Delete permanently</Btn>
              </div>
            </motion.div>
          )}
          {step === 'requested' && (
            <motion.div key="done" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <Note tone="warn" icon="clock">Deletion scheduled for 16 Dec 2026. Sign in before then to cancel it.</Note>
            </motion.div>
          )}
        </AnimatePresence>
      </Panel>
    </div>
  );
}

const RETENTION: [string, string][] = [
  ['Signed contracts, SOWs and change notes', '6 years after the engagement ends'],
  ['Invoices and finance exports', '6 years after the end of the financial year'],
  ['Evidence and acceptance decisions', '6 years after the engagement ends'],
  ['Messages and comments', '2 years after the engagement ends'],
  ['Audit log', '7 years'],
  ['Uploaded documents marked "legal hold"', 'Until the hold is released'],
];

function WorkspaceData() {
  const { toast } = useShell();
  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <Panel className="flex flex-col gap-3">
        <h3 className="text-[15.5px] font-semibold">Export the whole workspace</h3>
        <p className="m-0 text-gv-fg2">Every engagement, contract, SOW line, evidence file, decision and audit entry, in open formats (JSON, CSV and the original documents).</p>
        <Btn icon={<Download />} className="self-start" onClick={() => toast('Workspace export started · workspace admins are emailed when it is ready')}>Export workspace</Btn>
        <div className="h-px bg-gv-line" />
        <h3 className="text-[15.5px] font-semibold">When your subscription ends</h3>
        <p className="m-0 text-[14px] text-gv-fg2">You have 30 days to export. After that, workspace data is deleted within 90 days, except backups, which expire on their 35-day cycle. A deletion certificate is sent to the workspace owner.</p>
      </Panel>
      <Panel pad={false}>
        <h3 className="px-[18px] pb-1 pt-4 text-[15.5px] font-semibold">Retention schedule</h3>
        <table className="w-full border-collapse text-[14.5px]">
          <thead><tr><th className={th}>Record</th><th className={th}>Kept for</th></tr></thead>
          <tbody>{RETENTION.map(([r, k]) => <tr key={r} className="[&:last-child>td]:border-b-0"><td className={td}>{r}</td><td className={td}>{k}</td></tr>)}</tbody>
        </table>
        <p className="px-[18px] pb-4 text-[13px] text-gv-fg3">Example periods for the UI. The real schedule is set with your solicitor.</p>
      </Panel>
    </div>
  );
}

function SupportAccess() {
  const { toast } = useShell();
  const [sessions, setSessions] = useState([{ who: 'Collabov support · Hannah', scope: 'Read-only · Northbridge engagement', until: 'Expires today 17:00', reason: 'Ticket #2231: SLA report import error' }]);
  return (
    <div className="flex flex-col gap-3.5">
      <Panel pad={false}>
        <h3 className="px-[18px] pb-1 pt-4 text-[15.5px] font-semibold">Active support sessions</h3>
        {sessions.length === 0 ? (
          <p className="px-[18px] pb-4 text-gv-fg3">No open support sessions.</p>
        ) : (
          <table className="w-full border-collapse text-[14.5px]">
            <thead><tr>{['Who', 'Access', 'Reason', 'Ends', ''].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {sessions.map(s => (
                <tr key={s.who} className="[&>td]:border-b-0">
                  <td className={td}><b>{s.who}</b></td><td className={td}>{s.scope}</td><td className={td}>{s.reason}</td><td className={td}>{s.until}</td>
                  <td className={td}><Btn size="sm" variant="danger" onClick={() => { setSessions([]); toast('Support access ended'); }}>End now</Btn></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      <Note>Collabov staff can see your workspace only when an admin grants a time-limited session for a ticket. Every action they take is in the audit log.</Note>
    </div>
  );
}
