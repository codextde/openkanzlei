/** An invented state: other digits for the classes, few accounts, its own forms. Written the way a town would type it. */
const accounts: [string, string][] = [
  ['11', 'Unbewegliches Vermögen'], ['1100', 'Grundstücke'], ['1200', 'Straßen und Wege'], ['1900', 'Anlagen im Bau'],
  ['2100', 'Forderungen aus Steuern'], ['2110', 'Forderungen aus Gebühren'], ['2120', 'Forderungen aus Beiträgen'], ['2130', 'Forderungen aus Zuweisungen'], ['2140', 'Übrige öffentliche Forderungen'], ['2190', 'Wertberichtigung öffentliche Forderungen'],
  ['2200', 'Privatrechtliche Forderungen'], ['2290', 'Wertberichtigung private Forderungen'], ['2400', 'Girokonto'],
  ['3000', 'Grundkapital'], ['3010', 'Schwankungsreserve'], ['3020', 'Vorgetragene Verluste'], ['3030', 'Ergebnis des Jahres'], ['3100', 'Sonderposten Zuweisungen'], ['3110', 'Sonderposten Beiträge'], ['3120', 'Sonderposten Gebührenausgleich'], ['3130', 'Übrige Sonderposten'],
  ['3200', 'Rückstellungen'], ['3300', 'Darlehen für Investitionen'], ['3400', 'Offene Rechnungen'], ['3410', 'Offene Zuschüsse'], ['3420', 'Fremde Gelder'],
  ['5100', 'Grundsteuer'], ['5110', 'Gewerbesteuer'], ['5120', 'Hundesteuer'], ['5200', 'Benutzungsgebühren'], ['5300', 'Zuweisungen des Landes'], ['5400', 'Auflösung Zuweisungen'], ['5410', 'Auflösung Beiträge'], ['5420', 'Auflösung Gebührenausgleich'], ['5430', 'Auflösung übrige'],
  ['5500', 'Säumniszuschläge'], ['5510', 'Nachzahlungszinsen'], ['5600', 'Gewinne aus Verkäufen'],
  ['6100', 'Löhne und Gehälter'], ['6200', 'Laufende Kosten'], ['6300', 'Abschreibungen'], ['6400', 'Zuschüsse an Vereine'], ['6500', 'Ausfall von Forderungen'], ['6510', 'Verluste aus Abgängen'], ['6520', 'Zuführung Gebührenausgleich'], ['6600', 'Zinsen'],
  ['7100', 'Einzahlung Grundsteuer'], ['7110', 'Einzahlung Gewerbesteuer'], ['7120', 'Einzahlung Hundesteuer'], ['7200', 'Einzahlung Gebühren'], ['7300', 'Einzahlung Zuweisungen'], ['7500', 'Einzahlung Säumnis'], ['7510', 'Einzahlung Zinsen'],
  ['7700', 'Einzahlung Investitionszuweisungen'], ['7710', 'Einzahlung Verkäufe'], ['7800', 'Einzahlung Darlehen'], ['7900', 'Einzahlung fremde Gelder'], ['7990', 'Einzahlung ungeklärt'],
  ['8100', 'Auszahlung Löhne'], ['8200', 'Auszahlung laufende Kosten'], ['8400', 'Auszahlung Zuschüsse'], ['8600', 'Auszahlung Zinsen'], ['8700', 'Auszahlung Grundstücke'], ['8710', 'Auszahlung Bau'], ['8800', 'Tilgung'], ['8900', 'Auszahlung fremde Gelder'], ['8990', 'Auszahlung ungeklärt'],
  ['9000', 'Eröffnungsbilanz'], ['9100', 'Gegenkonto Zahlungen'],
]
/** What an accounting program exports: eight digits, several sub-accounts for one official account, other headings. */
export const accountsCsv = ['Mandant 1;Kontenliste', 'Sachkonto-Nr.;Kontobezeichnung;Saldo', ...accounts.flatMap(([nr, name]) => (nr === '6200' ? [`${nr}0000;${name};0`, `${nr}0100;Strom;0`, `${nr}0200;Wasser;0`] : nr.length < 4 ? [`${nr};${name};`] : [`${nr}0000;${name};0`]))].join('\r\n')
export const productsCsv = ['Produktbereich;Produktgruppe;Produktbezeichnung', '11;;Innere Verwaltung', '11;111;Verwaltungssteuerung', '21;;Schulen', '21;211;Grundschulen', '53;;Ver- und Entsorgung', '53;538;Abwasser', '54;;Verkehr', '54;541;Gemeindestraßen', '61;;Finanzen', '61;611;Steuern'].join('\n')
export const formsCsv = `Formular;Nummer;Bezeichnung;Art;Konten;Summe aus
Ergebnis;E1;Steuern;Ertrag;51;
Ergebnis;E2;Gebühren;Ertrag;52;
Ergebnis;E3;Zuweisungen;Ertrag;53;
Ergebnis;E4;Sonstige Erträge;Ertrag;54, 55, 56;
Ergebnis;E5;Summe der Erträge;Summe;;E1, E2, E3, E4
Ergebnis;E6;Personal;Aufwand;61;
Ergebnis;E7;Laufende Kosten;Aufwand;62;
Ergebnis;E8;Abschreibungen;Aufwand;63;
Ergebnis;E9;Zuschüsse;Aufwand;64;
Ergebnis;E10;Sonstige Aufwendungen;Aufwand;65;
Ergebnis;E11;Zinsen;Aufwand;66;
Ergebnis;E12;Summe der Aufwendungen;Summe;;E6, E7, E8, E9, E10, E11
Ergebnis;E13;Ergebnis des Jahres;Summe;;E5, -E12
Finanz;F1;Steuern;Einzahlung;71;
Finanz;F2;Gebühren;Einzahlung;72;
Finanz;F3;Zuweisungen;Einzahlung;73;
Finanz;F4;Sonstige;Einzahlung;75;
Finanz;F5;Laufende Einzahlungen;Summe;;F1, F2, F3, F4
Finanz;F6;Personal;Auszahlung;81;
Finanz;F7;Laufende Kosten;Auszahlung;82;
Finanz;F8;Zuschüsse;Auszahlung;84;
Finanz;F9;Zinsen;Auszahlung;86;
Finanz;F10;Laufende Auszahlungen;Summe;;F6, F7, F8, F9
Finanz;F11;Zuweisungen und Verkäufe;Einzahlung;77;
Finanz;F12;Einzahlungen für Investitionen;Summe;;F11
Finanz;F13;Grundstücke und Bau;Auszahlung;87;
Finanz;F14;Auszahlungen für Investitionen;Summe;;F13
Finanz;F15;Aufnahme von Darlehen;Einzahlung;78;
Finanz;F16;Tilgung;Auszahlung;88;
Finanz;F17;Änderung der Zahlungsmittel;Summe;;F5, -F10, F12, -F14, F15, -F16
Aktiva;1;Anlagevermögen;;;
Aktiva;1.1;Grundstücke;;11;
Aktiva;1.2;Straßen;;12;
Aktiva;1.3;Anlagen im Bau;;19;
Aktiva;2;Umlaufvermögen;;;
Aktiva;2.1;Öffentlich-rechtliche Forderungen;;21;
Aktiva;2.2;Privatrechtliche Forderungen;;22;
Aktiva;2.3;Zahlungsmittel;;24;
Passiva;1;Eigenkapital;;;
Passiva;1.1;Grundkapital;;3000;
Passiva;1.2;Schwankungsreserve;;3010;
Passiva;1.3;Vorgetragene Verluste;;3020;
Passiva;1.4;Ergebnis des Jahres;;3030;
Passiva;2;Sonderposten;;31;
Passiva;3;Rückstellungen;;32;
Passiva;4;Schulden;;;
Passiva;4.1;Darlehen;;33;
Passiva;4.2;Übrige Schulden;;34;
`
/** Typed on the page or in the sheet "Zuordnung". */
export const values: Record<string, string> = {
  'classes.asset': '1, 2', 'classes.liability': '3', 'classes.income': '5', 'classes.expense': '6', 'classes.receipt': '7', 'classes.payment': '8', liquid: '24', register: '1', building: '19', invested: '1', loans: '33', owed: '34', counters: '21, 22, 24, 30, 34',
  twins: '51, 52, 53, 55, 61, 62, 64, 66', 'invest.in': '77', 'invest.out': '87', 'budget.checked': '61, 62, 64, 65, 66, 87', 'budget.exempt': '65', penalised: '51, 52', 'foreign.in': '7900', 'foreign.out': '8900', 'unclear.in': '7990', 'unclear.out': '8990',
  'accounts.bank': '2400', 'accounts.cash': '2410', 'accounts.opening': '9000', 'accounts.flowContra': '9100', 'accounts.result': '3030', 'accounts.generalReserve': '3000', 'accounts.equalisation': '3010', 'accounts.lossCarried': '3020', 'accounts.unclearIn': '7990', 'accounts.unclearOut': '8990',
  'accounts.foreign': '3420', 'accounts.foreignIn': '7900', 'accounts.foreignOut': '8900', 'accounts.payable': '3400', 'accounts.transferPayable': '3410', 'accounts.receivableTax': '2100', 'accounts.receivableFee': '2110', 'accounts.receivableContribution': '2120', 'accounts.receivableTransfer': '2130',
  'accounts.receivablePublic': '2140', 'accounts.receivablePrivate': '2200', 'accounts.surcharge': '5500', 'accounts.allowance': '6500', 'accounts.allowancePublic': '2190', 'accounts.allowancePrivate': '2290', 'accounts.depreciation': '6300', 'accounts.retirement': '6510', 'accounts.disposalIncome': '5600',
  'accounts.feeReserve': '3120', 'accounts.feeReserveIncome': '5420', 'accounts.feeReserveCost': '6520', 'accounts.grantIncome': '5400', 'accounts.contributionIncome': '5410', 'accounts.otherGrantIncome': '5430',
  'levies.grundsteuer.a': '5100', 'levies.grundsteuer.b': '5100', 'levies.grundsteuer.b.wohn': '5100', 'levies.grundsteuer.b.nichtwohn': '5100', 'levies.grundsteuer.c': '5100', 'levies.gewerbesteuer': '5110', 'levies.hundesteuer': '5120', 'levies.wasser': '5200', 'levies.abwasser': '5200', 'levies.abfall': '5200',
  'levies.strassenreinigung': '5200', 'levies.zinsen': '5510', flows: '11 = 7710 / 8700; 12 = 7710 / 8710; 19 = 7710 / 8710; 33 = 7800 / 8800; 31 = 7700; 3420 = 7900 / 8900', claims: '51 = 2100; 52 = 2110; 53 = 2130; 55 = 2140; 56 = 2200', debts: '64 = 3410', grantIncome: '3100 = 5400; 3110 = 5410; 3130 = 5430',
  reclassNegative: '24 = 4.2', byAsset: '', 'rows.income': 'E5', 'rows.expenses': 'E12', 'rows.runningIncome': 'E5', 'rows.runningExpenses': 'E12', 'rows.ordinaryExpenses': 'E12', 'rows.result': 'E13', 'rows.ordinary': '', 'rows.extraordinary': '', 'rows.direct': '', 'rows.currentBeside': '',
  'rows.currentIn': 'F5', 'rows.currentOut': 'F10', 'rows.investIn': 'F12', 'rows.investOut': 'F14', 'rows.loansIn': 'F15', 'rows.loansOut': 'F16', 'rows.loans': 'F15', 'rows.change': 'F17', 'places.equity': '1', 'places.debts': '4', 'places.fixed': '1', 'places.claims': '2.1, 2.2', 'places.deficit': '3',
  'resultRule.kind': 'Es wartet auf den Beschluss', 'resultRule.split': 'Nein', 'resultRule.carries': 'Ja',
  'vat.input': '2280', 'vat.output': '3430', 'vat.office': '3431', 'vat.pending': '3432', 'vat.adjust': '2281', 'vat.cost': '6200', 'vat.capital': '6200', 'vat.received': '7510', 'vat.refunded': '7510', 'vat.paid': '8200', 'vat.remitted': '8200',
  'payroll.pay': '6100', 'payroll.insurance': '6100', 'payroll.pension': '6100', 'payroll.officialPay': '6100', 'payroll.officialPension': '6100', 'payroll.officialAid': '6100', 'payroll.other': '6100', 'payroll.travel': '6200', 'payroll.wages': '3400', 'payroll.tax': '3400', 'payroll.social': '3400',
  'payroll.claims': '3400', 'payroll.people': '2200', 'payroll.agency': '2140',
  'texts.council': 'Gemeindeversammlung', 'texts.councilOf': 'der Gemeindeversammlung', 'reserves.general': 'Grundkapital', 'reserves.equalisation': 'Schwankungsreserve', 'reserves.lossCarried': 'Vorgetragene Verluste', deficit: 'Fehlbetrag über dem Eigenkapital',
  'statuteForm.result': 'Gesamtbetrag der Erträge = E5\nGesamtbetrag der Aufwendungen = E12', 'statuteForm.finance': 'Laufende Einzahlungen = F5\nLaufende Auszahlungen = F10\nInvestitionen = F14\nDarlehen = F15',
}
