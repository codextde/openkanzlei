import { type Db, json } from '../../db.ts'
import type { Area } from '../../module.ts'
import { left, shared } from './importRules.ts'
import { type Cell, columnsOf, targetOf } from './importRows.ts'
import { moveTables } from './moveTables.ts'
import type { ScopedTable } from './scope.ts'

const settings: Partial<Record<Area, string>> = {
  rewe: 'assets margin opos public', bank: 'bank', auftrag: 'invoicing', lohn: 'payroll payroll.fundNotice payroll.payGap payroll.survey hr hrPlan hrApplicants hrRetention', steuern: 'vat taxes.payees', abschluss: 'closing ebilanz',
}
/** What a document says about the row it belongs to. What the reader found and what the firm noted stays. */
const documentKeys = ['payment', 'salesDocId', 'taxReturn', 'year', 'month', 'kind', 'fiscalYearId', 'version']

function pick(text: string, keys: string[]): Record<string, unknown> {
  const all = json<Record<string, unknown> | null>(text, null) ?? {}
  return Object.fromEntries(keys.flatMap((k) => (all[k] === undefined ? [] : [[k, all[k]]])))
}
/** The PINs for the accident insurers are logins. */
function ownSettings(text: string, areas: Area[]): string {
  const found = pick(text, areas.flatMap((a) => settings[a]?.split(' ') ?? [])) as Record<string, unknown> & { payroll?: { bg?: { others?: object[] } } | null }
  return JSON.stringify(found.payroll?.bg ? { ...found, payroll: { ...found.payroll, bg: { ...found.payroll.bg, pin: '', ...(found.payroll.bg.others ? { others: found.payroll.bg.others.map((o) => ({ ...o, pin: '' })) } : {}) } } } : found)
}

/** Fields that hold both the client's own and the firm's: only what is named goes out, and only that is read in. */
const cut: Record<string, (value: string, areas?: Area[]) => string> = {
  'clients.settings': (v, areas = Object.keys(settings) as Area[]) => ownSettings(v, areas),
  'documents.data': (v) => JSON.stringify(pick(v, documentKeys)),
}
const filed = (column: string) => `CASE WHEN filedAt IS NOT NULL THEN ${column} END`
/** SQL in place of a field: of a tax return only what was handed in, not what the firm is working on. */
const instead: Record<string, string> = {
  'taxReturns.data': "COALESCE(filedData, '{}')", 'taxReturns.status': "CASE WHEN filedAt IS NULL THEN 'open' WHEN status = 'assessed' THEN status ELSE 'filed' END",
  'taxReturns.payable': filed('payable'), 'taxReturns.total': filed('total'), 'taxReturns.filingId': filed('filingId'),
  // Amounts already moved into a return that stays behind have to be moved again.
  'taxReceipts.takenAt': 'CASE WHEN returnId IN (SELECT id FROM taxReturns WHERE filedAt IS NOT NULL) THEN takenAt END',
}

const own = (table: string, areas: Area[]) => (moveTables[table] && areas.includes(moveTables[table].area) ? moveTables[table] : null)
const base = (t: ScopedTable, rows?: string) => (rows ? `(${t.where}) AND ${rows}` : `(${t.where})`)

/** Papers of authorities and contracts that hang on rows the client gets, and proofs of its approvals. They are the client's, whether the firm has shared them or not; `internal` holds one back. */
const papers = 'taxAssessments filingAssessments filings loans leases assets procedureDocs npReceipts retailSettlements payDebtorStatements publicOrders publicLevyRuns publicNotices publicReliefs publicReminders publicPlans publicSeizures publicErrands publicRequests publicDays publicDisclosures publicSales publicMortgages publicArrests publicArrestActs publicLandCases publicServices'.split(' ')
/** Second letters of the same step, such as the copy for the debtor. */
const morePapers: Record<string, string[]> = { publicSeizures: ['copyId', 'liftId'], publicErrands: ['reportId'], publicDisclosures: ['recordId', 'entryId'], publicSales: ['noticeId', 'statementId'], publicMortgages: ['copyId', 'clearedId'], publicArrests: ['liftId'], publicArrestActs: ['copyId', 'liftId'], publicLandCases: ['copyId', 'claimId', 'endId'], publicServices: ['subjectId', 'proofId'] }
export const papersSql = (all: ScopedTable[], areas: Area[]): string =>
  all.flatMap((t) => {
    const columns = t.table === 'approvals' ? ['proofId'] : papers.includes(t.table) ? ['documentId', ...(morePapers[t.table] ?? [])] : []
    return own(t.table, areas) ? columns.map((column) => `SELECT ${column} FROM "${t.table}" WHERE ${base(t, moveTables[t.table]!.rows)}`) : []
  }).join(' UNION ') || 'SELECT NULL'

/** The tables a client takes along. A row that cannot be without another one goes only with it; $documents is the list of the documents in the export. */
export function moveView(db: Db, all: ScopedTable[], areas: Area[]): ScopedTable[] {
  const scoped = new Map(all.map((t) => [t.table, t]))
  const found = new Map<string, string>()
  const whereOf = (table: string): string => {
    const known = found.get(table)
    if (known) return known
    const open = own(table, areas)
    if (!open) return '0'
    const keys = new Set(db.all<{ name: string }>('SELECT name FROM pragma_table_info(?) WHERE pk > 0', [table]).map((c) => c.name))
    const needs = columnsOf(db, table).flatMap((c) => {
      const parent = c.required || keys.has(c.name) ? targetOf(table, c) : null
      return !parent || parent === table || parent === 'users' || parent === 'clients' || shared[parent] ? [] : [`("${c.name}" = 0 OR "${c.name}" IN (SELECT id FROM "${parent}" WHERE ${whereOf(parent)}))`]
    })
    const where = [base(scoped.get(table)!, open.rows), ...(table === 'documents' ? ['id IN (SELECT value FROM json_each($documents))'] : []), ...needs].join(' AND ')
    found.set(table, where)
    return where
  }
  return all.flatMap((t) => {
    const open = own(t.table, areas)
    if (!open) return []
    const values = Object.fromEntries(open.columns.flatMap((c) => (instead[`${t.table}.${c}`] ? [[c, instead[`${t.table}.${c}`]!]] : [])))
    return [{ ...t, columns: t.columns.filter((c) => c === 'clientId' || open.columns.includes(c)), values, where: whereOf(t.table) }]
  })
}

/** Applied to every value on the way out and on the way in. */
export const cutValue = (place: string, value: Cell, areas?: Area[]): Cell => (typeof value === 'string' && cut[place] ? cut[place](value, areas) : value)

const notes = 'Interne Notizen und Rückfragen, Aufgaben, Fristen und Post der bisherigen Kanzlei'
const contracts = 'Aufträge, Vollmachten, Identitätsprüfungen und Akten der Rechtsberatung'
const work = 'Arbeitspapiere: Abschlussarbeiten, Planungen, Kostenrechnung, Beratungen und Prüfungen'
const tools = 'Buchungsvorlagen, wiederkehrende Buchungen, gelernte Regeln und Protokolle des Datenaustauschs'
const papersOf = 'Frühere Fassungen, Schlagwörter und interne Freigaben von Dokumenten'
const staff = 'Dateien von Bewerbern, das Zugriffsprotokoll der Personalakten und Angaben zur Art einer Krankheit'
/** Tables another installation could read in, but that a client does not get: they are the work of the old firm. */
export const stays: Record<string, string> = Object.fromEntries(
  Object.entries({
    [notes]: 'entryNotes documentMessages clientNotes clientMails clientContacts deadlines deadlineLog firmTasks taskLog taskSteps postItems returnDemands documentRequests requestItems',
    [contracts]: 'engagements engagementMonths clientPapers amlChecks legalAssessments legalClaimEntries legalClaims legalDictations legalDocuments legalEnforcements legalFees legalHearings legalMatters legalMessages legalNotes legalParties legalReceived',
    [work]: `closings closingEvents closingNotes closingPapers closingPoints closingSteps closingWork taxItems taxReturnLog taxScenarios filingLog vatIdQueue opConfirmations assetPriceSplits reportChecks reportShifts reportTalks reportTemplates
      babTemplates businessPlans costAllocations costAssignments costCenterInfo costKeys costPlans costRules costRunLines costRuns imputedCosts liquidityItems liquidityMoves priceCalculations advisoryCases advisoryNotices charges chargeLetters dutyReports dutyFiles
      auditCorrections auditFiles auditFindings auditPapers auditRequests auditRisks auditRuns auditSampleItems auditSamples auditSigns auditSourceFindings auditSourceRows auditSources auditSteps`,
    [tools]: 'bookingTemplates recurring bankRules bookingMemory taxonomyMappings exchangeControls exchangeExports exchangeGuids exchangeImportItems exchangeImports exchangeMappings exchangeMoves exchangeProposals exchangeSent exchangeTerms exchangeWaiting',
    [papersOf]: 'documentVersions documentTags documentValues documentRuns documentRunSteps documentRunVotes approvalSteps approvalVotes',
    [staff]: 'hrApplicantFiles hrFileAccess',
  }).flatMap(([reason, tables]) => tables.split(/\s+/).map((t) => [t, reason])),
)
/** What people read before they take over a client from its own export. */
export const staysBehind: string[] = [...new Set(Object.values(stays)), 'Erklärungen, Meldungen und Abschlüsse, die noch nicht fertig oder abgegeben sind', left.feeInvoices!, 'Das Änderungsprotokoll der bisherigen Kanzlei']
