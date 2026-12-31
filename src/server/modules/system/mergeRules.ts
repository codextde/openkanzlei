/** What the merge of two clients does with rows that both have, and when it refuses. Everything not named here moves, and is refused when both have it. */

/** Stays with the dissolved client: its own row, its logs, and requests that can no longer be changed. */
export const staying = new Set('clients fiscalYears auditLog viewLog webhookDeliveries approvals approvalAnswers deadlineLog'.split(' '))

/** Both have it: the row of the client that stays counts, the other one goes. What hangs on it moves over. The label is shown before the merge. */
export const united: Record<string, string> = {
  fiscalYears: 'Wirtschaftsjahre', partners: 'Geschäftspartner', accountOverrides: 'Eigene Konten', costCenters: 'Kostenstellen', costCenterInfo: 'Angaben zu Kostenstellen', clientCharts: 'Kontenplan', bankAccounts: 'Bankkonten',
  clientAccess: 'Zugänge', waitingAccess: 'Offene Einladungen', peopleGroups: 'Gruppen der Zugänge', hrJobFeeds: 'Liste für Stellenbörsen', clientMails: 'E-Mails im Verlauf', clientGroupMembers: 'Gruppen', reportGroupMembers: 'Vergleichsgruppen', numberCounters: 'Nummernkreise', documentMailboxes: 'E-Mail-Postfach für Belege', industryPacks: 'Branchenpakete', wageTypes: 'Eigene Lohnarten',
  engagements: 'Aufträge', engagementMonths: 'Monatsstände der Aufträge', opPartners: 'Kreditlimits', bankMandates: 'Lastschriftmandate', salesCustomers: 'Angaben für Rechnungen', priceLists: 'Preislisten', costRules: 'Regeln für Kostenstellen', taxonomyMappings: 'Zuordnungen zur E-Bilanz',
  closings: 'Angaben zum Abschluss', closingSteps: 'Schritte im Abschluss', closingWork: 'Berechnungen im Abschluss', reportChecks: 'Prüfungen der Monate', reportTalks: 'Notizen zu Auswertungen', dutyAnswers: 'Antworten zu Meldepflichten', dutiesDone: 'Erledigte Meldepflichten', energyYears: 'Angaben zur Energiesteuer', drinkTaxYears: 'Angaben zur Zuckergetränkesteuer', farmCropYears: 'Befreiungen vom Anbauverzeichnis',
  exchangeMappings: 'Zuordnungen beim Import', exchangeMoves: 'Stand des Umzugs', exchangeTerms: 'Zahlungsbedingungen', exchangeControls: 'Kontrollsummen', exchangeGuids: 'Beleglinks', hrModels: 'Arbeitszeitmodelle', hrCourses: 'Schulungen', withholdingOptions: 'Einstellungen zum Steuerabzug', withholdingParties: 'Empfänger beim Steuerabzug',
  withholdingIgnored: 'Ausnahmen beim Steuerabzug', withholdingEmptied: 'Stände beim Steuerabzug', buildPartners: 'Angaben zu Subunternehmern', tillUnits: 'Sicherheitseinrichtungen', tillRegisters: 'Registrierkassen', procedureDocs: 'Entwurf der Verfahrensdokumentation', groupMembers: 'Konzerne',
}
/** The same for what the program works out itself or has only prepared. Whatever hangs on it goes as well. */
export const prepared: Record<string, string> = {
  vatReturns: 'Vorbereitete Umsatzsteuer-Meldungen', filings: 'Vorbereitete Übermittlungen', auditRuns: 'Prüfläufe', auditFindings: 'Hinweise der Prüfung', carryQueue: 'Offene Vorträge', opConfirmations: 'Saldenbestätigungen', vatIdQueue: 'Offene USt-IdNr.-Prüfungen', liquidityMoves: 'Verschobene Zahlungen',
  hrReminders: 'Erledigte Erinnerungen', payRecalc: 'Offene Nachberechnungen',
}
/** Generated once per client without a unique index in the database. */
export const once: Record<string, string[]> = { closingSteps: ['fiscalYearId', 'key'] }

/** Names of rows for "Beide haben …"; the columns that say which. */
export const named: Record<string, string> = {
  bankAccounts: 'ein Bankkonto auf dem Sachkonto', cashBooks: 'eine Kasse auf dem Konto', employees: 'die Personalnummer', articles: 'die Artikelnummer', assets: 'die Inventarnummer', hrVehicles: 'ein Fahrzeug mit dem Kennzeichen', buildProjects: 'das Bauprojekt', taxReturns: 'die Steuererklärung', costRuns: 'die Umlage für',
  salesDocs: 'die Rechnung', marginItems: 'das Stück mit der Nummer', marginTrips: 'die Reise mit der Nummer', costPlans: 'eine Planung für', businessPlans: 'einen Businessplan', taxLosses: 'einen Verlustvortrag für', taxDues: 'Vorauszahlungen für', auditFiles: 'eine Prüfungsakte für',
}

/** Not after something was locked, sent or decided. Each query counts rows of the client that is to be dissolved. */
export const locked: { table: string; where: string; one: string; many: string }[] = [
  { table: 'entries', where: 'journalNo IS NOT NULL', one: 'eine festgeschriebene Buchung', many: 'festgeschriebene Buchungen' },
  { table: 'fiscalYears', where: "status = 'closed'", one: 'ein abgeschlossenes Wirtschaftsjahr', many: 'abgeschlossene Wirtschaftsjahre' },
  { table: 'filings', where: "status IN ('sent','accepted','manual')", one: 'eine gesendete Übermittlung an die Finanzverwaltung', many: 'gesendete Übermittlungen an die Finanzverwaltung' },
  { table: 'vatReturns', where: "status = 'filed'", one: 'eine abgegebene Umsatzsteuer-Meldung', many: 'abgegebene Umsatzsteuer-Meldungen' },
  { table: 'taxReturns', where: "status IN ('filed','assessed')", one: 'eine abgegebene Steuererklärung', many: 'abgegebene Steuererklärungen' },
  { table: 'estateCases', where: 'filedOn IS NOT NULL', one: 'eine abgegebene Erklärung zu Schenkung oder Erbe', many: 'abgegebene Erklärungen zu Schenkung oder Erbe' },
  { table: 'withholdingReturns', where: '1', one: 'eine abgegebene Anmeldung zum Steuerabzug', many: 'abgegebene Anmeldungen zum Steuerabzug' },
  { table: 'payRuns', where: '1', one: 'ein abgerechneter Lohnmonat', many: 'abgerechnete Lohnmonate' },
  { table: 'payNotices', where: "state <> 'open'", one: 'eine abgegebene Meldung zur Sozialversicherung', many: 'abgegebene Meldungen zur Sozialversicherung' },
  { table: 'payAccidentProofs', where: "state <> 'open'", one: 'ein abgegebener Lohnnachweis für die Unfallversicherung', many: 'abgegebene Lohnnachweise für die Unfallversicherung' },
  { table: 'payPensionNotices', where: "state <> 'open'", one: 'eine abgegebene Meldung zu einer Betriebsrente', many: 'abgegebene Meldungen zu Betriebsrenten' },
  { table: 'payRequests', where: "state <> 'open'", one: 'eine abgegebene Entgeltbescheinigung', many: 'abgegebene Entgeltbescheinigungen' },
  { table: 'payStatements', where: 'submittedAt IS NOT NULL', one: 'ein abgegebener Beitragsnachweis', many: 'abgegebene Beitragsnachweise' },
  { table: 'approvalAnswers', where: '1', one: 'eine entschiedene Freigabe', many: 'entschiedene Freigaben' },
  { table: 'salesDocs', where: "status <> 'draft'", one: 'eine ausgestellte Rechnung', many: 'ausgestellte Rechnungen' },
  { table: 'cashClosings', where: '1', one: 'ein Tagesabschluss der Kasse', many: 'Tagesabschlüsse der Kasse' },
  { table: 'closingPublications', where: 'sentOn IS NOT NULL OR publishedOn IS NOT NULL', one: 'eine Offenlegung', many: 'Offenlegungen' },
  { table: 'procedureDocs', where: "status = 'final'", one: 'eine festgeschriebene Verfahrensdokumentation', many: 'festgeschriebene Verfahrensdokumentationen' },
  { table: 'feeInvoices', where: "status = 'issued'", one: 'eine Honorarrechnung der Kanzlei', many: 'Honorarrechnungen der Kanzlei' },
  { table: 'publicNotices', where: '1', one: 'ein erlassener Bescheid', many: 'erlassene Bescheide' },
  { table: 'publicDays', where: '1', one: 'ein Tagesabschluss der Gemeindekasse', many: 'Tagesabschlüsse der Gemeindekasse' },
]

/** Locked against any change, but only their client changes. */
export const lockedRows = ['vatIdChecks', 'hrDrives', 'hrFileAccess', 'hrDeletions', 'documentDisposalItems']

/** Columns and JSON keys with the number of an account. */
export const isAccount = (name: string): boolean => /^(account|contra|counter)$|Account$/.test(name)

export const masterLabels: Record<string, string> = {
  taxNumber: 'Steuernummer', taxId: 'Steuer-ID', vatId: 'USt-IdNr.', taxOffice: 'Finanzamt', street: 'Straße', zip: 'PLZ', city: 'Ort', email: 'E-Mail', phone: 'Telefon', contact: 'Ansprechpartner', industry: 'Branche', registerCourt: 'Registergericht',
  registerNumber: 'Registernummer', tradeTaxRate: 'Gewerbesteuer-Hebesatz', bankName: 'Bank', iban: 'IBAN', bic: 'BIC', creditorId: 'Gläubiger-ID', since: 'Mandat seit',
}
