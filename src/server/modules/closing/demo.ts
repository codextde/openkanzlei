import { addDays, makeDate, today, year } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoNumbers, demoYears } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { type FiscalYear, saveClientSetting } from '../clients/index.ts'
import { fileByHand } from '../elster/sending.ts'
import { forgetChart } from '../ledger/chart.ts'
import { type Batch, commitBatch, post } from '../ledger/service.ts'
import { bookAllowances } from '../opos/allowance.ts'
import { record } from '../portal/approvals.ts'
import { setDeadline } from '../practice/service.ts'
import { closeYear, releaseAccounts } from './close.ts'
import { demoEur } from './demoEur.ts'
import { publicationDeadline, savePublication } from './disclosure.ts'
import { fileEbilanz, saveYearChoices, taxonomyVersion, yearChoices } from './ebilanz.ts'
import { saveDeferral } from './helpers/deferrals.ts'
import { saveWorkInput } from './helpers/frame.ts'
import { bookAll } from './helpers/index.ts'
import { saveProvision } from './helpers/provisions.ts'
import { carryForward } from './service.ts'
import { saveDeclaration } from './records.ts'
import { savePartnerAsset, savePartnerEntry } from './partnerBooks.ts'
import { saveShareholder, type ShareholderInput, shareholders } from './shareholders.ts'
import { loadTaxonomy } from './taxonomy.ts'
import { createVersion } from './versions.ts'
import { askPoint, closePoint, savePaper, savePoint, sizeOf, statementOf, steps } from './workbench.ts'

type Key = keyof typeof demoNumbers
const euro = (amount: number) => Math.round(amount * 100)

/** Who works on what in the invented firm. */
interface People {
  chief: number
  clerk: number
  owner: number
}

function owners(db: Db): void {
  const add = (key: Key, person: Partial<ShareholderInput> & { name: string }) =>
    saveShareholder(db, demoClient(db, key), { firstName: null, role: 'shareholder', person: 'natural', manager: false, numerator: 1, denominator: 1, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null, ...person })
  const hall = { zip: '74523', city: 'Schwäbisch Hall' }
  add('brandt', { firstName: 'Jonas', name: 'Brandt', manager: true, numerator: 3, denominator: 5, nominal: euro(15_000), taxId: '47182936517', street: 'Kelterweg 7', ...hall })
  add('brandt', { firstName: 'Miriam', name: 'Brandt', numerator: 2, denominator: 5, nominal: euro(10_000), taxId: '38517249660', street: 'Sulmstraße 30', zip: '74076', city: 'Heilbronn' })
  add('nordlicht', { firstName: 'Svea', name: 'Harms', manager: true, numerator: 3, denominator: 4, nominal: euro(3_750), taxId: '72948103598', street: 'Clemens-Schultz-Straße 77', zip: '20359', city: 'Hamburg' })
  add('nordlicht', { firstName: 'Tarek', name: 'Issa', numerator: 1, denominator: 4, nominal: euro(1_250), taxId: '61839502772', street: 'Fruchtallee 12', zip: '20259', city: 'Hamburg' })
  add('linde', { firstName: 'Marta', name: 'Linde', role: 'owner', manager: true, taxId: '86095742719', street: 'Am Markt 3', ...hall })
  add('weber', { firstName: 'Anke', name: 'Weber', role: 'owner', manager: true, taxId: '47036892816', street: 'Bahnhofstraße 20', zip: '74564', city: 'Crailsheim' })
  for (const [firstName, taxNumber, account] of [['Inga', '18/031/20117', '1800'], ['Ole', '18/031/20125', '1802']] as const) add('petersen', { firstName, privateAccounts: [account], name: 'Petersen', role: 'unlimited', manager: true, numerator: 1, denominator: 2, taxNumber, street: 'Dorfstraße 1', zip: '24361', city: 'Groß Wittensee' })
}

/** Ticks off the list of a year; leaves the last `rest` steps open. */
function tickOff(db: Db, client: Client, fy: FiscalYear, people: People, at: string, rest = 0): void {
  const s = statementOf(db, fy)
  const list = steps(db, client, fy, s, client.profitMethod === 'bilanz' ? sizeOf(db, client, fy, s) : null)
  const done = list.slice(0, list.length - rest).map((x) => x.id)
  db.run(`UPDATE closingSteps SET status = 'done', doneBy = ?, doneAt = ? WHERE id IN (${done.join(',')})`, [people.clerk, `${at}T14:20:00.000Z`])
  if (!rest) db.run('UPDATE closingSteps SET reviewedBy = ?, reviewedAt = ? WHERE fiscalYearId = ?', [people.chief, `${addDays(at, 4)}T09:05:00.000Z`, fy.id])
}

function yearEnd(db: Db, client: Client, fy: FiscalYear, next: FiscalYear, people: People): void {
  const y = year(fy.end)
  const provision = (kind: string, name: string, account: string, expenseAccount: string, need: number, due: string | null, yearly = true) =>
    saveProvision(db, fy, { name, kind, account, expenseAccount, yearly, taxRule: 'same', note: null }, { opening: 0, used: 0, usedBooked: false, need: euro(need), due, rate: null, note: null })
  if (client.chart === 'skr03') {
    saveWorkInput(db, fy, 'inventory', { counts: [{ kind: 'goods', value: euro(36_250), note: 'Zählung am 30.12., Eiche und Nussbaum zum letzten Einkaufspreis' }] }, people.clerk)
    saveDeferral(db, client.id, { side: 'active', title: `Messestand Baumesse Februar ${y + 1}`, amount: euro(1_250), start: `${y + 1}-02-01`, end: `${y + 1}-02-28`, byDay: false, account: '4600', booked: `${y}-12-09`, entryId: null })
    provision('accounts', 'Abschluss und Steuererklärungen', '0977', '4957', 5_200, null)
    provision('holidays', 'Urlaub und Überstunden', '0961', '4120', 3_480, null)
    provision('archive', 'Aufbewahrung von Unterlagen', '0966', '4900', 1_800, `${y + 8}-12-31`, false)
  } else {
    saveDeferral(db, client.id, { side: 'active', title: 'Entwicklungswerkzeuge, Jahreslizenz', amount: euro(2_400), start: `${y}-09-01`, end: `${y + 1}-08-31`, byDay: false, account: '6837', booked: `${y}-09-04`, entryId: null })
    provision('accounts', 'Abschluss und Steuererklärungen', '3095', '6827', 3_100, null)
  }
  bookAllowances(db, client, fy, 'all', people.clerk)
  bookAll(db, client, fy, people.clerk)
  for (const batch of db.all<Batch>("SELECT * FROM batches WHERE clientId = ? AND fiscalYearId = ? AND status = 'open'", [client.id, fy.id])) commitBatch(db, client.id, batch.id, people.clerk)
  carryForward(db, client.id, fy.id, people.clerk)
  for (const batch of db.all<Batch>("SELECT * FROM batches WHERE clientId = ? AND fiscalYearId = ? AND origin = 'opening' AND status = 'open'", [client.id, next.id])) commitBatch(db, client.id, batch.id, people.clerk)
}

function papersOf(db: Db, fy: FiscalYear, people: People, at: string, list: [position: string, title: string, text: string][]): void {
  for (const [position, title, text] of list) savePaper(db, fy, { position, title, text, documentId: null }, people.clerk)
  db.run('UPDATE closingPapers SET createdAt = $made, preparedAt = $made, reviewedBy = $by, reviewedAt = $seen WHERE fiscalYearId = $year', { made: `${at}T10:12:00.000Z`, by: people.chief, seen: `${addDays(at, 4)}T08:40:00.000Z`, year: fy.id })
}

/** The farm shop: she owns the rooms it rents, he bought his share for more than the books showed. */
function partnersOf(db: Db, years: FiscalYear[], userId: number): void {
  const farm = demoClient(db, 'petersen')
  const [inga, ole] = shareholders(db, farm.id).map((p) => p.id) as [number, number]
  const first = years.at(-1)!
  const start = year(first.start)
  const asset = { takenOn: null, leftOn: null }
  db.run("INSERT INTO accountOverrides (clientId, nr, name, basedOn) VALUES (?, '1802', 'Privatentnahmen Ole', '1800')", [farm.id])
  forgetChart(db, farm.id)
  savePartnerAsset(db, farm, first, { ...asset, shareholderId: inga, kind: 'special', account: '0100', name: 'Grundstück Hofladen', acquired: `${start - 6}-05-01`, cost: euro(28_000), months: null, rate: null, takenValue: euro(28_000) })
  savePartnerAsset(db, farm, first, { ...asset, shareholderId: inga, kind: 'special', account: '0200', name: 'Hofladen mit Packraum', acquired: `${start - 6}-05-01`, cost: euro(140_000), months: null, rate: 300, takenValue: euro(116_200) })
  savePartnerAsset(db, farm, first, { ...asset, shareholderId: ole, kind: 'supplement', account: '0100', name: 'Kundenstamm aus dem Kauf des Anteils', acquired: `${start - 2}-01-01`, cost: euro(9_000), months: 180, rate: null, takenValue: euro(7_800) })
  const book = (fy: FiscalYear, shareholderId: number, debit: string, credit: string, amount: number, date: string, text: string, opening = false) =>
    savePartnerEntry(db, farm, fy, { shareholderId, kind: 'special', date, debit, credit, amount: euro(amount), opening, text }, userId)
  book(first, inga, '2000', '3100', 62_000, first.start, 'Darlehen für den Hofladen', true)
  for (const [i, fy] of [...years].reverse().entries()) {
    const y = year(fy.start)
    book(fy, inga, '2200', '4100', 10_200, `${y}-12-31`, 'Pacht Verkaufsraum von der GbR, zwölfmal 850 €')
    book(fy, inga, '5100', '2100', 1_860 - 120 * i, `${y}-06-30`, 'Zinsen Darlehen Hofladen')
    book(fy, inga, '3100', '2100', 4_000, `${y}-06-30`, 'Tilgung Darlehen Hofladen')
    book(fy, inga, '5400', '2100', 548 + 19 * i, `${y}-01-15`, 'Gebäudeversicherung Hofladen')
    book(fy, ole, '5300', '2100', 1_260 + 84 * i, `${y}-12-15`, 'Fahrten zu Wochenmärkten mit eigenem Pkw, 0,30 € je km')
    // Both draw from one account; half of it is his.
    const drawn = db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND fiscalYearId = ? AND account = ?', [farm.id, fy.id, '1800'])!
    if (drawn) for (const entryId of post(db, farm.id, [{ date: [fy.end, today()].sort()[0]!, amount: Math.round(drawn / 2), side: 'S', account: '1802', contra: '1800', taxKey: '40', text: 'Anteil Ole an den Entnahmen' }], { userId, batchName: `Aufteilung der Entnahmen ${fy.name}` })) {
      if (fy === first) commitBatch(db, farm.id, db.value<number>('SELECT batchId FROM entries WHERE id = ?', [entryId])!, userId)
    }
    saveWorkInput(db, fy, 'ownGoods', { trade: 'food', people: [{ name: 'Inga', birth: null }, { name: 'Ole', birth: null }, { name: 'Tochter', birth: `${start - 6}-04-19` }] }, userId)
  }
}

export async function demo(db: Db): Promise<void> {
  const user = (email: string) => db.value<number>('SELECT id FROM users WHERE email = ?', [`${email}@openkanzlei.example`])!
  const people: People = { chief: user('demo'), clerk: user('mehmet'), owner: user('brandt') }
  const [current, last] = demoYears(db, 'brandt') as [FiscalYear, FiscalYear]
  const y = year(last.end)
  const on = (month: number, day: number) => [makeDate(y + 1, month, day), addDays(today(), -8)].sort()[0]!
  db.tx(() => {
    owners(db)
    demoEur(db, people.clerk)
    for (const key of ['brandt', 'linde', 'nordlicht', 'weber', 'petersen'] as const) {
      const [, before] = demoYears(db, key)
      saveClientSetting(db, before!.clientId, 'closing', { autoCarry: true, keepVatAccounts: false })
      carryForward(db, before!.clientId, before!.id)
    }
    // Losses of the first year; the tax module files the returns with the same figures.
    db.run("INSERT INTO taxLosses (clientId, kind, year, amount, assessed) SELECT ?, value, ?, ?, 1 FROM json_each('[\"kst\",\"gewst\"]')", [demoClient(db, 'nordlicht').id, y - 1, euro(12_400)])
  })

  partnersOf(db, demoYears(db, 'petersen'), people.clerk)
  const brandt = demoClient(db, 'brandt')
  const nordlicht = demoClient(db, 'nordlicht')
  for (const [key, at] of [['brandt', on(8, 21)], ['nordlicht', on(7, 16)]] as const) {
    const client = demoClient(db, key)
    const [next, fy] = demoYears(db, key) as [FiscalYear, FiscalYear]
    db.tx(() => {
      yearEnd(db, client, fy, next, people)
      setDeadline(db, { clientId: client.id, kind: 'accounts', title: `Jahresabschluss zum 31.12.${y} aufstellen`, due: `${y + 1}-06-30`, ref: `accounts:${client.id}:${y}` })
      publicationDeadline(db, client, fy)
      papersOf(db, fy, people, addDays(at, -6), key === 'brandt'
        ? [
            ['aktiva.B.I', 'Inventur', 'Zählbögen vollständig, Mengen mit fünf Stichproben geprüft. Bewertung zum letzten Einkaufspreis, kein niedrigerer Marktpreis.'],
            ['passiva.C.2', 'Abstimmung Darlehen', 'Saldo stimmt mit dem Jahreskontoauszug der VR Bank überein. Zinsen bis zum Stichtag abgegrenzt.'],
            ['aktiva.B.II', 'Forderungen', 'Alle Posten bis Ende Februar bezahlt, bis auf zwei. Pauschalwertberichtigung 1 %.'],
          ]
        : [['aktiva.B.IV', 'Bank', 'Saldo laut Kontoauszug vom 31.12.'], ['guv.1', 'Umsatzabgrenzung', 'Rechnungen aus Januar durchgesehen. Alle Leistungen gehören in das neue Jahr.']])
      const point = savePoint(db, fy, { position: 'passiva.B', title: 'Resturlaub zum 31.12. bestätigen lassen', userId: people.clerk }, people.chief)
      closePoint(db, fy, point, 'Liste vom Büro erhalten.', true, people.clerk)
      tickOff(db, client, fy, people, addDays(at, -5))
      saveDeclaration(db, fy, { signedOn: addDays(at, -2), signedBy: key === 'brandt' ? 'Jonas Brandt' : 'Svea Harms', documentId: null }, people.clerk)
    })
    await createVersion(db, client, fy, { kind: 'accounts', draft: false, note: null }, people.clerk)
    const taxonomy = loadTaxonomy(db, taxonomyVersion(fy, yearChoices(db, fy)))
    db.tx(() => {
      const approval = releaseAccounts(db, client, fy, null, people.clerk)
      const [who, email] = key === 'brandt' ? ['Jonas Brandt', 'brandt@openkanzlei.example'] : ['Svea Harms', 'svea@nordlicht-software.example']
      record(db, approval, { userId: key === 'brandt' ? people.owner : people.clerk, name: who, email, decision: 'approved', comment: key === 'brandt' ? null : 'Unterschrieben auf Papier', method: key === 'brandt' ? 'password' : 'paper' }, `${at}T16:32:00.000Z`)
      saveYearChoices(db, fy, { ...yearChoices(db, fy), final: true })
      if (taxonomy) {
        const filing = fileEbilanz(db, client, fy, people.clerk)
        if (key === 'brandt') fileByHand(db, client.id, filing, { date: addDays(at, 3), ticket: 'et00000000000000demo' }, people.clerk)
      }
      const sent = key === 'brandt' ? addDays(at, 6) : null
      savePublication(db, client, fy, { way: 'deposit', approvedOn: at, sentOn: sent, orderNumber: sent && `${sent.replaceAll('-', '').slice(2)}004711`, publishedOn: sent && addDays(sent, 1), proofId: null, note: null }, people.clerk)
      closeYear(db, client, fy, people.chief)
      db.run("UPDATE closingEvents SET at = CASE action WHEN 'deposited' THEN ? ELSE ? END WHERE fiscalYearId = ?", [`${addDays(at, 7)}T08:15:00.000Z`, `${at}T17:10:00.000Z`, fy.id])
      db.run('UPDATE closingVersions SET createdAt = ? WHERE fiscalYearId = ?', [`${addDays(at, -1)}T15:45:00.000Z`, fy.id])
    })
  }

  for (const key of ['linde', 'weber'] as const) {
    const fy = demoYears(db, key)[1]!
    db.tx(() => {
      tickOff(db, demoClient(db, key), fy, people, on(5, 11))
      saveDeclaration(db, fy, { signedOn: on(5, 11), signedBy: key === 'linde' ? 'Marta Linde' : 'Dr. Anke Weber', documentId: null }, people.clerk)
    })
    await createVersion(db, demoClient(db, key), fy, { kind: 'accounts', draft: false, note: null }, people.clerk)
    db.run('UPDATE closingVersions SET createdAt = ? WHERE fiscalYearId = ?', [`${on(5, 11)}T14:20:00.000Z`, fy.id])
  }
  db.tx(() => {
    for (const key of ['linde', 'weber'] as const) closeYear(db, demoClient(db, key), demoYears(db, key)[1]!, people.chief)
    const petersen = demoYears(db, 'petersen')[1]!
    tickOff(db, demoClient(db, 'petersen'), petersen, people, on(5, 11), 9)
    savePoint(db, petersen, { position: null, title: 'Kassenberichte Oktober bis Dezember fehlen', userId: people.clerk }, people.clerk)
    savePoint(db, petersen, { position: null, title: 'Privatanteil Transporter: Fahrtenbuch oder 1 %?', userId: people.clerk }, people.clerk)
    // The running year: a start is made.
    for (const [client, fy] of [[brandt, current], [nordlicht, demoYears(db, 'nordlicht')[0]!]] as const) {
      const s = statementOf(db, fy)
      const list = steps(db, client, fy, s, sizeOf(db, client, fy, s))
      db.run(`UPDATE closingSteps SET status = 'done', doneBy = ?, doneAt = ? WHERE id IN (${list.slice(0, 4).map((x) => x.id).join(',')})`, [people.clerk, `${addDays(today(), -3)}T09:30:00.000Z`])
      db.run(`UPDATE closingSteps SET status = 'progress' WHERE id IN (${list.slice(4, 6).map((x) => x.id).join(',')})`)
    }
    // A deposit in dollars that the manager paid out of her own pocket; the rate is invented.
    const software = demoYears(db, 'nordlicht')[0]!
    post(db, nordlicht.id, [{ date: `${y + 1}-10-06`, amount: euro(5_119.45), side: 'S', account: '1350', contra: '3510', taxKey: '40', text: 'Kaution Messestand Las Vegas', currency: 'USD', fxAmount: euro(6_000), fxRate: 1.172 }], { userId: people.clerk })
    saveWorkInput(db, software, 'accountInterest', { accounts: [{ account: '3510', credit: 3 }] }, people.clerk)
    saveWorkInput(db, software, 'currency', { rates: { USD: 1.1935 }, accounts: [{ account: '3510', currency: 'USD', foreign: null }] }, people.clerk)
    const ask = savePoint(db, current, { position: 'passiva.C.2', title: `Saldenbestätigung der VR Bank zum 31.12.${y + 1}`, userId: people.clerk }, people.clerk)
    askPoint(db, current, ask, { kind: 'document', text: 'Bitte laden Sie die Bestätigung der Bank hoch, sobald sie da ist. Sie enthält Konto, Darlehen und Sicherheiten.', due: `${y + 2}-01-20` }, people.clerk)
    savePoint(db, current, { position: 'aktiva.A.II', title: 'Kaufvertrag für die gebrauchte Kantenanleimmaschine ablegen', userId: people.clerk }, people.chief)
    savePoint(db, current, { position: 'aktiva.B.I', title: 'Inventurtermin mit Herrn Brandt abstimmen', userId: people.chief }, people.clerk)
    papersOf(db, current, people, addDays(today(), -10), [['aktiva.A.II', 'Zugänge', 'Rechnungen über 800 € durchgesehen, alle aktiviert.']])
    db.run('UPDATE closingPapers SET reviewedBy = NULL, reviewedAt = NULL WHERE fiscalYearId = ?', [current.id])
  })
}
