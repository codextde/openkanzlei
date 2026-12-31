import { addDays, addMonths, diffDays, today } from '../../../core/dates.ts'
import type { MatchRule } from '../../../core/bank/match.ts'
import { addBankDays, bankDay, isBankDay } from '../../../core/bank/target.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { demoClient, demoEnd, demoIban } from '../../demo.ts'
import { readStatements } from '../documents/read/extract.ts'
import { type Partner, post, savePartner } from '../ledger/service.ts'
import { type OpenItem, openItems } from '../opos/service.ts'
import { ledgerBalance, saveBankAccount } from './accounts.ts'
import { paperStatement } from './demoPaper.ts'
import { camtStatement, type DemoLine } from './demoStatement.ts'
import { type ImportOptions, type ImportResult, storeFile, tablesFor } from './importer.ts'
import { type Input, look } from './look.ts'
import { approve, paymentText, suggestions } from './payments.ts'
import { recall } from './recalls.ts'
import { exportPayments } from './runs.ts'
import { insertPayment } from './service.ts'

/** Some days before the end of the demo, never on a weekend or holiday. */
const day = (back: number): string => {
  let date = addDays(demoEnd(), -back)
  while (!isBankDay(date)) date = addDays(date, -1)
  return date
}

/** Who stands behind the fixed bookings of the demo ledger. */
const senders: [RegExp, string][] = [
  [/Miete Werkstatt/, 'Kolb Immobilien GbR'], [/Leasing/, 'Mobil Leasing Süd GmbH'], [/Telefon|Internet/, 'Hallnet Telefon und Internet GmbH'], [/Betriebshaftpflicht|Berufshaftpflicht/, 'Hohenloher Versicherung AG'], [/Buchführung/, 'Sommer & Partner Steuerberatung'],
  [/Darlehen/, 'Darlehenskonto'], [/Diesel/, 'Autohof Kupfertal'], [/Miete Am Markt/, 'Grundstücksverwaltung Markt'], [/Strom/, 'Stadtwerke'], [/Löhne|Gehälter|Aushilfen/, 'Sammelüberweisung Löhne'], [/Sozialversicherung/, 'AOK'],
  [/Einzahlung/, 'Bareinzahlung'], [/Privatentnahme|Entnahmen/, 'Übertrag privat'], [/Praxismiete/, 'Ärztehaus Crailsheim GbR'], [/Pacht/, 'Gemeinde Groß Wittensee'], [/Kassenzahn/, 'KZV Baden-Württemberg'], [/Rundfunk/, 'Beitragsservice'],
]
const debits = /Leasing|Telefon|haftpflicht|Buchführung|Strom|Lastschrift|Diesel|Cloudbase|Rundfunk|Kreditkarte/
const ibanFor = (account: string) => demoIban('62290110', 880_000 + Number(account))

/** What the bank shows for a booking of the ledger. */
function shown(e: { date: string; amount: number; text: string | null; doc1: string | null; discount: number | null }, partner: Partner | undefined): DemoLine {
  const text = e.text ?? ''
  const debit = e.amount < 0 && debits.test(text)
  const type = debit ? { type: 'SEPA-Lastschrift', code: '105' } : {}
  if (partner) return { date: e.date, amount: e.amount, name: partner.name, iban: partner.iban ?? ibanFor(partner.account), text: `${e.amount > 0 ? 'Rechnung ' : ''}${e.doc1 ?? ''}${e.discount ? ' abzgl. 2 % Skonto' : ''}`, ...type }
  return { date: e.date, amount: e.amount, name: senders.find(([words]) => words.test(text))?.[1] ?? text, text, ...type }
}

/** First day of the statements that are to be booked. */
const firstDay = () => addMonths(`${demoEnd().slice(0, 7)}-01`, -1)

/** What the bank shows for the bookings of a time. */
function repeated(db: Db, client: Client, nr: string, from: string, to: string): { entryId: number; line: DemoLine }[] {
  const partners = new Map(db.all<Partner>('SELECT * FROM partners WHERE clientId = ?', [client.id]).map((p) => [p.account, p]))
  return db.all<{ id: number; date: string; amount: number; contra: string; text: string | null; doc1: string | null; discount: number | null }>(
    `SELECT e.id, e.date, SUM(p.debit - p.credit) AS amount, CASE WHEN e.account = ? THEN e.contra ELSE e.account END AS contra, e.text, e.doc1, e.discount
     FROM entries e JOIN postings p ON p.entryId = e.id WHERE e.clientId = ? AND p.account = ? AND e.date BETWEEN ? AND ? AND e.phase = 'run' GROUP BY e.id HAVING amount <> 0`,
    [nr, client.id, nr, from, to],
  ).map((e) => ({ entryId: e.id, line: shown(e, partners.get(e.contra)) }))
}

/** Our own small files need no thread. */
const store = (db: Db, client: Client, file: Input, options: ImportOptions): ImportResult[] => [...look({ files: [file], tables: tablesFor(db, client, {}) })].map((f) => storeFile(db, client, f, options))

/** Weekly statements that repeat the bookings of the last two months, plus lines nobody has booked yet. */
function statements(db: Db, client: Client, nr: string, extra: DemoLine[], userId: number): void {
  const end = demoEnd()
  const start = firstDay()
  const lines = [...repeated(db, client, nr, start, end), ...extra.map((line) => ({ entryId: null, line }))].sort((a, b) => a.line.date.localeCompare(b.line.date))
  let balance = ledgerBalance(db, client.id, nr, addDays(start, -1))
  for (let from = start, number = 44; from <= end; from = addDays(from, 7), number++) {
    const to = addDays(from, 6) > end ? end : addDays(from, 6)
    const week = lines.filter((l) => l.line.date >= from && l.line.date <= to)
    if (week.length === 0) continue
    const xml = camtStatement({ iban: client.iban!, bic: client.bic, owner: client.name, number, from, to, opening: balance, lines: week.map((l) => l.line) })
    const [result] = store(db, client, { name: `Kontoauszug ${number}.xml`, bytes: new TextEncoder().encode(xml) }, { source: 'demo', userId })
    if (result?.state !== 'done') throw new Error(`Demo: ${JSON.stringify(result)}`)
    const ids = db.all<{ id: number }>('SELECT id FROM bankTransactions WHERE statementId = ? ORDER BY id', [result.statements[0]!.id])
    for (const [i, l] of week.entries()) if (l.entryId) db.insert('bankLinks', { transactionId: ids[i]!.id, entryId: l.entryId })
    balance += week.reduce((n, l) => n + l.line.amount, 0)
  }
}

/** The statement of the month before as a PDF, read like one from an archive: to look things up, not to book. */
async function archived(db: Db, client: Client, nr: string, userId: number): Promise<void> {
  const start = firstDay()
  const [from, to] = [addMonths(start, -1), addDays(start, -1)]
  const lines = repeated(db, client, nr, from, to).map((l) => l.line).sort((a, b) => a.date.localeCompare(b.date))
  const bytes = await paperStatement({ iban: client.iban!, owner: client.name, number: 43, from, to, opening: ledgerBalance(db, client.id, nr, addDays(from, -1)), lines })
  for await (const file of readStatements({ files: [{ name: 'Kontoauszug 43.pdf', bytes }], tables: tablesFor(db, client, {}) })) {
    const result = storeFile(db, client, file, { source: 'demo', userId, archiveBefore: start })
    if (result.state !== 'done') throw new Error(`Demo: ${JSON.stringify(result)}`)
  }
}

/** An invoice in dollars and the account they are paid to; without a rate of the ECB the euro are typed. */
function dollars(db: Db, userId: number): void {
  const client = demoClient(db, 'nordlicht')
  const iban = demoIban('20050550', 5_550_448)
  saveBankAccount(db, client, { kind: 'giro', name: 'Dollarkonto', account: '1810', iban, bic: client.bic, holder: client.name, currency: 'USD' })
  const partnerId = savePartner(db, client, { kind: 'customer', name: 'Pine Harbor Clinics Inc.', street: '400 Harbor Street', zip: '04101', city: 'Portland, ME', country: 'US', termDays: 30 })
  const account = db.value<string>('SELECT account FROM partners WHERE id = ?', [partnerId])!
  const month = `${demoEnd().slice(0, 7)}-01`
  // Not before this month: the returns of the months before are filed.
  const date = day(14) < month ? month : day(14)
  const paid = day(3) < date ? date : day(3)
  post(db, client.id, [{ date, amount: 327_103, side: 'S', account, contra: '4338', doc1: 'NL-US-7', text: 'Support retainer', dueDate: addDays(date, 30), currency: 'USD', fxAmount: 350_000, fxRate: 1.07 }], { userId })
  const lines: DemoLine[] = [
    { date: paid, amount: 350_000, name: 'Pine Harbor Clinics Inc.', text: 'Invoice NL-US-7' },
    { date: paid, amount: -1_200, text: 'Bankentgelt Zahlungseingang Ausland', type: 'Entgelt', code: '808' },
  ]
  const xml = camtStatement({ iban, bic: client.bic, owner: client.name, currency: 'USD', number: 1, from: date, to: demoEnd(), opening: 0, lines })
  store(db, client, { name: 'Kontoauszug USD 1.xml', bytes: new TextEncoder().encode(xml) }, { source: 'demo', userId })
}

/** Payments of customers and to suppliers that fit to open items in every way the matching knows. */
function payments(items: OpenItem[]): DemoLine[] {
  const free = items.filter((i) => i.kind === 'customer' && i.open > 0 && i.date < day(3))
  const take = (test: (i: OpenItem) => boolean) => {
    const index = free.findIndex(test)
    return index < 0 ? null : free.splice(index, 1)[0]!
  }
  const from = (i: OpenItem, amount: number, back: number, text: string): DemoLine => ({ date: day(back) < i.date ? i.date : day(back), amount, name: i.name, iban: ibanFor(i.account), text })
  const lines: DemoLine[] = []
  const reduced = items.find((i) => i.kind === 'customer' && i.discount > 0)
  if (reduced) {
    if (free.includes(reduced)) free.splice(free.indexOf(reduced), 1)
    lines.push(from(reduced, reduced.open - reduced.discount, 0, `RE ${reduced.doc1} abzgl. 2 % Skonto`))
  }
  const first = free.find((i) => free.some((o) => o !== i && o.account === i.account))
  if (first) {
    const pair = [take((i) => i === first)!, take((i) => i.account === first.account)!]
    lines.push(from(pair[0]!, pair[0]!.open + pair[1]!.open, 2, `Rechnungen ${pair.map((i) => i.doc1).join(' und ')}`))
  }
  const big = take((i) => i.open > 400_000)
  if (big) lines.push(from(big, Math.round(big.open / 200_000) * 100_000, 4, `Abschlag auf Rechnung ${big.doc1}`))
  const exact = take(() => true)
  if (exact) lines.push(from(exact, exact.open, 3, `Rechnung ${exact.doc1}`))
  const silent = take(() => true)
  if (silent) lines.push(from(silent, silent.open, 1, 'Vielen Dank'))
  return lines
}

const rule = (db: Db, client: Client, r: Partial<MatchRule> & { account: string }) => db.insert('bankRules', { clientId: client.id, direction: 'out', source: 'user', createdAt: new Date().toISOString(), ...r })

function tradingCompany(db: Db, userId: number, clerk: number): void {
  const client = demoClient(db, 'brandt')
  const partner = (account: string) => db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [client.id, account])!
  for (const [account, scheme, ref] of [['10005', 'B2B', 'TB-10005-01'], ['10006', 'CORE', 'TB-10006-01']] as const) {
    const p = partner(account)
    savePartner(db, client, { kind: 'customer', name: p.name, iban: ibanFor(account), mandateRef: ref, mandateDate: addDays(demoEnd(), -200) }, p.id)
    db.insert('bankMandates', { partnerId: p.id, clientId: client.id, scheme, once: false })
  }
  saveBankAccount(db, client, { kind: 'giro', name: 'Girokonto VR Bank', account: '1200', iban: client.iban, bic: client.bic, holder: client.name })
  const savings = demoIban('62250030', 5550218)
  saveBankAccount(db, client, { kind: 'savings', name: 'Tagesgeld Sparkasse', account: '1210', iban: savings, holder: client.name })
  rule(db, client, { text: 'Autohof Kupfertal', account: '4530', taxKey: '9', bookingText: 'Diesel', cost1: '200' })
  rule(db, client, { name: 'Kochertal-Anzeiger', account: '4600', taxKey: '9', bookingText: 'Anzeige Kochertal-Anzeiger', cost1: '300' })
  rule(db, client, { iban: demoIban('50010517', 700_881), account: '4806', taxKey: '9', source: 'learned', hits: 3 })

  // The cash discount of this one ends before the next payment run.
  post(db, client.id, [{ date: day(12), amount: 428_400, side: 'H', account: '70001', contra: '3400', doc1: 'RE88214', text: 'Eiche Rohware', dueDate: addDays(day(12), 30) }], { userId })
  const veneer = savePartner(db, client, { kind: 'supplier', name: 'Cascadia Veneer Inc.', street: '18 Mill Road', zip: '97103', city: 'Astoria, OR', country: 'US', termDays: 30 })
  // Booked at 1,0850; the bank takes a little more euro for the same dollars later.
  post(db, client.id, [{ date: day(30), amount: 221_198, side: 'H', account: db.value<string>('SELECT account FROM partners WHERE id = ?', [veneer])!, contra: '3559', doc1: 'CV-5512', text: 'Nussbaum Furnier', dueDate: addDays(day(30), 30), currency: 'USD', fxAmount: 240_000, fxRate: 1.085 }], { userId })
  const debit = db.one<{ amount: number; doc1: string | null }>("SELECT amount, doc1 FROM entries WHERE clientId = ? AND account = '1200' AND contra = '10006' AND side = 'S' AND date < ? ORDER BY date DESC LIMIT 1", [client.id, day(4)])

  const items = openItems(db, client.id, { asOf: demoEnd() })
  const bill = items.find((i) => i.kind === 'supplier' && i.open > 0 && i.discount === 0 && i.doc1 !== 'CV-5512')
  statements(db, client, '1200', [
    ...payments(items),
    ...(bill ? [{ date: day(1), amount: -bill.open, name: bill.name, iban: partner(bill.account).iban ?? undefined, text: `${bill.doc1} Kd-Nr. 20417` }] : []),
    { date: day(4), amount: -225_310, name: 'Cascadia Veneer Inc.', text: 'Invoice CV-5512', type: 'Auslandsüberweisung', code: '201', fx: { currency: 'USD', amount: 240_000 } },
    ...(debit ? [{ date: day(2), amount: -debit.amount - 300, name: partner('10006').name, iban: ibanFor('10006'), text: `Rechnung ${debit.doc1}`, type: 'Rückgabe Lastschrift', returned: 'MD06', fee: 300 }] : []),
    { date: day(6), amount: -2_000_000, name: client.name, iban: savings, text: 'Umbuchung Tagesgeld' },
    { date: day(5), amount: -9_640, name: 'Autohof Kupfertal', text: 'Kartenzahlung girocard', type: 'Kartenzahlung', code: '106' },
    { date: day(5), amount: -23_681, name: 'Kochertal-Anzeiger Verlag GmbH', iban: demoIban('62250030', 700_992), text: 'Anzeige Innenausbau, Auftrag 55120' },
    { date: day(3), amount: -10_591, name: 'CAD Direkt Software GmbH', iban: demoIban('50010517', 700_881), text: 'Wartung Lizenz 4471', type: 'SEPA-Lastschrift', code: '105' },
    { date: day(2), amount: -118_430, name: 'BG Holz und Metall', iban: demoIban('50050000', 700_773), text: 'Beitrag Vorschuss Mitglied 4711830', type: 'SEPA-Lastschrift', code: '105' },
    { date: day(1), amount: -4_783, name: 'Hagner Werkzeuge', text: 'Kartenzahlung girocard', type: 'Kartenzahlung', code: '106' },
    { date: day(0), amount: -1_490, text: 'Entgeltabschluss Kontoführung', type: 'Entgeltabschluss', code: '808' },
  ], userId)
  statements(db, { ...client, iban: savings, bic: 'SOLADES1SHA' }, '1210', [{ date: day(5), amount: 2_000_000, name: client.name, iban: client.iban!, text: 'Umbuchung Tagesgeld', type: 'Gutschrift' }], userId)

  const due = bankDay(today())
  const offered = suggestions(db, client.id, 'supplier', due, addDays(due, 30)).filter((s) => s.entryId !== bill?.entryId && s.open > 0 && s.iban && !s.discount)
  const pay = (p: Omit<Parameters<typeof insertPayment>[2], 'kind' | 'date'> & { date?: string }) => insertPayment(db, client.id, { kind: 'transfer', date: due, ...p }, clerk)
  const invoices = offered.slice(0, 4).map((s) => {
    const list = [{ entryId: s.entryId, amount: s.open - s.discount, discount: s.discount, doc1: s.doc1 }]
    return pay({ purpose: 'supplier', name: s.name, iban: s.iban!, amount: list[0]!.amount, text: paymentText(list), partnerId: s.partnerId, items: list })
  })
  const deposit = pay({ purpose: 'other', name: 'Kolb Immobilien GbR', iban: demoIban('62290110', 700_551), amount: 85_000, text: 'Nebenkosten Werkstatt, Abrechnung Vorjahr', account: '4240' })
  const freight = pay({ purpose: 'other', name: 'Spedition Haag KG', iban: demoIban('60050101', 700_662), amount: 41_650, text: 'Fracht FR-20931', account: '3800' })
  const run = [...invoices.slice(0, 2), deposit, freight]
  approve(db, client, run, userId)
  const accountId = db.value<number>('SELECT id FROM bankAccounts WHERE clientId = ? AND account = ?', [client.id, '1200'])!
  exportPayments(db, client, run, accountId, userId)
  pay({ purpose: 'other', name: 'Innung Schreinerhandwerk', iban: demoIban('62050000', 700_113), amount: 38_500, text: 'Beitrag 1. Halbjahr, Mitglied 1180', account: '4380' })
  pay({ purpose: 'supplier', name: 'Cascadia Veneer Inc.', iban: '5550104471', bic: 'TESTUS33XXX', amount: 18_000, currency: 'USD', abroad: { charges: 'SHA', street: '18 Mill Road', zip: '97103', city: 'Astoria, OR', country: 'US', bank: null }, text: 'Samples walnut, order 5530', partnerId: veneer })
  // A debit handed in twice by mistake: the bank is asked not to collect it.
  const collect = addBankDays(today(), 3)
  const claim = suggestions(db, client.id, 'customer', collect, addDays(collect, 60)).find((s) => s.open > 0 && s.iban && !s.fx)
  if (claim) {
    const list = [{ entryId: claim.entryId, amount: claim.open, discount: 0, doc1: claim.doc1 }]
    const debit = [insertPayment(db, client.id, { kind: 'debit', purpose: 'customer', name: claim.name, iban: claim.iban!, amount: claim.open, text: paymentText(list), date: collect, partnerId: claim.partnerId, items: list }, clerk)]
    approve(db, client, debit, userId)
    exportPayments(db, client, debit, accountId, userId)
    recall(db, client, debit, 'recall', 'DUPL', userId)
  }
  const course = pay({ purpose: 'other', name: 'Holzfachschule Süd', iban: demoIban('60050101', 700_224), amount: 64_900, text: 'Lehrgang CNC, Anmeldung 3307', account: '4945', date: bankDay(addDays(due, 7)) })
  approve(db, client, [course], userId)
}

/** Two months of statements that agree with the ledger, some lines to book, rules of clients and of the firm, mandates, a debit that came back, dollars, a statement as PDF and one payment run. */
export async function demo(db: Db): Promise<void> {
  const chief = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")!
  const clerk = db.value<number>("SELECT id FROM users WHERE email LIKE 'mehmet@%'") ?? chief
  db.tx(() => {
    tradingCompany(db, chief, clerk)
    const others: [key: Parameters<typeof demoClient>[1], nr: string, extra: DemoLine[]][] = [
      ['linde', '1800', [
        { date: day(4), amount: -3_892, name: 'Großmarkt Hohenlohe', text: 'Kartenzahlung girocard', type: 'Kartenzahlung', code: '106' },
        { date: day(2), amount: -5_508, name: 'Beitragsservice', iban: demoIban('37050198', 700_004), text: 'Rundfunkbeitrag 4. Quartal', type: 'SEPA-Lastschrift', code: '105' },
        { date: day(0), amount: -990, text: 'Kontoführung', type: 'Entgeltabschluss', code: '808' },
      ]],
      ['nordlicht', '1800', openItems(db, demoClient(db, 'nordlicht').id, { asOf: demoEnd() }).filter((i) => i.kind === 'customer' && i.open > 0 && diffDays(i.date, day(1)) > 7).slice(0, 2).map((i, n) => ({ date: day(1 + n), amount: i.open, name: i.name, iban: ibanFor(i.account), text: n ? 'Invoice' : `Rechnung ${i.doc1}` }))],
      ['weber', '1200', [{ date: day(3), amount: -21_420, name: 'Dental Depot Franken', iban: demoIban('76050101', 700_005), text: 'RG 88120 Verbrauchsmaterial' }, { date: day(0), amount: -2_450, text: 'Kontoführung Entgeltabschluss', type: 'Entgeltabschluss', code: '808' }]],
      ['petersen', '1200', [{ date: day(2), amount: -31_540, name: 'Agravis Verpackungen', iban: demoIban('21050170', 700_006), text: 'Rechnung 2208 Tüten und Kisten' }]],
    ]
    for (const [key, nr, extra] of others) {
      const client = demoClient(db, key)
      saveBankAccount(db, client, { kind: 'giro', name: `Girokonto ${client.bankName}`, account: nr, iban: client.iban, bic: client.bic, holder: client.name })
      statements(db, client, nr, extra, chief)
    }
    dollars(db, chief)
    const common = (chart: 'skr03' | 'skr04', r: { iban?: string; text?: string; account: string; taxKey?: string; groupId?: number }) => db.insert('bankFirmRules', { chart, direction: 'out', createdAt: new Date().toISOString(), createdBy: chief, ...r })
    common('skr03', { text: 'Hagner Werkzeuge', account: '4985', taxKey: '9' })
    common('skr04', { iban: demoIban('37050198', 700_004), account: '6430' })
    const groupId = db.value<number>("SELECT id FROM clientGroups WHERE name = 'Betriebe mit Lohn'")
    if (groupId) common('skr03', { text: 'Kochertal-Anzeiger', account: '4600', taxKey: '9', groupId })
    rule(db, demoClient(db, 'linde'), { name: 'Großmarkt Hohenlohe', account: '5300', bookingText: 'Wareneinkauf Großmarkt' })
    rule(db, demoClient(db, 'weber'), { iban: demoIban('76050101', 700_005), account: '3200', source: 'learned', hits: 4 })
    rule(db, demoClient(db, 'petersen'), { iban: demoIban('21050170', 700_006), account: '4710', taxKey: '9', source: 'learned', hits: 2 })
  })
  await archived(db, demoClient(db, 'weber'), '1200', chief)
}
