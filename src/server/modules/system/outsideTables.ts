import type { Area } from '../../module.ts'

export interface OutsideTable {
  /** Read right the person needs. */
  area: Area
  /** Only these fields go along. */
  columns: string
  /** Only these rows; knows $clientId, $userId and $areas (JSON list of the readable areas). */
  rows?: string
}

const mine = 'area IN (SELECT value FROM json_each($areas))'
const threads = `SELECT id FROM portalThreads WHERE ${mine}`
const approvals = `status <> 'withdrawn' AND ${mine}`

/**
 * What people of the client may take along: their own books, documents and what was exchanged with them.
 * Everything that is not named here stays in the firm, also every table and field added later.
 */
export const outsideTables: Record<string, OutsideTable> = {
  clients: { area: 'stammdaten', columns: 'id number name legalForm chart accountLength profitMethod vatMethod vatPeriod vatExtension fiscalYearStart state taxNumber taxId vatId taxOffice street zip city country email phone contact industry registerCourt registerNumber tradeTaxRate bankName iban bic creditorId since until' },
  fiscalYears: { area: 'stammdaten', columns: 'id name start end status' },

  portalThreads: { area: 'stammdaten', columns: 'id area subject status createdAt lastAt', rows: mine },
  portalMessages: { area: 'stammdaten', columns: 'id threadId userId side text at', rows: `internal = 0 AND threadId IN (${threads})` },
  portalAttachments: { area: 'stammdaten', columns: 'messageId documentId', rows: `messageId IN (SELECT id FROM portalMessages WHERE internal = 0 AND threadId IN (${threads}))` },
  portalRequests: { area: 'stammdaten', columns: 'id area kind title text due status answer answeredBy answeredAt createdAt', rows: mine },
  portalRequestFiles: { area: 'stammdaten', columns: 'requestId documentId', rows: `requestId IN (SELECT id FROM portalRequests WHERE ${mine})` },
  portalShares: { area: 'stammdaten', columns: 'id documentId area folder side note createdAt seenAt', rows: mine },
  approvals: { area: 'stammdaten', columns: 'id area title message documentId sha due needed status requestedAt proofId', rows: approvals },
  approvalAnswers: { area: 'stammdaten', columns: 'id approvalId userId name email decision comment method at sha hash', rows: `approvalId IN (SELECT id FROM approvals WHERE ${approvals})` },
  appointments: { area: 'stammdaten', columns: 'id at minutes subject place video status createdAt', rows: 'guestId = $userId' },
  notices: { area: 'stammdaten', columns: 'id title createdAt readAt', rows: 'userId = $userId' },

  documents: { area: 'belege', columns: 'id sha name mime size kind folder status title number date dueDate partnerId partnerName amount currency keepUntil createdAt bookedAt' },

  batches: { area: 'rewe', columns: 'id fiscalYearId name start end status committedAt' },
  entries: { area: 'rewe', columns: 'id fiscalYearId batchId date amount side account contra taxKey doc1 doc2 text discount cost1 cost2 quantity dueDate serviceDate vatId country vatRate currency fxAmount fxRate documentId book phase reversal reversalOf journalNo hash createdAt' },
  postings: { area: 'rewe', columns: 'id entryId fiscalYearId date phase book account debit credit vatCode vatBase cost1 cost2 quantity' },
  partners: { area: 'rewe', columns: 'id kind account name contact street zip city country email phone vatId taxNumber iban bic customerNumber termDays discountDays discountPercent mandateRef mandateDate' },
  accountOverrides: { area: 'rewe', columns: 'nr name basedOn' },
  costCenters: { area: 'rewe', columns: 'id dimension nr name active' },
  opItems: { area: 'rewe', columns: 'id fiscalYearId entryId account type state date docDate dueDate docKey amount rest dunningLevel' },
  opMatches: { area: 'rewe', columns: 'id debitId creditId amount date endedBy' },
  opDunningRuns: { area: 'rewe', columns: 'id date createdAt cancelledAt' },
  opDunningLetters: { area: 'rewe', columns: 'id runId account partnerId name email level open interest fee flatFee payUntil documentId sentAt sentTo' },
  opDunningLines: { area: 'rewe', columns: 'id letterId itemId doc1 date dueDate open interest' },
  assets: { area: 'rewe', columns: 'id number name account type state acquired cost takeoverDate plans cost1 cost2 location serial supplier documentNo documentId afaNo quantity disposalDate disposalKind proceeds' },
  assetEvents: { area: 'rewe', columns: 'id assetId type date amount createdAt' },
  assetBookings: { area: 'rewe', columns: 'id fiscalYearId source refId kind book amount entryId' },
  loans: { area: 'rewe', columns: 'id name lender contractNo purpose documentId account interestAccount terms collateral' },
  leases: { area: 'rewe', columns: 'id name lessor contractNo object documentId start months every payment special vatRate account' },
  cashBooks: { area: 'rewe', columns: 'id name account start opening kind active' },
  cashEntries: { area: 'rewe', columns: 'id bookId date kind amount text receipt splits documentId number closingId reversalOf reason entryIds createdAt' },
  cashCounts: { area: 'rewe', columns: 'id bookId date pieces total expected countedBy createdAt' },
  cashClosings: { area: 'rewe', columns: 'id bookId date opening income expense balance countId hash closedAt' },
  cashReports: { area: 'rewe', columns: 'id bookId register number date cases payments total documentId entryId cancelled createdAt' },
  cashTills: { area: 'rewe', columns: 'id kind serial maker model software version tseKind tseSerial place acquired started retired reportedAt' },
  reportRuns: { area: 'rewe', columns: 'id fiscalYearId month title comment documentId publishedAt', rows: 'publishedAt IS NOT NULL' },
  marginItems: { area: 'rewe', columns: 'id number name kind source lot flat boughtOn price inputTax inputRate seller contra doc1 articleId documentId goneOn goneWhy' },
  marginSales: { area: 'rewe', columns: 'id itemId kind saleId date price rate buyer contra doc1 docId' },
  marginTrips: { area: 'rewe', columns: 'id number name startsOn endsOn price ownBy own foreignPart ownRate' },
  marginTripCosts: { area: 'rewe', columns: 'id tripId bookingId kind supplier planned amount outside date contra doc1 documentId' },
  marginBookings: { area: 'rewe', columns: 'id tripId kind bookingId date price persons buyer contra doc1 docId' },
  procedureDocs: { area: 'rewe', columns: 'id version validFrom documentId finalAt', rows: 'finalAt IS NOT NULL' },

  bankAccounts: { area: 'bank', columns: 'id kind name account iban bic bankName holder currency startDate startBalance active' },
  bankStatements: { area: 'bank', columns: 'id bankAccountId format number fromDate toDate opening closing lineCount documentId' },
  bankTransactions: { area: 'bank', columns: 'id bankAccountId statementId date valueDate amount name iban bic text type code endToEndId mandateRef creditorId bankRef fee fxCurrency fxAmount returned documentId' },
  bankPayments: { area: 'bank', columns: 'id kind purpose status name iban bic amount currency text date partnerId approvedAt runId endToEndId transactionId createdAt', rows: "(purpose = 'tax' OR (purpose NOT IN ('salary', 'social') AND COALESCE(ref, '') NOT LIKE 'payroll:%') OR 'lohn' IN (SELECT value FROM json_each($areas)))" },
  bankRuns: { area: 'bank', columns: 'id bankAccountId kind scheme messageId date amount currency count sentAt cancelledAt' },

  articles: { area: 'auftrag', columns: 'id number name details category kind unit price cost rate account stock minStock active' },
  priceLists: { area: 'auftrag', columns: 'id name discountPercent' },
  articlePrices: { area: 'auftrag', columns: 'articleId priceListId minQuantity price' },
  salesDocs: { area: 'auftrag', columns: 'id kind status number date partnerId buyer language currency fxRate taxCase deliveryDate periodStart periodEnd dueDate validUntil title intro closing buyerReference orderNumber net tax gross prepaid sourceId documentId xmlDocumentId finalizedAt sentAt sentTo' },
  salesLines: { area: 'auftrag', columns: 'id docId position type articleId articleNumber name details quantity unit unitPrice discountPercent rate net' },
  stockMoves: { area: 'auftrag', columns: 'id articleId date kind quantity cost docId text' },
  subscriptions: { area: 'auftrag', columns: 'id name partnerId template months day nextDate endDate active' },

  vatReturns: { area: 'steuern', columns: 'id kind period figures payable corrected status filedAt reference', rows: "status = 'filed'" },
  filings: {
    area: 'steuern', columns: 'id type period title summary amount corrected status ticket sentAt documentId',
    rows: "status IN ('sent', 'accepted', 'manual') AND CASE WHEN type IN ('LStA', 'LStB') THEN 'lohn' WHEN type = 'EBilanz' THEN 'abschluss' ELSE 'steuern' END IN (SELECT value FROM json_each($areas))",
  },
  taxReturns: { area: 'steuern', columns: 'id year kind title payable filedAt', rows: 'filedAt IS NOT NULL' },
  taxAssessments: { area: 'steuern', columns: 'id returnId kind town year date delivered objectionEnd main soli church credited interest provisional documentId' },
  taxDues: { area: 'steuern', columns: 'id tax town year kind quarter period due main soli church assessmentId' },
  taxPayments: { area: 'steuern', columns: 'id dueId date amount' },

  shareholders: { area: 'abschluss', columns: 'id name firstName role person numerator denominator nominal since until' },
  closingPublications: { area: 'abschluss', columns: 'fiscalYearId way approvedOn sentOn orderNumber publishedOn', rows: 'sentOn IS NOT NULL' },

  employees: { area: 'lohn', columns: 'id number firstName lastName email start end' },
  employeeChanges: { area: 'lohn', columns: 'id employeeId validFrom patch' },
  payRuns: { area: 'lohn', columns: 'id month no status payDate approvedAt lockedAt paidAt' },
  payslips: { area: 'lohn', columns: 'id runId employeeId month payMonth gross tax social net payout cost' },
  payRecurring: { area: 'lohn', columns: 'id employeeId nr quantity rate amount months start end text' },
  payMovements: { area: 'lohn', columns: 'id employeeId month nr day until quantity rate amount text' },
  payAbsences: { area: 'lohn', columns: 'id employeeId kind start end days' },
  payStatements: { area: 'lohn', columns: 'id insurer month total submittedAt' },
  hrShifts: { area: 'lohn', columns: 'id employeeId day start end breaks breakMinutes status' },
  hrAbsences: { area: 'lohn', columns: 'id employeeId kind start end halfStart halfEnd days status' },
  hrTrips: { area: 'lohn', columns: 'id employeeId purpose start end overnight days km status total payout payMonth documentId' },
  hrExpenses: { area: 'lohn', columns: 'id tripId kind day text amount currency fxAmount fxRate paidBy documentId' },
  hrVehicles: { area: 'lohn', columns: 'id employeeId plate name startKm startDate' },
  hrDrives: { area: 'lohn', columns: 'id vehicleId day startKm endKm kind origin destination purpose partner detour corrects cancelled hash' },
}
