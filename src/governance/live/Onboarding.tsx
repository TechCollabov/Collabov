import { Link } from 'react-router-dom';
import { Check, Circle } from 'lucide-react';
import { useShell } from '../context';
import { useWorkspace } from '../workspace';
import { Btn, Checkbox, Note, PageHeader, Panel } from '../ui';
import { useLoad } from './api';
import { Loaded, useAction } from './parts';
import { dismissChecklist, myEmailPreferences, setEmailPreferences, setupChecklist } from './onboardingApi';

/**
 * The in-app set-up checklist (spec: customer onboarding journey). Steps tick
 * themselves from what the organisation has done; it hides once everything
 * is done, or when an org admin hides it.
 */
export function SetupChecklist() {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const tenant = ws.workspace.id;
  const c = useLoad(() => setupChecklist(tenant), [tenant]);
  const act = useAction(toast);
  const list = c.data;
  if (!list || list.dismissed || list.done === list.total) return null;
  const next = list.steps.find(s => !s.done);
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-[16px] font-semibold">Get set up</h2>
        <span className="text-[13px] text-gv-fg3">{list.done} of {list.total} done</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gv-sunk" role="progressbar" aria-label="Set-up progress" aria-valuemin={0} aria-valuemax={list.total} aria-valuenow={list.done}>
        <div className="h-full bg-gv-accent" style={{ width: `${(list.done / list.total) * 100}%` }} />
      </div>
      <ol className="mt-3 flex flex-col gap-1">
        {list.steps.map(s => (
          <li key={s.key} className="flex items-start gap-2.5 rounded-lg px-1.5 py-1.5">
            {s.done
              ? <Check aria-label="Done" className="mt-0.5 h-4 w-4 flex-none text-gv-good" />
              : <Circle aria-label="To do" className="mt-0.5 h-4 w-4 flex-none text-gv-fg3" />}
            <div className="min-w-0 flex-1">
              {s.done
                ? <span className="text-[14.5px] text-gv-fg3 line-through">{s.title}</span>
                : <Link to={s.link} className={`text-[14.5px] font-medium hover:underline ${s === next ? 'text-gv-accent' : ''}`}>{s.title}</Link>}
              {!s.done && <p className="text-[13px] text-gv-fg2">{s.hint}</p>}
            </div>
          </li>
        ))}
      </ol>
      {ws.hasRole('org_admin') && (
        <div className="mt-2 flex justify-end">
          <Btn size="sm" variant="ghost" type="button" disabled={act.busy}
            onClick={() => void act.run(async () => { await dismissChecklist(tenant); await c.reload(); }, 'Checklist hidden')}>Hide checklist</Btn>
        </div>
      )}
    </Panel>
  );
}

/** Email settings: set-up emails can be switched off; security and transactional emails cannot. */
export function EmailSettings() {
  const { toast } = useShell();
  const prefs = useLoad(myEmailPreferences, []);
  const act = useAction(toast);
  return (
    <>
      <PageHeader title="Email settings" sub="Choose which optional emails Collabov sends you." />
      <Loaded {...prefs}>
        {p => (
          <Panel>
            <Checkbox
              showLabel
              label="Set-up guides and reminders"
              checked={p.onboarding_emails}
              onChange={v => void act.run(async () => { await setEmailPreferences(v); await prefs.reload(); }, v ? 'Set-up emails on' : 'Set-up emails off')}
            />
            <p className="mt-1 pl-7 text-[13.5px] text-gv-fg2">Welcome email, reminders in your first month, and guides to the next step.</p>
            {act.error && <Note tone="bad" icon="warn">{act.error}</Note>}
            <Note className="mt-4">
              Security emails (sign-in, MFA, access changes) and emails about work that needs you (approvals, invitations, notice dates, evidence requests) always come. Choose which notifications you get from the bell.
            </Note>
          </Panel>
        )}
      </Loaded>
    </>
  );
}
