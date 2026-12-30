/** What other modules use of the fixed assets, leases and loans. */
export { assetSchedule, type ScheduleAmounts, type ScheduleRow } from './spiegel.ts'
export { bookDepreciation, depreciationDue, type DueItem, type DueOptions, type RunOptions, type RunResult, undoRun } from './due.ts'
export { loanTerms, type LoanTermsRow } from './loans.ts'
export { type LeaseObligation, leaseObligations } from './leases.ts'
export type { AssetBook } from './types.ts'
export { type LifeTable, type LifeTableInput, lifeTables, saveLifeTable } from './lifeTables.ts'
