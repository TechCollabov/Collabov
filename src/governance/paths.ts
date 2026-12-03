/** Routes for the Phase 1 governance workspace. Everything lives under /app. */
export const P = {
  start: '/app/start',
  home: '/app',
  engagement: (tab = 'summary') => `/app/engagements/northbridge/${tab}`,
  suppliers: '/app/suppliers',
  addSupplier: '/app/suppliers/add',
  importContracts: '/app/contracts/import',
  reviewContract: '/app/contracts/review',
  evidence: '/app/delivery/milestone-2',
  exception: '/app/exceptions/EX-0142',
  approvals: '/app/approvals',
  keyDates: '/app/key-dates',
  intake: '/app/demand/new',
  compass: '/app/demand/compass',
  serviceReview: '/app/governance/december-review',
  supplierHome: '/app/supplier',
  inviteCustomer: '/app/supplier/invite',
  supplierEvidence: '/app/supplier/evidence',

  // Phase 2 — money, change, disputes, risk, lifecycle, sourcing, reputation
  commitments: '/app/commitments',
  invoices: '/app/invoices',
  invoice: '/app/invoices/NB-2026-12',
  creditClaim: '/app/credits/CC-014',
  spend: '/app/spend',
  change: '/app/changes/CR-007',
  dispute: '/app/disputes/DS-003',
  incident: '/app/risk/arden-incident',
  compliance: '/app/compliance',
  licences: '/app/licences',
  renewal: (tab = 'decision') => `/app/renewals/northbridge/${tab}`,
  sourcing: (tab = 'evaluation') => `/app/sourcing/azure-migration/${tab}`,
  review: '/app/suppliers/pixel-forge/review',
  supplierImprove: '/app/supplier/improve',
  supplierInvoices: '/app/supplier/invoices',
  supplierChange: '/app/supplier/changes/CR-011',

  // Settings
  plan: '/app/settings/plan',
  privacySettings: (tab = 'requests') => `/app/settings/privacy/${tab}`,

  // Reference
  architecture: (tab = 'workflows') => `/app/reference/architecture/${tab}`,
} as const;

export const isSupplierPath = (pathname: string) => /^\/app\/supplier(\/|$)/.test(pathname);
