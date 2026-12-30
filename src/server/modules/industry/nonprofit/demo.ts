import { addDays, addMonths, endOfMonth, makeDate } from '../../../../core/dates.ts'
import { at, nonprofitNr } from '../../../../core/industry/nonprofit/accounts.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { getClient } from '../../../access.ts'
import type { Db } from '../../../db.ts'
import { demoEnd, demoIban, demoYear, random } from '../../../demo.ts'
import type { Client } from '../../../module.ts'
import { addFiscalYear, createClient } from '../../clients/index.ts'
import { post } from '../../ledger/service.ts'
import { savePackSettings } from '../store.ts'
import type { Activate } from '../types.ts'
import { giveReceipt } from './donations.ts'
import { runDues } from './dues.ts'
import { membersOf, saveMember } from './members.ts'
import { settingsOf } from './settings.ts'
import { makeCenters } from './spheres.ts'

const surnames = ['Albinger', 'Bronnweiler', 'Dürrhammer', 'Eckfelder', 'Finkentobel', 'Gröner', 'Häfelinger', 'Immerfroh', 'Jungbronn', 'Kaltschmied', 'Lindacher', 'Mooswieser', 'Nussdorfer', 'Osterlein', 'Pfisterling', 'Quellmaier', 'Rebmannsau', 'Schönblick', 'Talheimer', 'Ulmenrain', 'Vogelsinger', 'Wiesental', 'Ziegelhütter', 'Obertaler']
const firstNames = ['Anna', 'Bernd', 'Clara', 'Dieter', 'Elif', 'Frank', 'Greta', 'Hannes', 'Ines', 'Jakob', 'Karin', 'Lukas', 'Mila', 'Norbert', 'Olga', 'Paul', 'Rosa', 'Stefan', 'Tilda', 'Uwe', 'Vera', 'Willi']
const streets = ['Kocherweg', 'Turnhallenstraße', 'Am Sportplatz', 'Lindenrain', 'Mühläcker']
const place = { zip: '74523', city: 'Schwäbisch Hall' }

/** An invented sports club with its own clubhouse: two years, all four spheres, members, donations and reserves. */
export async function demo(db: Db, activatePack: Activate): Promise<void> {
  const userId = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
  const { client, receipts } = db.tx(() => seed(db, activatePack, userId))
  for (const [date, ids] of receipts) await giveReceipt(db, client, ids, date, userId)
}

function seed(db: Db, activatePack: Activate, userId: number | null): { client: Client; receipts: [string, number[]][] } {
  const y = demoYear()
  const end = demoEnd()
  const r = random(1921)
  const first = `${y - 1}-01-01`
  const id = createClient(db, {
    number: 10007, name: 'Turn- und Sportverein Kocherau 1921 e.V.', legalForm: 'verein', chart: 'skr03', profitMethod: 'euer', vatMethod: 'ist', vatPeriod: 'quarter', fiscalYearStart: first, state: 'BW', tradeTaxRate: 400,
    street: 'Am Sportplatz 1', ...place, email: 'vorstand@tsv-kocherau.example', phone: '0791 5550170', contact: 'Hannes Talheimer', industry: 'Sportverein', taxNumber: '9198005310072', taxOffice: '9198', registerCourt: 'Stuttgart', registerNumber: 'VR 570021',
    bankName: 'Sparkasse', iban: demoIban('62250030', 5550770), bic: 'SOLADES1SHA', creditorId: 'DE98ZZZ09999999999', since: `${y - 9}-02-01`,
  })
  addFiscalYear(db, id, `${y}-01-01`)
  const client = getClient(db, id)
  activatePack(db, client, 'nonprofit', userId)
  savePackSettings(db, id, 'nonprofit', {
    ...settingsOf(db, client), purposes: 'des Sports (§ 52 Abs. 2 Satz 1 Nr. 21 AO)', statutes: `${y - 4}-03-18`, sports: true, signer: 'Hannes Talheimer, 1. Vorsitzender',
    notice: { kind: 'freistellung', office: 'Schwäbisch Hall', taxNumber: '84085/31007', date: `${y - 2}-09-12`, period: `${y - 5} bis ${y - 3}` }, freeBefore: [{ year: y - 2, amount: 180_000 }],
  })
  makeCenters(db, id)
  const nr = (n: number) => nonprofitNr('skr03', n)
  const key = db.insert('npKeys', { clientId: id, name: 'Vereinsheim nach Nutzung', shares: JSON.stringify({ ideell: 45, zweck: 25, geschaeft: 30 }) })
  for (const account of ['4240', '4250', '4260', '4360', '4831', '2120']) db.insert('npAccounts', { clientId: id, account, target: `key:${key}` })
  for (const account of ['4955', '4970', '4920', '4210', '4909']) db.insert('npAccounts', { clientId: id, account, target: 'ideell' })

  post(db, id, ([['0115', 146_000, 'S'], ['0400', 11_800, 'S'], ['1200', 61_300, 'S'], ['0640', 42_000, 'H'], ['0800', 177_100, 'H']] as const).map(([account, euro, side]): EntryInput => ({ date: first, amount: euro * 100, side, account, contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' })), { userId, origin: 'opening' })

  const fee = (name: string, euro: number, interval: string, prorated = 1, n: number = at.dues) => db.insert('npFees', { clientId: id, name, amount: euro * 100, interval, prorated, account: n === at.dues ? null : nr(n) })
  const fees = { adult: fee('Erwachsene', 108, 'year'), youth: fee('Jugend bis 18', 54, 'year'), family: fee('Familie', 192, 'year'), free: fee('In Familie enthalten', 0, 'year'), passive: fee('Passiv', 40, 'year', 0), tennis: fee('Tennis', 45, 'quarter') }
  const groups = ['Turnen', 'Fußball', 'Handball', 'Leichtathletik']
  let count = 0
  const join = (name: string, feeId: number | null, age: number, joined: string, more: { payerId?: number; left?: string; street?: string; groupName?: string } = {}) => {
    count++
    const paying = !more.payerId && count % 4 !== 0
    return saveMember(db, client, {
      nr: 100 + count, name, born: makeDate(y - age, r.int(1, 12), r.int(1, 28)), street: more.street ?? `${r.pick(streets)} ${r.int(1, 60)}`, ...place, email: null, phone: null, joined, left: more.left ?? null, feeId, payerId: more.payerId ?? null,
      groupName: more.groupName ?? (feeId === fees.tennis ? 'Tennis' : r.pick(groups)), note: null, iban: paying ? demoIban('62250030', 7_100_000 + count) : null, mandateRef: null, mandateDate: paying ? joined : null,
    })
  }
  const since = () => `${y - r.int(2, 24)}-0${r.int(1, 9)}-01`
  for (let n = 0; n < surnames.length * 2; n++) {
    const name = surnames[(n * 5) % surnames.length]!
    const who = firstNames[(n * 3) % firstNames.length]!
    if (n % 4 === 0) {
      const street = `${r.pick(streets)} ${r.int(1, 60)}`
      const payerId = join(`${who} ${name}`, fees.family, r.int(34, 48), since(), { street })
      join(`${firstNames[(n + 7) % 22]} ${name}`, fees.free, r.int(33, 47), since(), { payerId, street })
      join(`${firstNames[(n + 12) % 22]} ${name}`, fees.free, r.int(6, 15), `${y - 3}-09-01`, { payerId, street })
    } else {
      join(`${who} ${name}`, n % 4 === 1 ? fees.adult : n % 4 === 2 ? (n % 8 === 2 ? fees.tennis : fees.passive) : fees.adult, r.int(22, 74), since())
      join(`${firstNames[(n + 5) % 22]} ${name}`, n % 3 ? fees.youth : fees.adult, n % 3 ? r.int(7, 17) : r.int(20, 60), n % 7 === 3 ? `${y}-05-01` : since(), n % 19 === 9 ? { left: `${y}-06-30` } : {})
    }
  }

  const entries: EntryInput[] = []
  const add = (date: string, side: 'S' | 'H', contra: string, euro: number, text: string, more: Partial<EntryInput> = {}) => void (date <= end && entries.push({ date, amount: Math.round(euro * 100), side, account: '1200', contra, text, ...more }))
  const trainers = [['Ines Jungbronn', 'Trainerin Turnen', 230], ['Paul Gröner', 'Trainer Fußball Jugend', 275], ['Rosa Lindacher', 'Trainerin Handball', 240]] as const
  for (let m = 0; m < 24; m++) {
    const year = y - 1 + Math.floor(m / 12)
    const month = (m % 12) + 1
    const day = (d: number) => makeDate(year, month, d)
    const more = year === y ? 1.09 : 1
    const summer = month >= 5 && month <= 9 ? 1.35 : 0.85
    if (month === 3) add(day(12), 'S', nr(10), 17_500, 'Zuschuss Stadt für Jugendarbeit')
    if (month === 4) add(day(20), 'S', nr(11), 11_400, 'Zuschuss Landessportbund Übungsleiter')
    if (month === 10) add(day(6), 'S', nr(11), 4_200, 'Zuschuss Sportkreis Geräte')
    if (month === 2 || month === 9) add(day(18), 'S', nr(30), 5_350 * more, `Kursgebühren ${month === 2 ? 'Frühjahr' : 'Herbst'}`)
    if (month % 2 === 1) add(day(23), 'S', nr(32), (780 + r.int(0, 260)) * more, 'Eintritt Heimspiele')
    if (month === 6) add(day(14), 'S', nr(31), 1_940, 'Meldegelder Kochertallauf')
    if (month === 7) add(day(19), 'S', nr(42), 6_350 * more, 'Sommerfest Getränke'), add(day(19), 'S', nr(year < 2026 ? 41 : 40), 4_120 * more, 'Sommerfest Speisen'), add(day(21), 'H', nr(93), 3_050, 'Sommerfest Zelt und Musik')
    if (month === 1) add(day(28), 'S', nr(43), 5_950, 'Bandenwerbung Jahresrechnung')
    if (month === 12) add(day(5), 'S', nr(45), 1_480, 'Weihnachtsbasar')
    add(day(4), 'S', nr(42), (1_190 + r.int(0, 180)) * summer * more, 'Vereinsheim Getränke')
    add(day(4), 'S', nr(year < 2026 ? 41 : 40), (640 + r.int(0, 120)) * summer * more, 'Vereinsheim Speisen')
    add(day(9), 'H', nr(91), (510 + r.int(0, 80)) * summer, 'Getränke Vereinsheim')
    add(day(11), 'H', nr(90), (260 + r.int(0, 60)) * summer, 'Lebensmittel Vereinsheim')
    if (month % 3 === 0) add(endOfMonth(day(1)), 'S', nr(20), 38 + r.int(0, 9), 'Zinsen Tagesgeld')
    add(day(5), 'S', nr(21), 420, 'Pacht Mobilfunkstandort')
    for (const [name, what, euro] of trainers) add(day(28), 'H', nr(at.trainer), euro, `${what} ${name}`)
    if (month === 11) add(day(30), 'H', nr(at.office), 840, 'Platzwart Willi Osterlein'), add(day(30), 'H', nr(at.office), 480, 'Kassenprüfung und Finanzen Karin Ulmenrain')
    add(day(15), 'H', nr(80), 610, 'Honorar Kursleitung')
    add(day(3), 'H', '4210', 1_150, 'Miete Kreissporthalle')
    add(day(27), 'H', '4909', 1_450, 'Rechnung Trainer Herrenmannschaft')
    add(day(16), 'H', '4240', 520 + (month < 4 || month > 10 ? 260 : 0) + r.int(0, 70), 'Strom und Gas Vereinsheim')
    add(day(17), 'H', '4250', 290, 'Reinigung Vereinsheim')
    if (month === 1) add(day(20), 'H', '4360', 1_860, 'Gebäudeversicherung'), add(day(22), 'H', nr(67), 940, 'Sportversicherung'), add(day(24), 'H', nr(62), 2_310, 'Abgaben Landessportbund und Fachverbände')
    if (month === 5) add(day(12), 'H', nr(63), 3_480, 'Trikots und Bälle'), add(day(13), 'H', '4260', 2_150, 'Reparatur Heizung Vereinsheim')
    if (month === 8) add(day(8), 'H', nr(63), 1_920, 'Matten Turnhalle'), add(day(26), 'H', nr(66), 1_360, 'Busfahrt Trainingslager')
    if (month % 2 === 0) add(day(21), 'H', nr(81), 390 + r.int(0, 90), 'Schiedsrichter und Spielbetrieb')
    if (month === 6) add(day(16), 'H', nr(81), 1_120, 'Kochertallauf Zeitnahme')
    if (month === 11) add(day(9), 'H', nr(65), 1_240, 'Ehrungsabend')
    add(day(25), 'H', '4970', 14.9, 'Kontoführung')
    if (month % 3 === 0) add(day(30 - (month === 2 ? 2 : 0)), 'H', '0640', 1_000, 'Tilgung Darlehen Vereinsheim'), add(day(30), 'H', '2120', 285, 'Zinsen Darlehen Vereinsheim')
    if (month === 12) {
      const close = { side: 'S' as const, phase: 'close' as const }
      if (day(31) <= end) entries.push({ date: day(31), amount: 365_000, account: '4831', contra: '0115', text: 'Abschreibung Vereinsheim', ...close }, { date: day(31), amount: 196_000, account: '4830', contra: '0400', text: 'Abschreibung Sportgeräte', ...close })
    }
  }
  add(`${y}-10-08`, 'H', '4930', 186.4, 'Drucker und Papier')
  post(db, id, entries, { userId, origin: 'bank' })
  db.insert('npAccounts', { clientId: id, account: '4830', target: 'ideell' })

  dues(db, client, y, end, userId)
  payVat(db, id, end, userId)
  reserves(db, id, y, end)
  helpers(db, id, y, end)
  return { client: getClient(db, id), receipts: gifts(db, client, y, end, userId) }
}

function dues(db: Db, c: Client, y: number, end: string, userId: number | null): void {
  const members = membersOf(db, c.id)
  const pay = (runId: number, due: string) => {
    const open = db.all<{ account: string; amount: number; doc1: string; text: string }>("SELECT account, amount, doc1, text FROM entries WHERE clientId = ? AND origin = ?", [c.id, `np:dues:${runId}`])
    const mandate = new Set(members.filter((m) => m.mandateRef).map((m) => m.account))
    const paid = open.flatMap((e, n): EntryInput[] => {
      const date = addDays(due, mandate.has(e.account) ? 0 : 9 + (n % 20))
      return date > end || (due > `${y}-01-01` && n % 13 === 7) ? [] : [{ date, amount: e.amount, side: 'S', account: '1200', contra: e.account, doc1: e.doc1, text: e.text }]
    })
    if (paid.length) post(db, c.id, paid, { userId, origin: 'bank' })
  }
  const run = (name: string, day: string, dueDate: string) => dueDate <= end && pay(runDues(db, c, { name, day, dueDate, collect: false }, userId).id, dueDate)
  for (const year of [y - 1, y]) {
    run(`Beitrag ${year}`, `${year}-01-01`, `${year}-02-02`)
    // The last quarter of the current year is left for the user.
    for (const [n, month] of (['04', '07', '10'] as const).entries()) if (year < y || n < 2) run(`Tennis ${n + 2}. Quartal ${year}`, `${year}-${month}-01`, `${year}-${month}-15`)
  }
}

/** Pays the VAT of each quarter on the tenth of the second month after it. */
function payVat(db: Db, clientId: number, end: string, userId: number | null): void {
  const first = db.value<string>('SELECT min(start) FROM fiscalYears WHERE clientId = ?', [clientId])!
  for (let from = first; ; from = addMonths(from, 3)) {
    const next = addMonths(from, 3)
    const date = addDays(addMonths(next, 1), 9)
    if (date > end) return
    const due = db.value<number>("SELECT coalesce(sum(credit - debit), 0) FROM postings WHERE clientId = ? AND date >= ? AND date < ? AND vatRole IN ('out', 'in')", [clientId, from, next])!
    if (due) post(db, clientId, [{ date, amount: Math.abs(due), side: due > 0 ? 'H' : 'S', account: '1200', contra: '1780', text: 'Umsatzsteuer Vorauszahlung' }], { userId, origin: 'bank' })
  }
}

function reserves(db: Db, clientId: number, y: number, end: string): void {
  const reserve = (kind: string, name: string, reason: string | null, goal: number | null, until: string | null, moves: [string, number, string][]) => {
    const reserveId = db.insert('npReserves', { clientId, kind, name, reason, goal: goal && goal * 100, until })
    for (const [date, euro, note] of moves) if (date <= end) db.insert('npMoves', { clientId, reserveId, date, amount: euro * 100, note })
  }
  reserve('projekt', 'Flutlicht auf LED umrüsten', `Beschluss der Mitgliederversammlung vom 14.03.${y - 1}, Angebot über 38.000 Euro liegt vor, Umbau im Frühjahr ${y + 1}`, 38_000, `${y + 1}-06-30`, [[`${y - 1}-12-31`, 21_000, 'Erste Rate'], [`${y}-11-30`, 12_000, 'Zweite Rate']])
  reserve('betrieb', 'Drei Monate laufende Kosten', 'Übungsleiter, Energie und Darlehen für drei Monate', null, null, [[`${y - 1}-12-31`, 9_500, 'Vorstandsbeschluss']])
  reserve('frei', 'Freie Rücklage', null, null, null, [[`${y - 1}-12-31`, 7_000, 'Vorstandsbeschluss']])
}

function helpers(db: Db, clientId: number, y: number, end: string): void {
  const list = [['Ines Jungbronn', 'trainer', 'Turnen', `${y}-01-08`, 0], ['Paul Gröner', 'trainer', 'Fußball Jugend', `${y}-01-08`, 30_000], ['Rosa Lindacher', 'trainer', 'Handball', `${y}-01-10`, 0], ['Willi Osterlein', 'office', 'Platzwart', null, 0], ['Karin Ulmenrain', 'office', 'Kasse', `${y}-01-15`, 0]] as const
  for (const [name, kind, activity, declaredOn, elsewhere] of list) {
    const helperId = db.insert('npHelpers', { clientId, name, kind, activity })
    for (const year of [y - 1, y]) db.insert('npHelperYears', { helperId, year, declaredOn: declaredOn?.replace(String(y), String(year)) ?? null, elsewhere: year === y ? elsewhere : 0 })
    // The newest payment of one coach is left for the user to assign.
    const paid = db.all<{ id: number; date: string; amount: number }>('SELECT id, date, amount FROM entries WHERE clientId = ? AND contra IN (?, ?) AND text LIKE ? ORDER BY date', [clientId, nonprofitNr('skr03', at.trainer), nonprofitNr('skr03', at.office), `%${name}`])
    for (const e of name === 'Rosa Lindacher' && end.startsWith(String(y)) ? paid.slice(0, -1) : paid) db.insert('npAllowances', { clientId, helperId, date: e.date, amount: e.amount, entryId: e.id })
  }
}

function gifts(db: Db, c: Client, y: number, end: string, userId: number | null): [string, number[]][] {
  const donors = { shop: ['Sporthaus Bronnweiler', 'Marktgasse 7'], olga: ['Olga Rebmannsau', 'Lindenrain 12'], bernd: ['Bernd Eckfelder', 'Mühläcker 3'], frank: ['Frank Quellmaier', 'Kocherweg 21'] } as const
  const give = (date: string, who: keyof typeof donors, euro: number, kind: 'money' | 'goods' | 'waiver', more: object = {}): number => {
    if (date > end) return 0
    const [donor, street] = donors[who]
    const account = { money: '1200', goods: nonprofitNr('skr03', 63), waiver: nonprofitNr('skr03', 66) }[kind]
    const [entryId] = post(db, c.id, [{ date, amount: euro * 100, side: 'S', account, contra: nonprofitNr('skr03', { money: at.gift, goods: at.goods, waiver: at.waiver }[kind]), text: `Spende ${donor}` }], { userId, origin: 'manual' })
    return db.insert('npDonations', { clientId: c.id, date, kind, amount: euro * 100, donor, street, ...place, entryId, ...more })
  }
  const before = [give(`${y - 1}-04-11`, 'olga', 500, 'money'), give(`${y - 1}-10-20`, 'olga', 1_500, 'money')]
  give(`${y - 1}-12-12`, 'frank', 6_000, 'money')
  const goods = give(`${y}-03-17`, 'shop', 1_190, 'goods', { goods: '2 Tischtennisplatten, neu, Baujahr laufendes Jahr, Kaufpreis 1.190 Euro laut Rechnung', origin: 'business', proof: 1 })
  give(`${y}-05-06`, 'bernd', 250, 'money')
  give(`${y}-07-02`, 'frank', 8_000, 'money')
  give(`${y}-09-15`, 'bernd', 186, 'waiver', { basis: `Reisekostenordnung, Beschluss des Vorstands vom 12.01.${y}` })
  give(`${y}-10-03`, 'olga', 1_000, 'money')
  // One more gift is only in the books.
  if (`${y}-11-18` <= end) post(db, c.id, [{ date: `${y}-11-18`, amount: 40_000, side: 'S', account: '1200', contra: nonprofitNr('skr03', at.gift), text: 'Spende Nikolaus Talheimer' }], { userId, origin: 'bank' })
  return [[`${y}-01-15`, before], ...(goods ? [[`${y}-03-20`, [goods]] as [string, number[]]] : [])]
}
