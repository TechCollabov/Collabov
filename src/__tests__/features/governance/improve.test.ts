import { describe, it, expect } from 'vitest';
import { HELP_ARTICLES, improveTips } from '@/governance/live/Insights';

describe('Supplier Improve guidance', () => {
  it('points at late evidence, breaches and rework from the supplier’s own figures', () => {
    const tips = improveTips({ evidence_on_time_pct: 60, sla_breached: 2, acceptances: 10, first_time_acceptances: 5 });
    expect(tips.join(' ')).toMatch(/Evidence arrives late/);
    expect(tips.join(' ')).toMatch(/service level was breached/);
    expect(tips.join(' ')).toMatch(/more than one try/);
  });
  it('compares with the cohort without naming anyone', () => {
    const tips = improveTips({ evidence_on_time_pct: 95 }, { evidence_on_time_pct: 98 });
    expect(tips.some(t => /behind similar suppliers/.test(t))).toBe(true);
  });
  it('says so when nothing stands out', () => {
    expect(improveTips({ evidence_on_time_pct: 100, sla_breached: 0 })).toHaveLength(1);
  });
});

describe('Help centre', () => {
  it('has at least 30 guides with slugs the analytics server accepts', () => {
    expect(HELP_ARTICLES.length).toBeGreaterThanOrEqual(30);
    for (const a of HELP_ARTICLES) expect(a.slug).toMatch(/^[A-Za-z0-9_.:/-]{1,64}$/);
    expect(new Set(HELP_ARTICLES.map(a => a.slug)).size).toBe(HELP_ARTICLES.length);
  });
});
