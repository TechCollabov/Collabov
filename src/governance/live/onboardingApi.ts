import { gov } from '../workspace';
import { fail } from './api';

export interface ChecklistStep { key: string; title: string; hint: string; link: string; done: boolean }
export interface Checklist { kind: 'customer' | 'supplier'; dismissed: boolean; steps: ChecklistStep[]; done: number; total: number }

export async function setupChecklist(tenant: string): Promise<Checklist> {
  const { data, error } = await gov.rpc('setup_checklist', { p_tenant: tenant });
  if (error) fail(error);
  return data as Checklist;
}
export async function dismissChecklist(tenant: string, dismiss = true) {
  const { error } = await gov.rpc('dismiss_setup_checklist', { p_tenant: tenant, p_dismiss: dismiss });
  if (error) fail(error);
}
export async function myEmailPreferences(): Promise<{ onboarding_emails: boolean }> {
  const { data, error } = await gov.rpc('my_email_preferences');
  if (error) fail(error);
  return data as { onboarding_emails: boolean };
}
export async function setEmailPreferences(onboarding: boolean) {
  const { error } = await gov.rpc('set_email_preferences', { p_onboarding_emails: onboarding });
  if (error) fail(error);
}
