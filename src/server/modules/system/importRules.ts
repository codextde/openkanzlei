/**
 * What happens to every table with data of a client when the client is read into another installation or merged into another client.
 *
 * Ids get new values, so everything that holds one is named here:
 * - columns with a foreign key: found in the schema, not named;
 * - columns and JSON keys called like `documentId`, `entryIds`, `createdBy`: `refs` and `isPerson`, in any table and at any depth;
 * - the exceptions of single tables: `columns`;
 * - texts that hold ids, like "filing:88": `texts`.
 * test/admin/importRules.test.ts fails for a table, a column or a text nobody has decided about.
 */
import { readPapers } from '../../../core/hr/logbookDls.ts'

export const taken = new Set(
  `clients fiscalYears
  accountOverrides batches clientCharts costCenters entries partners postings documents
  bookingTemplates recurring batchTotals entryNotes
  approvalSteps approvalVotes bookingMemory documentEntries documentMessages documentRuns documentRunSteps documentRunVotes documentTags documentValues documentVersions
  bankAccounts bankLinks bankMandates bankPayments bankRecalls bankRepeats bankReturns bankRules bankRuns bankStatements bankTransactions
  opAllowances opClearings opConfirmations opDunningLetters opDunningLines opDunningRuns opInterest opInterestLines opItems opMatches opPartners opVat
  assetBookings assetCountItems assetCounts assetDeductionUses assetDeductions assetEvents assetFiles assetGrants assetLifeTables assetLives assetPriceSplits assetReserveUses assetReserves assetRuns assetSources assets leases loanStatements loans
  reportChecks reportRuns reportShifts reportTalks reportTemplates
  vatAssetYears vatAssets vatIdChecks vatIdQueue vatReturns filingAssessments filingLog filings
  carryQueue closingDeferrals closingEvents closingNotes closingPapers closingPoints closingProvisionYears closingProvisions closingPublications closingSteps closingVersions closingWork closings shareholders taxonomyMappings partnerAssets partnerEntries
  employeeChanges employeeDocuments employees payAbsences payCarry payClaims payLoans payMovements payNotices payAccidentProofs payPaid payPlans payRecalc payRecurring payRuns payStatements payslips wageTypes payBonusPools payFundReports payHolidayCarry payShortTime payShortTimeClaims payTariffs payPensionNotices payInsurerAnswers payRequests payDebtorStatements payDisabilityProofs payDisabilityYears paySurveyMonths payCashLines payFiles payClaimNotes payLevyClaims payAnswers svSendings svSent
  hrAbsences hrApplicantEvents hrApplicantFiles hrApplicants hrBalances hrBonuses hrChanges hrCourses hrDeletions hrDrives hrExpenses hrFileAccess hrGoals hrModels hrOpenings hrPaperStates hrPositions hrProfiles hrReminders hrSheets hrShifts hrTalks hrTrainings hrTrips hrVehicles hrYears
  taxAssessments taxDistributions taxDues taxEntries taxFieldDocuments taxItems taxLosses taxPayments taxReceipts taxReturnLog taxReturns taxScenarios
  amlChecks clientContacts clientMails clientNotes clientPapers deadlineLog deadlines documentRequests engagementMonths engagements firmTasks postItems requestItems returnDemands taskLog taskSteps
  babTemplates businessPlans costAllocations costAssignments costCenterInfo costKeys costPlans costRules costRunLines costRuns imputedCosts liquidityItems liquidityMoves priceCalculations
  buildCertificates buildLabour buildPartners buildProjects buildRetentions buildSteps buildSupplements buildValuations buildWithheld devSites devStages devUnits devValuations farmAverages farmCrops farmCropYears farmGains farmHerds farmMoves farmParcels farmPayments farmStock
  healthDays healthDoctors healthPrescriptions healthRules healthWork hotelMeals hotelMonths hotelSplits industryPacks churchActivities churchActivityYears churchAssets churchCapital churchShifts retailSettlements retailStocks estateDues estateLeases estateMeters estateObjects estatePlans estateReadings estateStatements estateTerms estateUnits
  npAccounts npAllowances npCenters npDonations npDues npEntries npFees npHelperYears npHelpers npKeys npMembers npMoves npReceipts npReserves npRuns npUses
  publicActivities publicAdditions publicArrestActs publicArrests publicAssets publicBankBalances publicBases publicBudgetChanges publicBudgetLines publicBudgets publicCourtFiles publicDays publicDisclosures publicErrands publicFeeCalcs publicFrames publicGoods publicGrants publicItems publicLandCases publicLevyRuns publicLives publicMeasures publicMortgages publicNotices publicObjects publicOrders
  publicPaymentRuns publicPayments publicPlans publicPools publicProducts publicRates publicReliefs publicReminders publicRequests publicReservations publicSales publicSeizures publicServices publicSettlements publicTariffs publicTexts publicVatKeys publicYieldReturns publicYields
  articlePrices articles numberCounters priceLists salesCustomers salesDocs salesExpenses salesInstalments salesLines salesProjects salesRates salesTimes salesWorkers stockMoves subscriptions
  marginBookings marginItems marginSales marginTripCosts marginTrips
  cashBooks cashCleared cashClosings cashCounts cashEntries cashReports cashTemplates cashTills tillClosings tillFiles tillLines tillReceipts tillRegisters tillTransactions tillUnits
  exchangeControls exchangeExports exchangeGuids exchangeImportItems exchangeImports exchangeMappings exchangeMoves exchangeSent exchangeTerms exchangeWaiting exchangeProposals procedureDocs
  auditCorrections auditFiles auditFindings auditPapers auditRequests auditRisks auditSigns auditRuns auditSampleItems auditSamples auditSteps auditSources auditSourceRows auditSourceFindings
  approvalAnswers approvals portalAttachments portalMessages portalRequestFiles portalRequests portalShares portalThreads
  advisoryCases advisoryNotices estateCases estateLater charges chargeLetters
  dutiesDone dutyAnswers dutyFiles dutyQuantities dutyReports intrastatLines drinkTaxFiled drinkTaxRows drinkTaxYears energyClaims energyPeriods energyUse energyYears researchCosts researchHours researchProjects researchYears landProperties landDues landFacts landNotices landRates landRemissions
  withholdingCertificates withholdingEmptied withholdingIgnored withholdingOptions withholdingOrders withholdingParties withholdingPayments withholdingReturns
  legalAssessments legalClaimEntries legalClaims legalDictations legalDocuments legalEnforcements legalFees legalHearings legalMatters legalMessages legalNotes legalParties legalReceived`.split(/\s+/),
)

const access = 'Personen, Zugänge und Rechte'
const logins = 'Zugangsdaten zu Banken und Postfächern'
const links = 'Offene Einladungen und Links'
const fees = 'Angebote, Honorarrechnungen, Arbeitszeiten, Auslagen und Fremdgeld der bisherigen Kanzlei'
const group = 'Konzernabschlüsse und Vergleichsgruppen, weil sie mehrere Mandanten verbinden'
const chats = 'Unterhaltungen mit dem Assistenten'
const signals = 'Benachrichtigungen und Leseprotokolle'
const dates = 'Angebotene Zeiten und Termine mit der bisherigen Kanzlei'
const practice = 'Rundschreiben und Qualitätsprüfungen der bisherigen Kanzlei'

/** Tables that stay where they are, with the reason people read before they import. */
export const left: Record<string, string> = {
  clientAccess: access, peopleGroups: access, clientGroupMembers: access, exchangeAuditors: access, exchangeConnections: access, exchangeCalls: access, exchangeDeliveries: access, documentAccess: access, documentFlows: access, publicOfficers: access,
  bankEbics: logins, bankEbicsLog: logins, documentMailboxes: logins,
  svKeys: 'Zertifikate für die Sozialversicherung, sie gelten für die bisherige Kanzlei', svInbox: 'Abgeholte Dateien der Annahmestellen, die Rückmeldungen daraus kommen mit',
  svReleases: 'Freigaben für das Zertifikat der bisherigen Kanzlei',
  hrJoiners: links, hrJobFeeds: links, intakes: links, intakeFiles: links, waitingAccess: links,
  feeInvoices: fees, feeLines: fees, feePayments: fees, feeDeductions: fees, feeDunnings: fees, feeExpenses: fees, offers: fees, workTimes: fees, workTimers: fees,
  legalTimes: fees, legalExpenses: fees, legalInvoices: fees, legalMoney: fees, legalMoneyBooks: fees, legalOutlays: fees,
  consolidationGroups: group, groupMembers: group, groupLinks: group, groupRates: group, groupFigures: group, groupSteps: group, groupStocks: group, groupAdjustments: group, groupReports: group, reportGroupMembers: group, publicBodies: group, publicBodyYears: group, publicGroupYears: group, publicValuations: group,
  assistantCalls: chats, assistantChats: chats, assistantMessages: chats, assistantDrafts: chats,
  notices: signals, portalReads: signals, viewLog: signals, webhookDeliveries: signals, documentDisposalItems: signals,
  appointmentSlots: dates, appointments: dates,
  mailingRecipients: practice, qmFindings: practice,
  salesTimers: 'Gerade laufende Stoppuhren',
  auditLog: 'Das Änderungsprotokoll als Tabelle; es liegt danach als Datei bei den Belegen',
}

/** Rows of the whole firm that a client needs. Matched by name in the new installation, created when missing. */
export const shared: Record<string, { where: string; child?: { table: string; column: string } }> = {
  ownCharts: { where: 'id IN (SELECT chartId FROM clientCharts WHERE clientId = $clientId)', child: { table: 'ownChartAccounts', column: 'chartId' } },
  documentTypes: { where: 'id IN (SELECT typeId FROM documents WHERE clientId = $clientId)' },
  engagementTypes: { where: 'id IN (SELECT orderTypeId FROM engagements WHERE clientId = $clientId)' },
  bwaSchemes: { where: "'own:' || id = (SELECT json_extract(settings, '$.bwaScheme.key') FROM clients WHERE id = $clientId)" },
}

/** Name of a column or JSON key → the table its number belongs to. */
export const refs: Record<string, string> = {
  clientId: 'clients', fiscalYearId: 'fiscalYears', entryId: 'entries', entryIds: 'entries', partnerId: 'partners', employeeId: 'employees', engagementId: 'engagements',
  documentId: 'documents', xmlDocumentId: 'documents', pictureId: 'documents', proofId: 'documents', answerId: 'documents', duplicateOf: 'documents', typeId: 'documentTypes', flowId: 'documentFlows',
  assetId: 'assets', childId: 'assets', eventId: 'assetEvents', copyOf: 'assetEvents', reserveId: 'assetReserves', loanId: 'loans',
  postId: 'postItems', extensionPostId: 'postItems', nextId: 'firmTasks', filingId: 'filings', itemId: 'opItems', priceListId: 'priceLists', cashEntryId: 'cashEntries', countId: 'cashCounts',
  docId: 'salesDocs', articleId: 'articles', rootLineId: 'salesLines', subscriptionId: 'subscriptions', claimId: 'payClaims',
  salesDocId: 'salesDocs', matterId: 'legalMatters', feeId: 'legalFees', keyId: 'costKeys', orderId: 'publicOrders',
}
/** Columns and JSON keys with the number of a person. */
export const isPerson = (name: string): boolean => /^(by|people|leadId|userId|forUserId|assignedTo)$|[a-z]By$/.test(name)

export interface Around {
  row: Record<string, unknown>
  /** New number of a row; null when it does not come along. */
  find(table: string, id: number): number | null
  /** A field of another row of the same client, before the change. */
  peek(table: string, id: unknown, column: string): unknown
  /** What becomes of a text with a number that no rule knows; without it, it is marked as a stranger's. */
  unknown?(text: string): string
}
type Rule = string | ((value: unknown, a: Around) => unknown)

const inText = (table: string) => (value: unknown, a: Around) => {
  const id = Number(value)
  const next = Number.isSafeInteger(id) ? a.find(table, id) : null
  return next === null ? `fremd:${value}` : String(next)
}
const itemTables: Record<string, string> = { partner: 'partners', cost: 'costCenters', recurring: 'recurring', document: 'documents', control: 'exchangeControls', year: 'fiscalYears', entry: 'entries' }

/** "table.column" or "table.column:jsonKey" → the table of its number, or how to rewrite it. A JSON key with {} behind it holds an object whose own keys are numbers. */
export const columns: Record<string, Rule> = {
  'approvalSteps.people': 'users', 'documentRunSteps.people': 'users', 'documentRunSteps.groups': 'documentGroups', 'legalMessages.documents': 'documents', 'legalMessages.record:personIds': 'legalParties', 'legalEnforcements.documents': 'documents', 'legalEnforcements.input:claimIds': 'legalClaims',
  'assetBookings.refId': (v, a) => a.find({ asset: 'assets', grant: 'assetGrants', lease: 'leases', loan: 'loans' }[a.row.source as string] ?? '', v as number),
  'withholdingPayments.orderId': 'withholdingOrders',
  // The address of the public page belongs to this installation: over there it is a draft again.
  'hrOpenings.token': () => null, 'hrOpenings.publishedAt': () => null,
  'auditRuns.state:last': 'entries',
  // Lines of books from another program: their numbers belong to auditSourceRows.
  'auditSourceFindings.entryIds': (v) => v, 'auditSourceFindings.key': (v) => v,
  // Samples of customers and suppliers hold the partner, or the account number when there is none.
  'auditSampleItems.ref': (v, a) => (/^(customers|suppliers)$/.test(String(a.peek('auditSamples', a.row.sampleId, 'source'))) ? (String(v) === a.row.account ? v : a.find('partners', v as number)) : a.find('entries', v as number)),
  'auditFindings.key': (v, a) => {
    if (a.row.kind === 'cashLarge') return inText('entries')(v, a)
    if (a.row.kind === 'night' || a.row.kind === 'user') return inText('users')(v, a)
    const own = new Set(JSON.parse(String(a.row.entryIds ?? '[]')) as number[])
    return a.row.kind === 'duplicate' ? String(v).split(':').map((x) => (own.has(Number(x)) ? inText('entries')(x, a) : x)).join(':') : v
  },
  // The program finds the batches of an import by their name.
  'batches.name': (v, a) => (a.row.origin === 'import' ? String(v).replace(/^Import (\d+)/, (_, id) => `Import ${a.find('exchangeImports', Number(id)) ?? `(${id})`}`) : v),
  'devUnits.earlierDocIds': 'salesDocs', 'devValuations.rows:unitId': 'devUnits',
  'documents.data:filing': 'filings', 'documents.data:taxReturn': 'taxReturns',
  'estateDues.entryIds': (v, a) => JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(String(v)) as Record<string, number>).map(([part, id]) => [part, a.find('entries', id)]))),
  'estateStatements.data:advances{}': 'estateLeases', 'estateStatements.result:leaseId': 'estateLeases', 'estateStatements.result:unitId': 'estateUnits',
  'exchangeExports.files:ids': 'documents',
  'exchangeImportItems.key': (v, a) => (itemTables[a.row.entity as string] ? inText(itemTables[a.row.entity as string]!)(v, a) : v),
  'exchangeSent.key': (v, a) => (a.row.entity === 'partner' ? v : inText(itemTables[a.row.entity as string] ?? '')(v, a)),
  // A posting as it was handed over: a list whose 22nd value is the document.
  'exchangeSent.data': (v, a) => {
    if (a.row.entity !== 'entry') return v
    const list = JSON.parse(String(v)) as unknown[]
    return typeof list[21] === 'number' ? JSON.stringify(list.with(21, a.find('documents', list[21]))) : v
  },
  'npDues.feeId': 'npFees',
  // Papers of a car that nobody can read would keep the list of cars from opening.
  'hrVehicles.papers': (v) => { const papers = readPapers(v); return papers && JSON.stringify(papers) },
  'payBonusPools.data:ratings{}': 'employees', 'clients.settings:numbers{}': 'employees',
  'payslips.data:loanId': 'payLoans',
  'researchCosts.data:hours{}': 'researchProjects',
  'publicLevyRuns.data:objectId': 'publicObjects', 'publicNotices.lines:objectId': 'publicObjects',
  'publicPaymentRuns.lines:itemId': 'publicItems', 'publicReliefs.items': 'publicItems', 'publicReminders.items:id': 'publicItems', 'publicRequests.claims:items': 'publicItems',
  'publicDisclosures.feeItemId': 'publicItems', 'publicLandCases.feeItemId': 'publicItems', 'publicSales.paymentId': 'publicPayments', 'publicSettlements.paymentId': 'publicPayments', 'publicSettlements.runId': 'publicPaymentRuns', 'publicSettlements.pairId': 'publicSettlements',
  'taxReturns.data:client': 'clients', 'taxReturns.filedData:client': 'clients', 'taxReturns.data:parent': 'clients', 'taxReturns.filedData:parent': 'clients',
  'taxReturns.groupParent': 'clients',
  // What was handed in, compared digit by digit with today: [payment, party, …].
  'withholdingReturns.lines': (v, a) => JSON.stringify((JSON.parse(String(v)) as [number, number, ...unknown[]][]).map(([payment, party, ...rest]) => [a.find('withholdingPayments', payment), a.find('withholdingParties', party), ...rest])),
}

/** Ids of entries in a tax return that stand for a partner or another client. */
const taxEntries = ['s{shareholders}', 'buch-org-{clients}', 'buch-ort-{clients}', 'buch-ort-{clients}-*', 'buch-{shareholders}', 'buch-{shareholders}-*', 'p{clients}', 'p{clients}-*', '*']

/**
 * Texts with ids. {table} is a number of that table, * is anything; the first line that fits counts.
 * What fits no line and holds a number gets "fremd:" in front: it must not point to a stranger by accident.
 */
export const texts: Record<string, string[]> = {
  'entries.origin': [
    'reversal:{entries}', 'hotel:rate:{entries}', 'finance:{entries}', 'import:{exchangeImports}:*', 'recurring:{recurring}:*', 'bank:{bankTransactions}', 'payment:{bankPayments}', 'payment:*', 'payroll:{payRuns}', 'trip:{hrTrips}', 'cash:{cashEntries}',
    'asset:event:{assetEvents}', 'asset:grant:{assets}', 'asset:capture:{assets}', 'asset:run:{assetRuns}', 'asset:loan:{loans}:*', 'asset:lease:{leases}', 'asset:reserve:{assetReserves}', 'costing:imputed:{imputedCosts}:*',
    'opos:clear:{opClearings}', 'opos:interest:{opInterest}', 'opos:allowance:{fiscalYears}', 'opos:vat:undo:{entries}', 'opos:vat:{opMatches}', 'tax:payment:{taxPayments}', 'tax:distribution:{taxDistributions}',
    'carry:{fiscalYears}:*', 'build:valuation:{fiscalYears}', 'dev:valuation:{fiscalYears}', 'dev:claim:{devUnits}', 'church:capital:{churchCapital}', 'church:shifts:{fiscalYears}', 'farm:stock:{fiscalYears}:*', 'farm:vat:*', 'retail:*', 'practice:{feeInvoices}', 'legal:money:{legalMoney}',
    'np:dues:{npRuns}', 'np:donation:{npDonations}', 'np:move:{npMoves}',
    'public:asset:{publicAssets}:g{publicGrants}:*', 'public:asset:{publicAssets}:*', 'public:assetout:{publicAssets}', 'public:assetmove:{publicAssets}', 'public:fee:{publicFeeCalcs}', 'public:town:*', 'public:vat:*', 'public:item:{publicItems}', 'public:run:{publicLevyRuns}', 'public:payment:{publicPayments}', 'public:pay:{publicSettlements}', 'public:vatdue:{publicSettlements}', 'public:clear:{publicSettlements}',
    'closing:deferrals:{closingDeferrals}', 'closing:interest:{loans}', 'closing:provisions:{closingProvisions}:*', 'closing:*', 'invoice:retention:{buildRetentions}:due:{entries}', 'invoice:retention:{buildRetentions}:*', 'invoice:{salesDocs}', 'advance:{salesDocs}:{entries}', 'advance:{salesDocs}:*', 'audit:{auditCorrections}', 'connect:{exchangeProposals}',
    'margin:item:{marginItems}:*', 'margin:sale:{marginSales}:price:{marginSales}', 'margin:sale:{marginSales}:paid:{entries}', 'margin:sale:{marginSales}:paid:{entries}:*', 'margin:sale:{marginSales}:back:{entries}', 'margin:sale:{marginSales}:back:{entries}:*', 'margin:sale:{marginSales}:*', 'margin:total:*',
    'margin:trip:{marginTrips}:price:{marginBookings}:*', 'margin:trip:{marginTrips}:paid:{entries}:*', 'margin:trip:{marginTrips}:back:{entries}:*', 'margin:trip:{marginTrips}:*', 'margin:cost:{marginTripCosts}:*', 'margin:booking:{marginBookings}:*',
    'vat:split:*', 'vat:15a:advance:dev:{devUnits}', 'vat:15a:annual:dev:{devUnits}', 'vat:15a:advance:{vatAssets}:*', 'vat:15a:annual:{vatAssets}:*', 'vat:15a:*', 'oss:*', 'hotel:*', 'vat:*:*:{vatReturns}',
  ],
  'approvals.ref': ['filing:{filings}', 'tax:{taxReturns}', 'accounts:{fiscalYears}', 'euer:{fiscalYears}', 'payments:{clients}:*', 'manual:*', 'offer:{offers}', 'paper:{clientPapers}', 'demo:past:{documents}'],
  // What an order pays: a tax return or the withholding tax of a business.
  'publicOrders.purpose': ['vat:*:{vatReturns}', 'capital:{publicActivities}:*'],
  'bankPayments.releaseRef': ['payments:{clients}:*'],
  'bankPayments.ref': ['practice:{feeInvoices}', 'estate:due:{estateDues}', 'np:dues:{npRuns}:{npMembers}:*', 'build48:{buildWithheld}', 'payroll:{payRuns}:fund:*', 'payroll:{payRuns}:net:{employees}', 'payroll:{payRuns}:to:{employees}:*', 'payroll:{clients}:sv:*', 'payroll:{clients}:lst:*', 'document:{documents}', 'trip:{hrTrips}', 'tax:{taxDues}:*', 'vat:*:*:{vatReturns}'],
  'payPaid.ref': ['payroll:{payRuns}:fund:*', 'payroll:{payRuns}:net:{employees}', 'payroll:{payRuns}:to:{employees}:*', 'payroll:{clients}:sv:*', 'payroll:{clients}:lst:*'],
  'payCashLines.ref': ['payroll:{payRuns}:fund:*', 'payroll:{payRuns}:net:{employees}', 'payroll:{payRuns}:to:{employees}:*', 'payroll:{clients}:sv:*', 'payroll:{clients}:lst:*'],
  'portalRequests.ref': ['closing:point:{closingPoints}', 'tax:{taxReturns}:special:s{shareholders}', 'tax:{taxReturns}:*', 'entry:{entries}', 'posting:{entries}:*'],
  'deadlines.ref': [
    'return:{clients}:other:{taxReturns}', 'return:{clients}:kapest:{taxDistributions}', 'return:{clients}:*', 'taxdue:{clients}:{taxDues}', 'assessment:{clients}:{taxAssessments}:court', 'assessment:{clients}:{taxAssessments}', 'filingAssessment:{clients}:{filingAssessments}',
    'payment:{clients}:*', 'prepayment:{clients}:*', 'interest:{clients}:*', 'accounts:{clients}:*', 'publication:{clients}:*', 'payroll:{clients}:*', 'lsta:{clients}:*', 'sv:{clients}:*', 'ustva:{clients}:*', 'ustsva:{clients}:*', 'zm:{clients}:*', 'oss:{clients}:*',
    'legal:{legalMatters}:limitation:{legalClaims}', 'legal:{legalMatters}:order:{legalClaims}', 'legal:{legalMatters}:*', 'post:{postItems}', 'aml:{amlChecks}', 'paper:{clientPapers}',
    'estate:{estateCases}:later:{estateLater}', 'estate:{estateCases}:*', 'kug:{payShortTime}:*', 'svz:{clients}:*', 'debtor:{clients}:{payClaims}', 'disability:{clients}:*', 'survey:{clients}:*', 'duty:{clients}:*', 'relief:drinks:{clients}:*', 'relief:energy:{clients}:*', 'relief:research:{clients}:*', 'relief:transparency:{clients}:*', 'withholding:{clients}:bescheinigung-{withholdingCertificates}-*', 'withholding:{clients}:bau-{withholdingParties}-*', 'withholding:{clients}:anordnung-{withholdingOrders}-*', 'withholding:{clients}:*',
    'public:capital:{clients}:{publicActivities}:*',
    'return:land:{landFacts}', 'return:land-remission:{landRemissions}', 'objection:land:{landNotices}', 'payment:land:{landDues}',
  ],
  // The pay table of a person: one of ours, or one the firm has typed in.
  'employeeChanges.patch:table': ['own:{payTariffs}', '*'],
  'clients.settings:key': ['own:{bwaSchemes}', '*'],
  // The line of a table of useful lives: one the client has typed in, or the number of the official one.
  'assets.afaNo': ['{assetLifeTables}/*', '*'],
  // The sphere of an account, a cost centre or an entry: fixed, or a key that splits it.
  'npAccounts.target': ['key:{npKeys}', '*'], 'npCenters.target': ['key:{npKeys}', '*'], 'npEntries.target': ['key:{npKeys}', '*'],
  'withholdingReturns.key': ['bau-{withholdingParties}-*', 'anordnung-{withholdingOrders}-*', '*'], 'withholdingEmptied.key': ['bau-{withholdingParties}-*', 'anordnung-{withholdingOrders}-*', '*'],
  // Partners in the return of a partnership, subsidiaries and partnerships that are clients themselves, and the lines that come from the books.
  ...Object.fromEntries(['data', 'filedData'].flatMap((c) => ['id', 'partner'].map((key) => [`taxReturns.${c}:${key}`, taxEntries]))),
  'taxFieldDocuments.path': [...taxEntries.slice(0, -1).map((id) => `*/${id}${id.endsWith('*') ? '' : '/*'}`), ...['p{clients}/*', 'p{clients}-*'].map((id) => `partnership:*/${id}`), '*'],
  'taxItems.key': ['special:s{shareholders}', '*'],
  'firmTasks.ref': ['legal:{legalMatters}:receipt:{legalReceived}', 'legal:{legalMatters}:*'],
  'payAbsences.ref': ['leave:{hrAbsences}'], 'payAbsences.sameRef': ['leave:{hrAbsences}'],
  'payMovements.ref': ['trip:{hrTrips}:*', 'time:payout:{hrBalances}', 'time:{employees}:*', 'goal:{employees}:*', 'lob:*:{employees}', 'retirement:{employees}:*', 'retirement:{employees}', 'credit:{employees}:*', 'credit:{employees}', 'file:*:{employees}:*:*'],
  'hrReminders.ref': ['document:{employees}:{documents}:*', 'training:{employees}:{hrCourses}:*', 'certificate:{employees}:{hrAbsences}', '*:{employees}:*'],
  'liquidityMoves.ref': ['opos:{entries}', 'entry:{recurring}:*', 'own:{liquidityItems}:*', 'vat:*', 'payroll:*', 'plan:*', 'rec:*'],
  'exchangeMoves.state:skipped': ['opening:{fiscalYears}', 'bookings:{fiscalYears}', 'control:{fiscalYears}'],
  'notices.href': ['/m/{clients}/*', '/m/{clients}', '*'],
  'firmTasks.link': ['/m/{clients}/belege/{documents}', '/m/{clients}/freigaben/{approvals}', '/m/{clients}/nachrichten/{portalThreads}', '/m/{clients}/*', '/m/{clients}', '/mandanten?id={clients}', '/akten/{legalMatters}', '/akten/{legalMatters}?*'],
  'taskSteps.link': ['/m/{clients}/*', '/m/{clients}'],
}

/** Columns that look like a reference or a JSON with ids and are none. */
export const plain = new Set(
  `bankTransactions.parts bankTransactions.bankRef bankTransactions.mandateRef closingSteps.key payNotices.key payAccidentProofs.key partners.mandateRef legalClaims.orderRef legalClaims.titleRef legalMatters.courtRef legalParties.ref`.split(' '),
)

/** Emptied on import: the names of other clients of the old firm, and who was working on what at that moment. */
export const emptied = ['legalMatters.conflicts', 'legalMatters.conflictNote', 'documents.lockedAt', 'documents.lockNote']

/** Personal data stored encrypted with the key of the installation: readable in the export, encrypted anew on import. Any other encrypted value is a login and stays behind. */
export const encrypted = new Set(['hrApplicantFiles.body'])

/** Texts that must be unique in the whole installation; a taken one gets the client's number behind it. */
export const unique = ['deadlines.ref', 'firmTasks.ref', 'approvals.ref', 'portalRequests.ref', 'legalMatters.number']
