import { useState } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, Check, HelpCircle, Minus, X } from 'lucide-react';
import { COMPLIANCE, COMPLIANCE_SUPPLIERS, INCIDENT_IMPACT, LICENCES, type ComplianceCell } from '../../data2';
import { useShell } from '../../context';
import { Btn, Chip, Field, KV, Note, OptionCard, PageHeader, Panel, Stepper } from '../../ui';
import { cx, gbp, inputClass, softSpring, td, th } from '../../lib';

/* ====================== P2.7 Supplier incident and portfolio impact ====================== */

type IncidentDecision = 'monitor' | 'restrict' | 'suspend' | 'stepin' | 'exit' | 'accept';
const DECISIONS: [IncidentDecision, string, string, boolean][] = [
  ['monitor', 'Monitor', 'Keep working; re-check in 10 business days.', false],
  ['restrict', 'Restrict', 'No new work orders; existing work continues. Needs Risk & Compliance and the vendor lead.', true],
  ['suspend', 'Suspend', 'Blocks new work orders and awards; new invoices are held for Risk & Compliance. Needs both approvers.', true],
  ['stepin', 'Invoke step-in', 'Use the step-in rights in clause 24 to take over the SOC service.', true],
  ['exit', 'Start exit', 'Open an exit plan for every Arden engagement.', true],
  ['accept', 'Accept the risk', 'Record a rationale and a review date no more than 12 months away.', false],
];

const monthsBetween = (iso: string) => {
  const d = new Date(iso);
  const now = new Date('2026-12-02');
  return (d.getFullYear() - now.getFullYear()) * 12 + (d.getMonth() - now.getMonth()) + (d.getDate() > now.getDate() ? 0.01 : 0);
};

export function SupplierIncident() {
  const { toast } = useShell();
  const [decision, setDecision] = useState<IncidentDecision>('restrict');
  const [review, setReview] = useState('2027-12-15');
  const reviewTooLate = decision === 'accept' && monthsBetween(review) > 12;

  return (
    <>
      <PageHeader
        eyebrow="Phase 2 · supplier incident · screening event"
        title={<span className="flex flex-wrap items-center gap-2">Arden Security · winding-up petition filed <Chip tone="bad">High</Chip></span>}
        sub="Reported by the screening provider on 28 Nov 2026. Facts confirmed by Rachel Wu (Risk & Compliance) on 1 Dec."
      />
      <Stepper steps={['Confirm facts', 'Assess impact', 'Decide', 'Notify owners']} current={3} />

      <Panel pad={false} className="mb-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-[18px] pb-1 pt-4">
          <h3 className="text-[15.5px] font-semibold">Everything exposed to Arden Security</h3>
          <span className="text-[13.5px] text-gv-fg3">Subcontractor link: Northwatch Ltd (SOC analysts)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[14.5px]">
            <thead><tr>{['Engagement', 'Contract value', 'Open invoice lines', 'Unaccepted work', 'Data access', 'Next key date'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {INCIDENT_IMPACT.map(r => (
                <tr key={r.engagement} className="[&:last-child>td]:border-b-0">
                  <td className={td}><b>{r.engagement}</b></td>
                  <td className={cx(td, 'tabular-nums')}>{r.value}</td>
                  <td className={cx(td, 'tabular-nums')}>{r.openInvoices}</td>
                  <td className={td}>{r.unaccepted}</td>
                  <td className={td}>{r.access.startsWith('Privileged') ? <Chip tone="bad" dot={false}>{r.access}</Chip> : r.access}</td>
                  <td className={td}>{r.keyDate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-4 border-t-[0.5px] border-gv-line px-[18px] py-3 text-[14px]">
          <span>3 engagements · <b className="tabular-nums">£98,400</b> contract value</span>
          <span><b className="tabular-nums">£14,200</b> in open invoice lines</span>
          <span>3 engagement owners will be notified</span>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {DECISIONS.map(([k, t, d, two]) => (
            <OptionCard key={k} selected={decision === k} onSelect={() => setDecision(k)} title={<span className="flex items-center justify-between gap-2">{t}{two && <Chip dot={false}>2 approvers</Chip>}</span>} description={d} />
          ))}
        </div>
        <Panel className="flex flex-col gap-3">
          <h3 className="text-[15.5px] font-semibold">Decision record</h3>
          <Field label="Rationale"><textarea className={cx(inputClass, 'h-auto py-2.5')} rows={3} defaultValue="Privileged SIEM access and an insolvency risk. Restrict while the petition is heard on 14 Jan; prepare step-in." /></Field>
          {decision === 'accept' && (
            <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={softSpring} className="flex flex-col gap-2">
              <Field label="Review date"><input type="date" className={inputClass} value={review} onChange={e => setReview(e.target.value)} /></Field>
              {reviewTooLate && <Note tone="bad" icon="warn">The review date must be no more than 12 months away (by 2 Dec 2027).</Note>}
            </motion.div>
          )}
          {(decision === 'restrict' || decision === 'suspend') && <Note>Approvers: Rachel Wu (Risk & Compliance) and Priya Shah (vendor lead). If the event turns out to be wrong, the same approvers reverse it and every step stays in the audit.</Note>}
          <Btn variant="primary" className="self-end" disabled={reviewTooLate} onClick={() => toast('Decision sent for approval · owners notified once approved')}>Submit for approval</Btn>
        </Panel>
      </div>
    </>
  );
}

/* ====================== P2.8 Compliance matrix ====================== */

const cellStyle: Record<ComplianceCell['state'], { cls: string; label: string; Icon: typeof Check }> = {
  meets: { cls: 'bg-gv-good-soft text-gv-good', label: 'Meets', Icon: Check },
  partial: { cls: 'bg-gv-warn-soft text-gv-warn', label: 'Partial', Icon: AlertTriangle },
  fails: { cls: 'bg-gv-bad-soft text-gv-bad', label: 'Does not meet', Icon: X },
  na: { cls: 'bg-gv-sunk text-gv-fg3', label: "Doesn't apply", Icon: Minus },
  unknown: { cls: 'bg-gv-ai-soft text-gv-ai', label: 'Unknown', Icon: HelpCircle },
};

export function Compliance() {
  const { openInspector, toast } = useShell();
  const open = (req: string, supplier: string, c: ComplianceCell) =>
    openInspector({
      title: req,
      subtitle: supplier,
      body: (
        <div className="flex flex-col gap-3">
          <div><span className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[13.5px] font-semibold', cellStyle[c.state].cls)}>{cellStyle[c.state].label}</span></div>
          <p className="m-0">{c.note}</p>
          {c.expiry && <KV rows={[['Expiry', c.expiry], ['Alerts', '60, 30 and 7 days before expiry']]} />}
          <Note>Applicability is decided by rules on supplier type, data access, work location and engagement model. Evidence is assessed by AI with anchors and confirmed by Risk & Compliance.</Note>
          {(c.state === 'fails' || c.state === 'partial') && <Btn variant="primary" className="self-start" onClick={() => toast('Remediation plan started · owner Rachel Wu')}>Start remediation plan</Btn>}
        </div>
      ),
    });

  return (
    <>
      <PageHeader eyebrow="Phase 2 · compliance · UK core pack (reviewed quarterly)" title="Compliance" sub="What applies to each supplier, why, and whether the evidence is current." aside={<Btn onClick={() => toast('Custom requirement form opens here')}>Add your own requirement</Btn>} />
      <div className="mb-3 flex flex-wrap gap-2">
        {Object.values(cellStyle).map(s => <span key={s.label} className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[13px] font-semibold', s.cls)}><s.Icon className="h-3 w-3" aria-hidden />{s.label}</span>)}
      </div>
      <Panel pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-[14.5px]">
            <thead><tr><th className={th}>Requirement</th>{COMPLIANCE_SUPPLIERS.map(s => <th key={s} className={th}>{s}</th>)}</tr></thead>
            <tbody>
              {COMPLIANCE.map(([req, cells], ri) => (
                <tr key={req} className="[&:last-child>td]:border-b-0">
                  <td className={cx(td, 'font-semibold')}>{req}</td>
                  {cells.map((c, i) => {
                    const s = cellStyle[c.state];
                    return (
                      <td key={i} className={cx(td, 'py-2')}>
                        <motion.button
                          type="button"
                          initial={{ opacity: 0, scale: 0.9 }}
                          animate={{ opacity: 1, scale: 1 }}
                          transition={{ ...softSpring, delay: (ri * 4 + i) * 0.012 }}
                          onClick={() => open(req, COMPLIANCE_SUPPLIERS[i], c)}
                          className={cx('gv-press flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left', s.cls)}
                        >
                          <span className="flex items-center gap-1 text-[13.5px] font-semibold"><s.Icon className="h-3 w-3" aria-hidden />{s.label}</span>
                          {c.expiry && <span className="text-[12.5px] opacity-80">{c.expiry}</span>}
                        </motion.button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Note tone="warn" icon="clock" className="mt-3">Arden Security's ISO 27001 certificate expires on 31 Jan 2027. Alerts went out today; the next are on 1 Jan and 24 Jan, and an exception opens on 1 Feb.</Note>
    </>
  );
}

/* ====================== P2.9 Licences ====================== */

export function Licences() {
  const { toast } = useShell();
  return (
    <>
      <PageHeader eyebrow="Phase 2 · licences for SaaS and AI providers" title="Licences" sub="What you're entitled to, what you use, and when a true-up or over-use is coming." aside={<Btn onClick={() => toast('Usage import opens here')}>Import usage file</Btn>} />
      <div className="flex flex-col gap-3.5">
        {LICENCES.map(l => {
          const latest = l.used[l.used.length - 1];
          const pct = Math.round((latest / l.entitled) * 100);
          const over = latest > l.entitled;
          const under = l.used.slice(-3).every(u => u / l.entitled < 0.7);
          const fmt = (n: number) => (n >= 100000 ? `${(n / 1000000).toFixed(2)}m` : n.toLocaleString('en-GB'));
          return (
            <Panel key={l.product} className="flex flex-col gap-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><h3 className="text-[16.5px] font-semibold">{l.product}</h3><div className="text-[13.5px] text-gv-fg3">{l.provider} · {l.term}{l.trueUp && ` · true-up ${l.trueUp}`}</div></div>
                {over ? <Chip tone="bad">Over entitlement</Chip> : under ? <Chip tone="warn">Possible over-licensing</Chip> : <Chip tone="good">Within entitlement</Chip>}
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                <div className="relative h-3.5 overflow-hidden rounded-full bg-gv-sunk">
                  <motion.div className={cx('h-full rounded-full', over ? 'bg-gv-bad' : under ? 'bg-gv-warn' : 'bg-gv-accent')} initial={{ width: 0 }} animate={{ width: `${Math.min(100, pct)}%` }} transition={{ type: 'spring', stiffness: 90, damping: 18 }} />
                </div>
                <span className="tabular-nums text-[14px]"><b>{fmt(latest)}</b> of {fmt(l.entitled)} {l.unit}s · {pct}%</span>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[13px] text-gv-fg3">Last 4 months: {l.used.map((u, i) => <span key={i} className="rounded-md bg-gv-sunk px-1.5 py-0.5 tabular-nums">{fmt(u)}</span>)}</div>
              {over && <Note tone="bad" icon="warn">Exception raised: {latest - l.entitled} extra {l.unit}s × {gbp(l.unitPrice)} = <b>{gbp((latest - l.entitled) * l.unitPrice)}</b> a month. A draft change request can cover the extra seats.</Note>}
              {under && <Note tone="warn" icon="warn">Under 70% of entitlement for 3 months. Consider reducing seats before the renewal on 1 Feb 2027.</Note>}
              {l.ai && (
                <div className="rounded-xl bg-gv-sunk px-4 py-3">
                  <KV rows={[['Model or tier', l.ai.tier], ['Data retention', l.ai.retention], ['Training use', l.ai.training]]} />
                  {l.ai.change && <Note tone="ai" className="mt-2.5">{l.ai.change}</Note>}
                </div>
              )}
              {l.conversion && <Note>{l.conversion}</Note>}
            </Panel>
          );
        })}
      </div>
    </>
  );
}
