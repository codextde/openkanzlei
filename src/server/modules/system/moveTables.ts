import type { Area } from '../../module.ts'
import { outsideTables } from './outsideTables.ts'

export interface MoveTable {
  /** Read right the person needs. */
  area: Area
  /** Only these fields go along; clientId goes along wherever there is one. */
  columns: string[]
  /** Only these rows; knows the same parameters as outsideTables. */
  rows?: string
}

/**
 * What a client may take to another firm, so that the books go on there: "table: fields", by the right it needs.
 * Everything that is not named stays with the old firm, also every table and field added later.
 * Not named on purpose: notes, people of the firm, limits and locks on documents, the kind of an illness.
 * test/admin/moveTables.test.ts fails for a table nobody has decided about, and for a field the other installation cannot do without.
 */
const lists: Partial<Record<Area, string>> = {
  stammdaten: `
    clients: id number name legalForm chart accountLength profitMethod vatMethod vatPeriod vatExtension fiscalYearStart state taxNumber taxId vatId taxOffice street zip city country email phone contact industry registerCourt registerNumber tradeTaxRate bankName iban bic creditorId since until settings
    fiscalYears: id name start end status
    portalThreads: id area subject status createdAt lastAt lastFrom
    portalMessages: id threadId userId side text at
    portalAttachments: messageId documentId
    portalRequests: id area kind title text due status answer answeredBy answeredAt createdAt
    portalRequestFiles: requestId documentId
    portalShares: id documentId area folder side note createdAt seenAt
    approvals: id ref area title message documentId sha due needed status requestedAt proofId
    approvalAnswers: id approvalId userId name email decision comment method at sha hash
  `,
  belege: `
    documents: id sha name mime size kind folder status title number date partnerId partnerName amount currency text data source keepUntil createdAt dueDate bookedAt fxAmount fxRate fxDate
    documentEntries: documentId entryId
  `,
  rewe: `
    accountOverrides: nr name basedOn props hidden source
    clientCharts: chartId
    ownCharts: id name base length createdAt updatedAt
    ownChartAccounts: chartId nr name like main guess props
    costCenters: id dimension nr name active
    partners: id kind account name contact street zip city country email phone vatId taxNumber iban bic customerNumber termDays discountDays discountPercent dunningBlocked paymentBlocked mandateRef mandateDate defaultAccount defaultTaxKey createdAt
    batches: id fiscalYearId name origin start end status committedAt createdAt
    batchTotals: batchId total
    entries: id fiscalYearId batchId date amount side account contra taxKey doc1 doc2 text discount cost1 cost2 quantity dueDate serviceDate vatId country vatRate currency fxAmount fxRate documentId book phase reversal reversalOf origin journalNo hash createdAt createdBy
    postings: id entryId fiscalYearId date phase book account debit credit vatCode vatBase vatRole cost1 cost2 quantity
    carryQueue: fiscalYearId
    opItems: id fiscalYearId entryId account type state date docDate dueDate deferredTo docKey amount rest discountUntil discountPercent vatCode noAuto dunningLevel dunningBlocked collectionAt
    opMatches: id debitId creditId amount date until endedBy clearingId createdAt
    opClearings: id account date createdAt
    opVat: id matchId itemId code net tax entryId back
    opAllowances: fiscalYearId itemId percent reason
    opPartners: account creditLimit consumer
    opDunningRuns: id date createdAt cancelledAt
    opDunningLetters: id runId account partnerId name email level open interest fee flatFee payUntil documentId sentAt sentTo
    opDunningLines: id letterId itemId doc1 date dueDate open interest flatFee level levelBefore
    opInterest: id number date until payUntil account name interest flatFee documentId createdAt
    opInterestLines: id statementId itemId doc1 since until interest flatFee
    assets: id number name account type state acquired cost takeoverDate plans cost1 cost2 costSplit location serial supplier documentNo documentId pictureId afaNo quantity insured condition lastSeen parentId splitDate disposalDate disposalKind proceeds disposalMonth createdAt
    assetEvents: id assetId type date amount data entryIds createdAt
    assetBookings: id fiscalYearId source refId kind book amount runId eventId entryId
    assetRuns: id fiscalYearId to mode perAsset total createdAt
    assetGrants: id assetId date amount method giver eventId entryIds createdAt
    assetSources: id assetId eventId entryId account amount
    assetReserves: id kind sold name date assetId price costs bookValue amount carried urban building extended reason entryIds createdAt
    assetReserveUses: id reserveId kind date amount reduction surcharge assetId eventId entryIds createdAt
    assetDeductions: id fiscalYearId name planned amount profit createdAt
    assetDeductionUses: id deductionId kind fiscalYearId amount reduction assetId createdAt
    assetLifeTables: id name source createdAt
    assetLives: tableId no position groupName item years yearsTo type account
    assetFiles: assetId documentId
    assetCounts: id name date status createdAt closedAt
    assetCountItems: countId assetId result location condition at
    loans: id name lender contractNo purpose documentId account interestAccount feeAccount moneyAccount terms collateral secured createdAt
    loanStatements: loanId fiscalYearId rest interest fees at
    leases: id name lessor contractNo object documentId start months every payment special vatRate account cost1 terms treatment rate assetId loanId createdAt
    cashBooks: id name account start opening kind transfer cardAccount costCenter mapping active createdAt
    cashEntries: id bookId date kind amount text receipt splits costCenter documentId number closingId reversalOf reason entryIds transferredAt createdAt
    cashCounts: id bookId date pieces total expected countedBy entryId createdAt
    cashClosings: id bookId date opening income expense balance countId hash closedAt
    cashReports: id bookId register number date source cases payments total documentId entryId cancelled createdAt
    cashCleared: id cashEntryId entryId kind reason createdAt
    cashTemplates: id name direction account taxKey costCenter position
    cashTills: id kind serial maker software tseKind tseSerial tseCertificate place acquired retired reportedAt retiredReportedAt createdAt model version started tseStarted reason
    tillRegisters: id name serial brand model software
    tillUnits: id serial algorithm compared
    tillFiles: id documentId format name start end closings receipts problems unitId fingerprint device signatures pending revocation createdAt
    tillClosings: id registerId fileId number createdAt date total cash cases payments problems receipts
    tillReceipts: id closingId uid number type name void voids start end operator gross cash discount taxes payments place note unitId tseNumber tseCounter tseError
    tillLines: receiptId position text type quantity price rate gross discount void
    tillTransactions: unitId number fileId clientName start end startCounter endCounter processType data
    reportRuns: id fiscalYearId month title comment documentId sentTo sentAt publishedAt createdAt
    procedureDocs: id version status answers facts changes validFrom documentId createdAt finalAt
    industryPacks: pack settings activatedAt
    buildPartners: partnerId office officeIban
    buildCertificates: id kind partnerId number office validFrom validTo onlyFor checkedOn
    buildProjects: id nr partnerId contract estimate percentDone reverse consumer retentionPercent warrantyMonths acceptedOn finalDocId finalDoc1
    buildSteps: id projectId text percent amount dueDate docId doc1
    buildSupplements: id projectId date text amount agreedOn
    buildRetentions: id projectId direction partnerId doc1 date amount kind dueDate state endedOn guarantor guaranteeNr vatRate deferred reason account createdAt
    buildLabour: id partnerId projectId doc1 docDate paidOn place text labour travel machine material vatRate byTransfer funded documentId
    buildValuations: fiscalYearId rows withAdmin entryIds bookedAt
    buildWithheld: id partnerId doc1 docDate paidOn base amount entryId invoiceId part late declaredOn createdAt
    devSites: id nr street zip city leasehold missing permitOn progress estimate openTax costBefore escrow
    devUnits: id siteId nr name share price partnerId consumer contractOn notaryOn noticeOn releaseOn guaranteed security planned sale handoverOn registeredOn finalDocId earlierDocIds taxEntryId extras
    devStages: id unitId position parts docId amount kept
    devValuations: fiscalYearId rows entryIds bookedAt
    churchActivities: id name sovereign assets lease competition
    churchActivityYears: activityId year turnover profit
    churchAssets: id fiscalYearId account name kind part book market
    churchCapital: id date kind amount giver
    churchShifts: id date name book proceeds costs
    estateObjects: id kind name street zip city cost1 bank books heatShare basis shop limits since
    estateUnits: id objectId nr name area mea
    estateLeases: id unitId partnerId start end persons dueDay collect deposit
    estateTerms: id leaseId from rent costs heating parking reserve
    estateDues: id leaseId month rent costs heating parking reserve doc1 entryIds
    estateMeters: id unitId kind nr
    estateReadings: id meterId date value
    estatePlans: id objectId year lines reserve decidedOn
    estateStatements: id objectId from to data sentOn result entryIds updatedAt
    farmAverages: fiscalYearId method manual
    farmCrops: id fiscalYearId parcelId name place area crop extra sown harvested
    farmCropYears: fiscalYearId relief
    farmGains: id date amount name
    farmHerds: id name animal boughtAs use active
    farmMoves: id herdId date kind count toHerdId
    farmParcels: id name municipality district field parcel area use held partner rent from until
    farmPayments: id year kind amount paidOn
    farmStock: id fiscalYearId kind name quantity unit value
    healthDays: month places days
    healthDoctors: id cost1 name percent
    healthWork: doctorId month hours cases
    healthPrescriptions: id month packs rx other copay fee received entryIds
    healthRules: id account text kind
    hotelMeals: month breakfast main paid adults children
    hotelMonths: month rooms days sold guests covers taxedNights cityTax
    hotelSplits: id date kind input money text doc1 gross entryIds cashEntryId createdAt
    retailSettlements: id platform payoutId date start end currency total amount rows payouts documentId entryIds createdAt bookedAt
    retailStocks: month groupId value
    npAccounts: account target
    npCenters: nr target
    npEntries: entryId target
    npUses: account use
    npKeys: id name shares
    npReserves: id kind name reason goal until
    npMoves: id reserveId date amount
    npReceipts: id nr date donor amount kind documentId cancelledAt reason createdAt
    npDonations: id date kind amount donor street zip city partnerId toAssets goods origin proof basis entryId receiptId
    npFees: id name amount interval prorated account active
    npMembers: id nr name born street zip city email phone joined left feeId payerId partnerId groupName
    npRuns: id name start end dueDate createdAt
    npDues: id runId memberId feeId start amount entryId
    npHelpers: id name kind activity
    npHelperYears: helperId year declaredOn elsewhere
    npAllowances: id helperId date amount entryId
    publicFrames: id base data parts changedAt
    publicProducts: id nr name area group responsible goal active
    publicMeasures: id nr name product start end total
    publicBudgets: id fiscalYearId nr status adoptedOn notifiedOn publishedOn cut liquidityLimit rates concept report
    publicBudgetLines: id budgetId product account measure amount plan1 plan2 plan3 commit1 commit2 commit3
    publicBudgetChanges: id fiscalYearId kind product account measure amount coverProduct coverAccount coverMeasure coverIncome reason status council requestedBy requestedAt decidedAt
    publicReservations: id fiscalYearId kind nr date payYear product account measure amount used partnerId text status createdBy
    publicOrders: id nr direction date due partnerId reference amount text invoice product account measure reservationId documentId status createdBy createdAt determinedAt approvedAt vat share cost purpose
    publicAssets: id nr name account product lifeKey acquired start cost months lifeReason location orderId builtAs movedOn disposedOn disposalNote
    publicAdditions: id assetId date amount orderId
    publicGrants: id assetId name account amount start
    publicLives: id key section name from to source
    publicRates: id key validFrom value law
    publicTariffs: id key name levy unit mode due product law vat
    publicObjects: id kind reference partnerId name data start end
    publicBases: id objectId kind year amount noticeDate
    publicLevyRuns: id year date kind status data count total documentId createdBy createdAt releasedAt
    publicNotices: id runId nr kind year reference partnerId date effective total lines documentId
    publicItems: id direction kind reference partnerId text amount date due originalDue account counter product measure levy objectId year noticeId orderId parentId entryId hold holdUntil reminded enforcedOn cancelled vat tax whole deducted
    publicSettlements: id itemId date amount kind paymentId runId pairId entryId reversed
    publicPayments: id date account amount open name iban text key entryId
    publicPaymentRuns: id direction date account status lines total createdBy createdAt releasedAt confirmedOn
    publicReliefs: id kind reference partnerId items amount plan interest date reason status requestedBy decidedAt documentId
    publicReminders: id date reference partnerId items amount fee surcharge deadline documentId
    publicActivities: id name products accounts sovereign assets lease competition vatRule mapping settling kind lasting lossReason lossSelf lossNote
    publicPlans: id reference partnerId date rates fee endedOn endReason documentId createdBy
    publicSeizures: id nr reference partnerId kind date holder subject amount fee expense servedOn declaration liftedOn liftReason documentId copyId liftId createdBy
    publicErrands: id nr reference partnerId officer date amount result doneOn report paid fee travel documentId reportId createdBy
    publicRequests: id nr direction date officeId theirNr reference partnerId claims amount forwarded closedOn result documentId createdBy
    publicDisclosures: id nr reference partnerId date office checkedOn again day time place amount fee feeItemId servedOn result heldOn assets depositedOn entryReason entryOn entryServedOn entrySentOn entryEndedOn documentId recordId entryId identity createdBy
    publicSales: id nr reference partnerId date kind day time place reason officer status doneOn proceeds fee expense surplus paymentId documentId noticeId statementId createdBy
    publicGoods: id errandId reference partnerId name value metal taken seizedOn saleId price buyer status endedOn endReason
    publicMortgages: id nr reference partnerId date office plots amount claims burden fee enteredOn entry refusedOn clearedOn documentId copyId clearedId createdBy
    publicArrests: id nr partnerId reference date court claims amount deposit reason signedOn receivedOn refusedOn servedOn liftedOn liftReason endedOn documentId liftId createdBy
    publicArrestActs: id arrestId kind date holder subject fee servedOn endedOn seizureId documentId copyId liftId
    publicLandCases: id nr reference partnerId kind joined date court plots claims amount tried fee feeItemId courtNr seizedOn hearingOn endedOn result documentId copyId claimId endId createdBy
    publicServices: id subjectId partnerId receiver way sentOn reason place servedOn failedOn documentId proofId createdBy
    publicCourtFiles: id disclosureId kind change key at xml state number answer answeredOn createdBy
    publicVatKeys: id product year basis share used total final
    publicYields: id activityId year profit turnover kept keptOn invested paidOut paidOutOn adoptedOn released releasedOn hidden paidIn equity nominal opening certified
    publicYieldReturns: id activityId year month filedOn taxed tax
    publicDays: id date from accounts difference documentId closedBy closedAt
    publicBankBalances: account date amount
    publicFeeCalcs: id name product from to data updatedAt
    publicPools: id name products accounts income
    publicTexts: fiscalYearId key text
  `,
  bank: `
    bankAccounts: id kind name account iban bic bankName holder startDate startBalance active createdAt currency trust
    bankStatements: id bankAccountId format number fromDate toDate opening closing lineSum lineCount documentId sha source createdAt archived
    bankTransactions: id bankAccountId statementId date valueDate amount name iban bic text type code endToEndId mandateRef creditorId bankRef batchId fee returned parts hash ignored documentId fxCurrency fxAmount reason archived
    bankLinks: transactionId entryId
    bankRepeats: transactionId statementId
    bankRuns: id bankAccountId kind scheme messageId date amount count collective transit documentId sentAt orderId cancelledAt createdAt currency
    bankPayments: id kind purpose status name iban bic amount text date partnerId ref account items approvedAt runId groupId endToEndId transactionId createdAt currency abroad recallId
    bankRecalls: id runId kind reason messageId amount count documentId sentAt orderId result closedAt transactionId createdAt
    bankReturns: id date kind reason name iban amount fee text paymentId transactionId againId doneAt createdAt
    bankMandates: partnerId scheme once
    marginItems: id number name kind source lot flat boughtOn price inputTax inputRate seller contra doc1 articleId documentId goneOn goneWhy createdAt
    marginSales: id itemId kind saleId date price rate buyer contra doc1 docId createdAt
    marginTrips: id number name startsOn endsOn price ownBy own foreignPart ownRate createdAt
    marginTripCosts: id tripId bookingId kind supplier planned amount outside date contra doc1 documentId
    marginBookings: id tripId kind bookingId date price persons buyer contra doc1 docId createdAt
  `,
  auftrag: `
    articles: id number name details category kind unit price cost rate account costCenter stock minStock supplierId active createdAt
    priceLists: id name discountPercent
    articlePrices: articleId priceListId minQuantity price
    salesCustomers: partnerId priceListId discountPercent language format buyerReference taxCase delivery paymentMeans
    numberCounters: circle year next
    salesDocs: id kind status number counter counterYear date partnerId buyer language currency fxRate taxCase grossPrices deliveryDate periodStart periodEnd dueDate validUntil skontoDays skontoPercent discountPercent intro closing exemptionReason buyerReference orderNumber contractNumber title format paymentMeans advances net tax gross prepaid netEuro sourceId orderId subscriptionId entryIds documentId xmlDocumentId finalizedAt sentAt sentTo createdAt updatedAt timeSheet
    salesLines: id docId position type articleId articleNumber name details quantity unit unitPrice discountPercent rate costCenter rootLineId marginItemId marginTripId net
    stockMoves: id articleId date kind quantity cost docId rootLineId text createdAt
    subscriptions: id name partnerId template months day nextDate endDate period mode active lastRun lastError createdAt
    salesProjects: id name partnerId rate billable budgetMinutes budget costCenter closed createdAt price priceRate orderId
    salesInstalments: id projectId position kind name percent amount milestone due reachedAt lineId docId
    salesWorkers: id name employeeId rate active
    salesRates: id projectId workerId articleId price
    salesTimes: id projectId workerId date minutes articleId text billable rate docId createdAt
    salesExpenses: id projectId workerId date text amount vatRate billable documentId docId createdAt
  `,
  lohn: `
    employees: id number state firstName lastName email start end createdAt
    employeeChanges: id employeeId validFrom patch createdAt
    employeeDocuments: id employeeId documentId folder visible expires
    payRuns: id month no status payDate approvedAt lockedAt bookedAt paidAt
    payslips: id runId employeeId month payMonth gross tax social net payout cost data replaces
    payRecurring: id employeeId nr quantity rate amount months start end cost text
    payMovements: id employeeId month nr quantity rate amount cost text paidOn day until source ref createdAt
    payAbsences: id employeeId kind cause sameRef paidUntil start end days data ref createdAt
    payStatements: id insurer month estimated groups total carried submittedAt ticket createdAt
    payNotices: id employeeId key reason start due data record source review state cancels submittedAt ticket createdAt
    payAccidentProofs: id kind year key office firm due data answer state cancels change submittedAt ticket createdAt
    payPensionNotices: id employeeId key reason day data state cancels submittedAt ticket createdAt
    payCarry: employeeId year data
    payHolidayCarry: employeeId year data
    payRecalc: employeeId month reason
    payInsurerAnswers: employeeId month data
    payLoans: id employeeId text amount rate paidBefore start
    payPlans: id employeeId kind provider contract employee employer fromOnce taxed start end iban bic
    payClaims: id employeeId kind creditor reference served total monthly exempt dependants paidBefore start end iban bic
    payDebtorStatements: claimId state data sentAt documentId
    payRequests: id employeeId kind start end data sheet state cancels cause follows kept submittedAt ticket createdAt
    payPaid: ref date
    payCashLines: ref reference name iban amount text
    payFiles: id sender procedure receiver number content text month createdAt
    svSendings: id fileId test server name request state trackingId text createdAt
    svSent: id sendingId employeeId record who title about content freedAt
    payClaimNotes: employeeId month kind start data
    payLevyClaims: id employeeId month kind start data record state submittedAt ticket cancelledAt cancelTicket kept
    payAnswers: id key kind employeeId reference data papers state createdAt doneAt
    payShortTime: id kind department companyNumber kugNumber caseNumber agency council start end conditions createdAt
    payShortTimeClaims: id caseId month state amount corrected list submittedAt ticket paidAt paidAmount
    payDisabilityProofs: employeeId data
    payDisabilityYears: year data submittedAt ticket
    payFundReports: month submittedAt ticket
    paySurveyMonths: month data submittedAt
    payBonusPools: year data
    payTariffs: id data createdAt
    wageTypes: nr data hidden history
    hrProfiles: employeeId modelId tracksTime balanceFrom balanceStart permit permitUntil disabledFrom expecting positionId managerId
    hrModels: id name week breakMinutes start end archived
    hrShifts: id employeeId day start end breaks breakMinutes cost source status replaces removal reason answer createdAt decidedAt
    hrSheets: id employeeId month data hash signedAt signedName approvedAt handedAt documentId
    hrBalances: id employeeId day minutes kind reason createdAt
    hrAbsences: id employeeId kind start end halfStart halfEnd days status certificate documentId data cancelAsked createdAt decidedAt reason
    hrYears: employeeId year opening adjustment informedAt informedDays
    hrChanges: id employeeId patch validFrom status createdAt decidedAt reason
    hrTrips: id employeeId purpose site start end overnight days km vehicle route cost status result total payout payMonth documentId createdAt submittedAt decidedAt reason
    hrExpenses: id tripId kind day text amount rates currency fxAmount fxRate abroad paidBy documentId guests occasion place tip
    hrVehicles: id employeeId plate name startKm startDate archived papers
    hrDrives: id vehicleId day startKm endKm kind origin destination purpose partner detour corrects reason cancelled createdAt createdBy createdName hash
    hrCourses: id name months everyone basis
    hrTrainings: id employeeId courseId day status provider cost validUntil documentId createdAt
    hrTalks: id employeeId kind day status review wishes agreed documentId createdAt
    hrGoals: id employeeId year title measure due weight achieved position
    hrBonuses: employeeId year amount agreedAt paid paidMonth
    hrReminders: id employeeId title due ref doneAt createdAt
    hrPositions: id title department managerId fte salary salaries extra start end createdAt
    hrOpenings: id positionId title text employment street zip city remote salaryFrom salaryTo salaryUnit start until contact phone email createdAt
    hrApplicants: id positionId openingId job name email phone street zip city source received stage decided consentUntil createdAt
    hrApplicantEvents: id applicantId kind text at userName
    hrPaperStates: documentId proposedAt proposedName holdUntil holdReason
    hrDeletions: id at kind folder number date until basis files proposedName approvedName
  `,
  steuern: `
    vatReturns: id kind period figures options payable corrected status filingId filedAt reference entryId createdAt
    vatAssets: id name land start inputTax deducted publicItemId createdAt
    vatAssetYears: assetId year used entryId
    vatIdChecks: id vatId service at result code message requestId name city matches answer
    filings: id type period version title xml summary amount corrected status ticket answer createdAt sentAt documentId
    filingAssessments: id filingId date delivery received delivered objectionEnd declared amount lines documentId status createdAt
    taxReturns: id year kind title status data corrected payable total filedData filedResult filedAt filingId createdAt updatedAt collectedAt form
    taxFieldDocuments: returnId path documentId origin taken
    taxReceipts: id returnId key documentId purpose date amount part note createdAt takenAt
    taxAssessments: id returnId kind year date delivery received missingInstruction delivered objectionEnd status lines main soli church credited interest provisional reserved basis amends documentId objectionAt suspended decidedAt outcome createdAt town
    taxDues: id year kind quarter due main soli church assessmentId suspended orderedAt createdAt tax period vatReturnId filingId town
    taxPayments: id dueId date amount createdAt
    taxDistributions: id profitYear resolvedOn paidOn amount fromContribution holders dueId filedAt createdAt
    taxEntries: entryId paymentId distributionId own
    taxLosses: kind year amount assessed
    landProperties: id name state street zip place taxOffice fileNumber usage ownership parcels owners rhythm soldOn createdAt
    landRates: propertyId fromYear rate
    landFacts: id propertyId date reason changedOn facts changes text due filedOn ticket createdAt
    landNotices: id propertyId kind year date amount rate objectionEnd status createdAt
    landDues: id propertyId year due amount paidOn
    landRemissions: id propertyId year input reason tax amount due filedOn granted createdAt
    estateCases: id kind title input version tracked filedOn createdAt updatedAt
    estateLater: id caseId kind who asset date percent amount reinvested notified createdAt
    energyYears: year firm facts
    energyPeriods: year relief period
    energyUse: id year month energy use quantity trip
    energyClaims: year relief part filedOn amount paidOn paid
    drinkTaxYears: year small produced makerMonthly buyerMonthly
    drinkTaxRows: id month way product sugar litres bought
    drinkTaxFiled: month way filedOn amount
    intrastatLines: id month flow entryId partner doc data
    dutyAnswers: year data
    dutyQuantities: id kind month material kg
    dutiesDone: year duty doneOn
    researchProjects: id title number mode start end appliedOn decidedOn certificate aid createdAt application
    researchCosts: id fiscalEnd projectId kind data
    researchHours: personId projectId date minutes
    researchYears: fiscalEnd data filedOn ticket filedAmount
    withholdingParties: id kind partnerId form salutation first last organisation birthDate street zip city country eea foreignTin bzstNumber treatyRate taxNumber taxOffice state createdAt
    withholdingOptions: rentOnly bzstNumber
    withholdingCertificates: id partyId number validFrom validTo receivedOn onlyFor rate share earlier checkedOn revokedOn documentId orchestra createdAt
    withholdingOrders: id partyId number orderedOn validTo income rate rhythm state taxNumber taxOffice createdAt
    withholdingPayments: id partyId kind paidOn amount costs expenses net shows members rightKind rightText invoiceNo invoiceDate description reverseVat flats expected certificateId kept entryId createdAt orderId secondStage claimedOn
    withholdingReturns: id key version filedAt ticket paidOn reopened tax soli lines createdAt
    withholdingEmptied: key count
    withholdingIgnored: partnerId
  `,
  abschluss: `
    shareholders: id name firstName role person manager numerator denominator nominal advance interest capitalAccount privateAccounts loanAccount taxNumber taxId street zip city since until number
    partnerAssets: id shareholderId kind account name acquired cost months rate takenOn takenValue leftOn car
    partnerEntries: id fiscalYearId shareholderId kind date debit credit amount opening text createdAt carId
    closingDeferrals: id side title amount start end byDay account booked entryId
    closingProvisions: id name kind account expenseAccount yearly taxRule
    closingProvisionYears: provisionId fiscalYearId opening used usedBooked need due rate
    closingVersions: id fiscalYearId version kind draft documentId balances createdAt
    closingPublications: fiscalYearId way approvedOn sentOn orderNumber publishedOn proofId
  `,
}

/** Rows that are not finished or not meant for the client. */
const rows: Record<string, string> = {
  ...Object.fromEntries(Object.entries(outsideTables).flatMap(([table, t]) => (t.rows ? [[table, t.rows]] : []))),
  closingVersions: 'draft = 0', taxLosses: 'assessed = 1', estateCases: 'filedOn IS NOT NULL', landRemissions: 'filedOn IS NOT NULL', researchYears: 'filedOn IS NOT NULL',
  // What the client has collected for a return goes along, even when the firm has not finished the return.
  taxReturns: '(filedAt IS NOT NULL OR collectedAt IS NOT NULL OR id IN (SELECT returnId FROM taxReceipts))', taxFieldDocuments: 'returnId IN (SELECT id FROM taxReturns WHERE filedAt IS NOT NULL)',
}

export const moveTables: Record<string, MoveTable> = Object.fromEntries(
  Object.entries(lists).flatMap(([area, list]) => list.trim().split(/\n\s*/).map((line) => {
    const [table, columns] = line.split(': ') as [string, string]
    return [table, { area: area as Area, columns: columns.split(' '), rows: rows[table] }]
  })),
)
