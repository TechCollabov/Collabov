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
} as const;

export const isSupplierPath = (pathname: string) => pathname.startsWith('/app/supplier');
