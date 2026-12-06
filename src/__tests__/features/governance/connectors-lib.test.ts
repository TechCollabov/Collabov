import { describe, expect, it } from 'vitest';
import {
  authorizeUrl, changeNoteHtml, envelopeDefinition, envelopeOutcome, mapJiraIssue, needsRefresh, toBase64, toTokens,
} from '../../../../supabase/functions/gov-connectors/lib';

const input = {
  change_ref: 'CR-0007', title: 'Weekend <cover>', ccn_text: 'Add weekend cover.\n\nFrom 1 March.', organisation: 'Halden & Co',
  signers: [{ name: 'Alice Admin', email: 'alice@halden.example' }, { name: 'Sam Supplier', email: 'sam@northbridge.example' }],
};

describe('Connector provider details', () => {
  it('asks Jira and DocuSign for least-privilege scopes', () => {
    const j = new URL(authorizeUrl('jira', { clientId: 'cid', redirectUri: 'https://x/cb', state: 's1' }));
    expect(j.host).toBe('auth.atlassian.com');
    expect(j.searchParams.get('scope')).toBe('read:jira-work offline_access');
    expect(j.searchParams.get('state')).toBe('s1');
    const d = new URL(authorizeUrl('docusign', { clientId: 'cid', redirectUri: 'https://x/cb', state: 's2' }));
    expect(d.host).toBe('account-d.docusign.com');
    expect(d.searchParams.get('scope')).toBe('signature extended');
    expect(new URL(authorizeUrl('docusign', { clientId: 'c', redirectUri: 'r', state: 's', docusignEnv: 'production' })).host).toBe('account.docusign.com');
  });

  it('keeps the old refresh token when a refresh does not rotate it, and refreshes a minute early', () => {
    const t = toTokens({ access_token: 'a2', expires_in: 3600 }, 1_000, { access_token: 'a1', refresh_token: 'r1', expires_at: 0 });
    expect(t).toEqual({ access_token: 'a2', refresh_token: 'r1', expires_at: 3_601_000 });
    expect(needsRefresh(t, 3_560_000)).toBe(true);
    expect(needsRefresh(t, 3_000_000)).toBe(false);
    expect(() => toTokens({})).toThrow(/no access token/);
  });

  it('maps a Jira issue, and flags one without the status field', () => {
    expect(mapJiraIssue({ key: 'OPS-1', fields: { summary: 'S', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
      assignee: { displayName: 'Sam' }, duedate: '2027-02-01', updated: '2027-01-02T10:00:00.000+0000' } }, 'https://halden.atlassian.net/'))
      .toEqual({ summary: 'S', status: 'In Progress', status_category: 'indeterminate', assignee: 'Sam', due_date: '2027-02-01',
                 updated: '2027-01-02T10:00:00.000+0000', url: 'https://halden.atlassian.net/browse/OPS-1' });
    expect(mapJiraIssue({ key: 'OPS-1', fields: { summary: 'S' } })).toEqual({ fields: 'missing' });
  });

  it('builds the change note with escaped text and one signing anchor per signer', () => {
    const html = changeNoteHtml(input);
    expect(html).toContain('Weekend &lt;cover&gt;');
    expect(html).toContain('Halden &amp; Co');
    expect(html).toContain('/sig1/');
    expect(html).toContain('/sig2/');
    const env = envelopeDefinition(input, { base64: toBase64(html), name: 'Change note CR-0007', extension: 'html' });
    expect(env.status).toBe('sent');
    expect(env.recipients.signers.map(s => [s.routingOrder, s.email])).toEqual([['1', 'alice@halden.example'], ['2', 'sam@northbridge.example']]);
    expect(env.recipients.signers[1].tabs.signHereTabs[0]).toMatchObject({ anchorString: '/sig2/' });
    const pdf = envelopeDefinition(input, { base64: 'x', name: 'n.pdf', extension: 'pdf' });
    expect(pdf.recipients.signers[0].tabs.signHereTabs[0]).toMatchObject({ pageNumber: '1' });
  });

  it('encodes UTF-8 to base64 and reads expiry from a voided envelope', () => {
    expect(atob(toBase64('£5'))).toBe(String.fromCharCode(0xc2, 0xa3, 0x35));
    expect(envelopeOutcome({ status: 'voided', voidedReason: 'Envelope has expired' }).status).toBe('expired');
    expect(envelopeOutcome({ status: 'Completed' }).status).toBe('completed');
  });
});
