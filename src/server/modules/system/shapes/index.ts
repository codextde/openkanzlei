import { books } from './books.ts'
import { office } from './office.ts'
import { payroll } from './payroll.ts'
import { settings } from './settings.ts'
import type { Shapes } from './shape.ts'
import { trade } from './trade.ts'

/** Every column with JSON of the tables that are read in: "table.column" and what must be in it. test/admin/shapes.test.ts fails for one that is missing. */
export const shapes: Shapes = { ...books, ...payroll, ...office, ...trade, ...settings }

/** Plain text in columns whose name holds JSON in another table, and a state the program only compares as a text. */
export const noJson = new Set([
  'amlChecks.owners', 'auditRuns.state', 'bankAccounts.holder', 'buildCertificates.office', 'buildPartners.office', 'costRunLines.receiver', 'documentValues.value', 'dutyFiles.content', 'filingAssessments.delivery', 'hrAbsences.certificate',
  'hrTalks.review', 'legalMatters.court', 'legalMatters.summary', 'legalMessages.recipient', 'marginBookings.buyer', 'marginSales.buyer', 'payAccidentProofs.office', 'payFiles.receiver', 'payLevyClaims.kept', 'payLevyClaims.record', 'payRecurring.months', 'postItems.delivery',
  'publicBudgets.report', 'publicGoods.buyer', 'publicMortgages.entry', 'researchProjects.certificate', 'returnDemands.delivery', 'svSent.record', 'taxAssessments.delivery', 'taxFieldDocuments.taken', 'tillTransactions.data',
])
