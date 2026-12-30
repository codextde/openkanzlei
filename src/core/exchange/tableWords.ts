/** Headings of tables from other programs, and which of our fields they mean. */

export const bookingFields = {
  date: 'Datum', amount: 'Betrag', side: 'Soll/Haben', account: 'Konto', contra: 'Gegenkonto', debitAccount: 'Sollkonto', creditAccount: 'Habenkonto', debit: 'Betrag Soll', credit: 'Betrag Haben',
  taxKey: 'Steuerschlüssel', doc1: 'Belegnummer', doc2: 'Belegfeld 2', text: 'Buchungstext', entryNo: 'Nummer der Buchung', dueDate: 'Fällig am', serviceDate: 'Leistungsdatum', cost1: 'Kostenstelle 1', cost2: 'Kostenstelle 2', discount: 'Skonto', vatId: 'USt-IdNr.', currency: 'Währung',
  phase: 'Art der Buchung', reversal: 'Generalumkehr', book: 'Bereich',
} as const
export type BookingField = keyof typeof bookingFields
export const balanceFields = { account: 'Konto', name: 'Bezeichnung', opening: 'EB-Wert', openingSide: 'EB-Wert S/H', debit: 'Umsatz Soll', credit: 'Umsatz Haben', balance: 'Saldo', balanceSide: 'Saldo S/H', balanceDebit: 'Saldo Soll', balanceCredit: 'Saldo Haben' } as const
export type BalanceField = keyof typeof balanceFields
export const partnerFields = {
  account: 'Kontonummer', name: 'Name', firstName: 'Vorname', street: 'Straße', zip: 'PLZ', city: 'Ort', country: 'Land', iban: 'IBAN', bic: 'BIC', vatId: 'USt-IdNr.', taxNumber: 'Steuernummer', email: 'E-Mail', phone: 'Telefon', contact: 'Ansprechpartner', customerNumber: 'Kundennummer', termDays: 'Zahlungsziel in Tagen', discountDays: 'Skontotage', discountPercent: 'Skontosatz',
} as const
export type PartnerField = keyof typeof partnerFields
export const accountFields = { account: 'Konto', name: 'Bezeichnung' } as const
export type AccountField = keyof typeof accountFields
export const documentFields = { file: 'Datei', title: 'Bezeichnung', number: 'Belegnummer', date: 'Datum', partner: 'Geschäftspartner', amount: 'Betrag', kind: 'Art', folder: 'Ordner' } as const
export type DocumentField = keyof typeof documentFields
export type Mapping<F extends string> = Partial<Record<F, number>>

const booking: Record<BookingField, string[]> = {
  date: ['belegdatum', 'buchungsdatum', 'datum', 'buchungstag', 'rechnungsdatum', 'date'],
  amount: ['umsatzohnesollhabenkz', 'umsatz', 'betrag', 'bruttobetrag', 'betrageur', 'betragbrutto', 'bruttobetrageur', 'summe', 'brutto', 'buchungsbetrag', 'umsatzeur', 'amount'],
  side: ['sollhabenkennzeichen', 'sollhaben', 'sh', 'shkz', 'kennzeichensh', 'sollhabenkz'],
  account: ['konto', 'kontonummer', 'kontonr', 'sachkonto', 'account'],
  contra: ['gegenkonto', 'gegenkontoohnebuschlussel', 'gegenkontonummer', 'gegenkontonr'],
  debitAccount: ['sollkonto', 'kontosoll', 'soll', 'sollkontonummer'],
  creditAccount: ['habenkonto', 'kontohaben', 'haben', 'habenkontonummer'],
  debit: ['betragsoll', 'sollbetrag', 'sollumsatz', 'solleur', 'umsatzsoll'],
  credit: ['betraghaben', 'habenbetrag', 'habenumsatz', 'habeneur', 'umsatzhaben'],
  taxKey: ['buschlussel', 'steuerschlussel', 'bu', 'ustschlussel'],
  doc1: ['belegfeld1', 'belegnummer', 'belegnr', 'beleg', 'rechnungsnummer', 'rechnungsnr', 'rgnr'],
  doc2: ['belegfeld2'],
  text: ['buchungstext', 'text', 'beschreibung', 'verwendungszweck', 'bezeichnung', 'description'],
  entryNo: ['buchungsnummer', 'buchungsnr', 'buchungssatznummer', 'buchungssatznr', 'buchungssatz', 'transaktionsnummer', 'transaktion', 'vorgangsnummer', 'journalnummer', 'journalnr', 'buchung'],
  dueDate: ['falligkeit', 'falligam', 'fallig', 'zahlbarbis', 'falligkeitsdatum'],
  serviceDate: ['leistungsdatum'],
  cost1: ['kost1', 'kost1kostenstelle', 'kostenstelle', 'kostenstelle1'],
  cost2: ['kost2', 'kost2kostenstelle', 'kostentrager', 'kostenstelle2'],
  discount: ['skonto', 'skontobetrag'],
  vatId: ['ustid', 'ustidnr', 'umsatzsteueridentifikationsnummer'],
  currency: ['wahrung', 'wkz', 'wkzumsatz', 'currency'],
  phase: ['art', 'buchungsart', 'artderbuchung'],
  reversal: ['generalumkehr', 'kzgeneralumkehr', 'generalumkehrgu'],
  book: ['bereich', 'bereichrechnungslegung'],
}
const balance: Record<BalanceField, string[]> = {
  account: ['konto', 'kontonummer', 'kontonr', 'sachkonto', 'nummer'],
  name: ['bezeichnung', 'kontobezeichnung', 'kontenbeschriftung', 'beschriftung', 'kontoname', 'name', 'kontenbezeichnung'],
  opening: ['ebwert', 'eroffnungsbilanzwert', 'saldovortrag', 'anfangssaldo', 'vortrag', 'eb', 'eroffnungsbilanz', 'eroffnungssaldo', 'eroffnungswert'],
  openingSide: ['ebwertsh', 'shebwert'],
  debit: ['jahresverkehrszahlensoll', 'jvzsoll', 'umsatzsoll', 'soll', 'summesoll', 'kumuliertsoll', 'sollumsatz', 'solljahr'],
  credit: ['jahresverkehrszahlenhaben', 'jvzhaben', 'umsatzhaben', 'haben', 'summehaben', 'kumulierthaben', 'habenumsatz', 'habenjahr'],
  balance: ['saldo', 'endsaldo', 'saldoaktuell', 'schlusssaldo', 'saldojahr'],
  balanceSide: ['saldosh', 'shsaldo', 'sh'],
  balanceDebit: ['saldosoll', 'sollsaldo'],
  balanceCredit: ['saldohaben', 'habensaldo'],
}
const partner: Record<PartnerField, string[]> = {
  account: ['konto', 'kontonummer', 'kontonr', 'debitorennummer', 'kreditorennummer', 'debitorennr', 'kreditorennr', 'personenkonto', 'debitor', 'kreditor', 'debitorenkonto', 'kreditorenkonto', 'lieferantennummer', 'nummer'],
  name: ['name', 'firma', 'firmenname', 'name1', 'nachname', 'kundenname', 'lieferantenname', 'unternehmen', 'bezeichnung', 'kontobezeichnung', 'kontoname', 'nameadressattypunternehmen'],
  firstName: ['vorname'],
  street: ['strasse', 'strassehausnummer', 'strasseundhausnummer', 'adresse', 'anschrift', 'str'],
  zip: ['plz', 'postleitzahl'],
  city: ['ort', 'stadt', 'wohnort'],
  country: ['land', 'landkz', 'landerkennzeichen', 'landkennzeichen', 'staat', 'country'],
  iban: ['iban', 'iban1', 'ibannr1'],
  bic: ['bic', 'swift', 'bic1', 'swiftcode', 'swiftcode1'],
  vatId: ['ustidnr', 'ustid', 'umsatzsteueridentifikationsnummer', 'uidnummer', 'euustid', 'vatid'],
  taxNumber: ['steuernummer', 'steuernr'],
  email: ['email', 'emailadresse', 'mail'],
  phone: ['telefon', 'telefonnummer', 'tel', 'telefon1'],
  contact: ['ansprechpartner', 'kontaktperson', 'kontakt'],
  customerNumber: ['kundennummer', 'kundennr'],
  termDays: ['zahlungsziel', 'zahlungszielintagen', 'zahlungszieltage', 'nettotage', 'falligkeitintagen', 'zieltage'],
  discountDays: ['skontotage', 'skontofrist', 'skontoziel'],
  discountPercent: ['skontosatz', 'skontoprozent', 'skonto'],
}
const document: Record<DocumentField, string[]> = {
  file: ['datei', 'dateiname', 'dateipfad', 'pfad', 'belegdatei', 'dokumentdatei', 'dokument', 'filename', 'file', 'url'],
  title: ['bezeichnung', 'titel', 'betreff', 'dokumentname', 'dokumentbezeichnung', 'beschreibung', 'name', 'text'],
  number: ['belegnummer', 'rechnungsnummer', 'belegnr', 'belegfeld1', 'dokumentnummer', 'nummer', 'rechnungsnr'],
  date: ['belegdatum', 'dokumentdatum', 'dokumentendatum', 'rechnungsdatum', 'datum'],
  partner: ['partner', 'geschaftspartner', 'lieferant', 'kunde', 'firma', 'absender', 'korrespondent', 'mandant'],
  amount: ['betrag', 'bruttobetrag', 'rechnungsbetrag', 'umsatz', 'summe'],
  kind: ['art', 'dokumentart', 'dokumenttyp', 'dokumententyp', 'belegart', 'typ', 'belegtyp'],
  folder: ['ordner', 'ablage', 'register', 'akte', 'kategorie'],
}

/** "Steuer-Schlüssel" and "STEUERSCHLUESSEL" are the same word. */
export const norm = (text: string): string => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '').replace(/([aou])e/g, '$1')
export const signature = (header: string[]): string => header.map(norm).join('|')
export const knownWords = new Set([booking, balance, partner, document].flatMap((list) => Object.values(list).flat()).map(norm))

function guess<F extends string>(header: string[], list: Record<F, string[]>): Mapping<F> {
  const names = header.map(norm)
  const mapping: Mapping<F> = {}
  const taken = new Set<number>()
  const ranks = Math.max(...Object.values<string[]>(list).map((w) => w.length))
  for (let rank = 0; rank < ranks; rank++) {
    for (const field of Object.keys(list) as F[]) {
      const word = list[field][rank]
      if (mapping[field] !== undefined || !word) continue
      const wanted = norm(word)
      const index = names.findIndex((n, i) => n === wanted && !taken.has(i))
      if (index >= 0) (mapping[field] = index), taken.add(index)
    }
  }
  return mapping
}
export function guessBookings(header: string[]): Mapping<BookingField> {
  const m = guess(header, booking)
  // "Konto; Soll; Haben": next to an account, Soll and Haben are amounts.
  if (m.account !== undefined) for (const [number, amount, word] of [['debitAccount', 'debit', 'soll'], ['creditAccount', 'credit', 'haben']] as const) {
    if (m[number] === undefined || norm(header[m[number]]!) !== word) continue
    m[amount] ??= m[number]
    delete m[number]
  }
  return m
}
export function guessBalances(header: string[]): Mapping<BalanceField> {
  const mapping = guess(header, balance)
  // "EB-Wert;;Soll": a nameless or "S/H" column right of an amount says its side.
  const names = header.map(norm)
  for (const [amount, side] of [['opening', 'openingSide'], ['balance', 'balanceSide']] as const) {
    const at = mapping[amount]
    if (at === undefined) continue
    if (mapping[side] === undefined && ['', 'sh', 'kz'].includes(names[at + 1] ?? '-')) mapping[side] = at + 1
  }
  if (mapping.balanceSide !== undefined && mapping.balance === undefined) delete mapping.balanceSide
  return mapping
}
export function guessPartners(header: string[]): Mapping<PartnerField> {
  const m = guess(header, partner)
  if (m.account === undefined && m.customerNumber !== undefined) (m.account = m.customerNumber), delete m.customerNumber
  return m
}
export const guessAccounts = (header: string[]): Mapping<AccountField> => {
  const { account, name } = guess(header, { account: balance.account, name: balance.name })
  return { account, name }
}
export const guessDocuments = (header: string[]): Mapping<DocumentField> => guess(header, document)

export const tableKinds = {
  csvBookings: { name: 'Buchungen', fields: bookingFields, guess: guessBookings }, balances: { name: 'Summen und Salden', fields: balanceFields, guess: guessBalances },
  csvPartners: { name: 'Debitoren und Kreditoren', fields: partnerFields, guess: guessPartners }, csvAccounts: { name: 'Kontenbeschriftungen', fields: accountFields, guess: guessAccounts }, documents: { name: 'Belegverzeichnis', fields: documentFields, guess: guessDocuments },
} as const
export type TableKind = keyof typeof tableKinds
export const isTableKind = (kind: string): kind is TableKind => Object.hasOwn(tableKinds, kind)

/** What a table holds, by its headings alone; null when nothing fits. */
export function kindOfTable(header: string[]): Exclude<TableKind, 'documents'> | null {
  const has = (...columns: (number | undefined)[]) => columns.some((c) => c !== undefined)
  const b = guessBookings(header)
  if (has(b.date) && has(b.amount, b.debit, b.credit) && has(b.account, b.debitAccount)) return 'csvBookings'
  const p = guessPartners(header)
  if (has(p.account) && has(p.name) && has(p.street, p.zip, p.city, p.iban, p.vatId, p.email)) return 'csvPartners'
  const s = guessBalances(header)
  if (has(s.account) && (has(s.balance, s.balanceDebit, s.balanceCredit, s.opening) || (has(s.debit) && has(s.credit)))) return 'balances'
  const a = guessAccounts(header)
  return has(a.account) && has(a.name) ? 'csvAccounts' : null
}
