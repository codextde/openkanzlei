import { addDays, addMonths, endOfMonth, formatDate, today, year as yearOf } from '../../../core/dates.ts'
import { readable } from '../../../core/elster/readable.ts'
import { taxOffice } from '../../../core/elster/taxnumber.ts'
import { formatEuro } from '../../../core/money.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { nextWorkday } from '../../../core/tax/deadlines.ts'
import { ossSchemes } from '../../../core/vat/oss.ts'
import { periodLabel, periodRange, periodsOf } from '../../../core/vat/periods.ts'
import type { Db } from '../../db.ts'
import { getClient } from '../../access.ts'
import { demoClient, demoEnd, demoIban, demoNumbers, demoYear, random } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { letterPdf } from '../../pdf.ts'
import { saveClientSetting } from '../clients/index.ts'
import { declaredAmount, saveAssessment } from '../elster/assessed.ts'
import { checkFiling, fileByHand } from '../elster/sending.ts'
import { getFiling } from '../elster/service.ts'
import { saveDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { commitBatch, post, savePartner } from '../ledger/service.ts'
import { officeAddress } from '../practice/letters.ts'
import { setSetting } from '../system/settings.ts'
import { prepareAnnual } from './annual.ts'
import { ossDue, ossFiled, ossPeriod } from './oss.ts'
import { prepareReturn, prepareSpecialPrepayment, specialPrepaymentOf, vatYear } from './returns.ts'
import { ossTitle, settlementAccounts, vatSettings } from './service.ts'
import { saveAsset, setUse } from './split.ts'
import { prepareZm, zmDue, zmYear } from './zm.ts'

/** Subscriptions of private customers in other member states, under the One-Stop-Shop. */
function abroad(db: Db, client: Client, y: number, userId: number): void {
  const r = random(83)
  const entries: EntryInput[] = []
  for (let month = `${y - 1}-01-01`; month <= demoEnd(); month = addMonths(month, 1)) {
    for (const [country, name, rate, low, high] of [['AT', 'Österreich', 20, 480, 640], ['FR', 'Frankreich', 20, 300, 430], ['NL', 'Niederlande', 21, 240, 350]] as const) {
      const date = `${month.slice(0, 7)}-28`
      if (date <= demoEnd()) entries.push({ date, amount: r.euro(low, high), side: 'S', account: '1800', contra: '4331', country, vatRate: rate, doc1: `APP${month.slice(2, 7).replace('-', '')}${country}`, text: `App-Abos Privatkunden ${name}` })
    }
  }
  post(db, client.id, entries, { userId })
}

/** Fan articles from a warehouse in Zurich, sent straight to private customers and reported under the import scheme. */
function fromZurich(db: Db, client: Client, y: number, userId: number): void {
  const r = random(97)
  const entries: EntryInput[] = []
  for (let month = `${y}-01-01`; month <= demoEnd(); month = addMonths(month, 1)) {
    for (const [country, name, rate] of [['AT', 'Österreich', 20], ['DE', 'Deutschland', 19], ['IT', 'Italien', 22]] as const) {
      const date = `${month.slice(0, 7)}-27`
      if (date <= demoEnd()) entries.push({ date, amount: r.euro(60, 190), side: 'S', account: '1800', contra: '4320', taxKey: '51', country, vatRate: rate, doc1: `FAN${month.slice(2, 7).replace('-', '')}${country}`, text: `Fanartikel ab Lager Zürich, ${name}` })
    }
  }
  post(db, client.id, entries, { userId })
}
/** Goods that come back after their month was reported: the next return corrects it. */
function sentBack(db: Db, client: Client, userId: number): void {
  const month = db.value<string>("SELECT MAX(period) FROM vatReturns WHERE clientId = ? AND kind = 'oss' AND status = 'filed' AND period NOT LIKE '%Q%'", [client.id])
  if (month) post(db, client.id, [{ date: demoEnd(), amount: 2_440, side: 'H', account: '1800', contra: '4320', taxKey: '51', country: 'IT', vatRate: 22, serviceDate: `${month}-27`, doc1: `FAN${month.slice(2).replace('-', '')}IT`, text: 'Fanartikel zurück, Italien' }], { userId })
}

/** What the returns need beside the books: sales abroad, money for the taxes, a direct debit mandate. */
function history(db: Db, userId: number): void {
  const y = demoYear()
  const end = demoEnd()
  abroad(db, demoClient(db, 'nordlicht'), y, userId)
  fromZurich(db, demoClient(db, 'nordlicht'), y, userId)
  // The café pays its taxes with some help from its owner.
  post(db, demoClient(db, 'linde').id, [`${y - 1}-06-18`, `${y}-02-19`].filter((d) => d <= end).map((date) => ({ date, amount: 900_000, side: 'S' as const, account: '1800', contra: '2180', text: 'Einlage Marta Linde' })), { userId })
  for (const id of filers(db)) saveClientSetting(db, id, 'vat', { ...vatSettings(getClient(db, id)), pay: 'mandate' })
  const nordlicht = demoClient(db, 'nordlicht')
  saveClientSetting(db, nordlicht.id, 'vat', { ...vatSettings(nordlicht), oss: { import: { number: 'IM2760001234', from: `${y}-01-01`, until: null, intermediary: null } } })
}

const filers = (db: Db) => db.all<{ id: number }>("SELECT id FROM clients WHERE vatPeriod IN ('month','quarter') ORDER BY number").map((c) => c.id)

/** The returns due after `after` and until `until`, handed in through the portal, booked and paid. */
function fileReturns(db: Db, userId: number, after: string, until: string, clients = filers(db)): void {
  const y = demoYear()
  const end = demoEnd()
  const now = (due: string) => due > after && due <= until
  let count = db.value<number>('SELECT COUNT(*) FROM filings')!
  for (const id of clients) {
    const client = getClient(db, id)
    const office = `Finanzamt ${taxOffice(client.taxOffice)?.name ?? ''}`.trim()
    const accounts = settlementAccounts(getChart(db, client))
    const bank = client.chart === 'skr03' ? '1200' : '1800'
    const money = (date: string, amount: number, account: string, text: string) => {
      if (amount && date <= end) post(db, id, [{ date, amount: Math.abs(amount), side: amount > 0 ? 'S' : 'H', account, contra: bank, text: text.slice(0, 60) }], { userId })
    }
    const file = (filingId: number, due: string, from: string) => {
      const wanted = addDays(due, -1 - (count++ % 4))
      const date = wanted > from ? wanted : due
      db.update('filings', filingId, { createdAt: `${date}T08:40:00.000Z` })
      fileByHand(db, id, filingId, { date, ticket: `et${date.replaceAll('-', '')}${String(70_213 + count * 311).padStart(9, '0')}` }, userId)
      db.run('UPDATE filingLog SET at = ? WHERE filingId = ?', [`${date}T09:15:00.000Z`, filingId])
      return date
    }
    for (const year of new Set([y - 1, y, yearOf(until)])) {
      const special = specialPrepaymentOf(db, client, year)
      if (special && now(special.due)) {
        // Nothing is known of the year before the first one: a plausible figure.
        const amount = special.amount || 260_000
        file(prepareSpecialPrepayment(db, client, year, amount, {}, userId), special.due, `${year}-01-01`)
        money(special.due, amount, accounts.owed, `${office}, Sondervorauszahlung ${year}`)
      }
      for (const p of vatYear(db, client, year)) {
        if (p.state !== 'ready' || !now(p.due)) continue
        const { payable } = p
        const day = file(prepareReturn(db, client, p.period, {}, userId).filingId, p.due, periodRange(p.period).to)
        money(payable > 0 ? p.due : nextWorkday(addDays(day, 16), 'BW'), payable, client.profitMethod === 'euer' ? accounts.prepaid : accounts.owed, `${office}, USt ${periodLabel(p.period)}`)
      }
      for (const z of zmYear(db, client, year)) if (client.vatId && z.state === 'ready' && z.issues === 0 && now(zmDue(client, z.period))) file(prepareZm(db, client, z.period, {}, userId, () => true), z.due, periodRange(z.period).to)
      if (client.number !== demoNumbers.nordlicht) continue
      for (const scheme of ['eu', 'import'] as const) {
        for (const period of periodsOf(year, ossSchemes[scheme].rhythm)) {
          const due = ossDue(period)
          if (!now(due)) continue
          const { tax, state } = ossPeriod(db, client, scheme, period)
          if (state === 'none') continue
          ossFiled(db, client, scheme, period, { date: addDays(due, -9), reference: `OSS-${period}-${4711 + count++}` }, userId)
          money(nextWorkday(due, 'HH'), tax, scheme === 'eu' ? '3798' : '3817', `Bundeskasse Trier, ${ossTitle(scheme, period)}`)
        }
      }
    }
  }
}

/** Months older than two are locked, as the ledger's own demo does it. */
function lock(db: Db, userId: number): void {
  const before = addMonths(`${demoEnd().slice(0, 7)}-01`, -1)
  for (const batch of db.all<{ id: number; clientId: number }>(`SELECT id, clientId FROM batches WHERE status = 'open' AND origin IN ('manual','vat') AND "end" < ? ORDER BY start, id`, [before])) commitBatch(db, batch.clientId, batch.id, userId)
}

interface Answer {
  code: string
  message: string
  result?: 'valid' | 'invalid'
  matches?: Record<string, string>
  until?: string
}
/** Customers in other member states and what the BZSt said about their numbers. The demo firm asks nobody. */
function confirmations(db: Db, userId: number): void {
  const [brandt, nordlicht] = [demoClient(db, 'brandt'), demoClient(db, 'nordlicht')]
  const abroad = (client: Client, name: string, street: string, zip: string, city: string, country: string, vatId: string) => savePartner(db, client, { kind: 'customer', name, street, zip, city, country, vatId, termDays: 30 })
  abroad(brandt, 'Hôtel des Trois Tilleuls SARL', 'Rue des Tilleuls 4', '67000', 'Strasbourg', 'FR', 'FR12345678901')
  abroad(brandt, 'Meubles Wagener S.à r.l.', 'Route d’Esch 210', '1471', 'Luxembourg', 'LU', 'LU12345678')
  abroad(nordlicht, 'Studio Nordlys ApS', 'Nørrebrogade 45', '2200', 'København', 'DK', 'DK12345678')
  const same = { name: 'A', city: 'A', zip: 'A', street: 'A' }
  let n = 0
  const answer = (client: Client, vatId: string, daysAgo: number, a: Answer) => {
    const { name, city } = db.one<{ name: string; city: string }>('SELECT name, city FROM partners WHERE clientId = ? AND vatId = ?', [client.id, vatId])!
    const at = `${addDays(today(), -daysAgo)}T08:${String(10 + n).padStart(2, '0')}:00.000Z`
    const requestId = `beispiel-${String(++n).padStart(4, '0')}`
    db.insert('vatIdChecks', { clientId: client.id, vatId, service: 'evatr', at, result: a.result ?? 'valid', code: a.code, message: a.message, requestId, name, city, matches: JSON.stringify(a.matches ?? {}), answer: JSON.stringify({ id: requestId, anfrageZeitpunkt: at, status: a.code, ...(a.until ? { gueltigBis: a.until } : {}), hinweis: 'Beispiel aus den Demodaten, keine echte Abfrage' }), userId })
  }
  const good: Answer = { code: 'evatr-0000', message: 'Die angefragte USt-IdNr. ist zum Anfragezeitpunkt gültig.', matches: same }
  answer(brandt, 'ATU12345675', 128, good)
  answer(brandt, 'FR12345678901', 128, good)
  answer(brandt, 'ATU12345675', 36, good)
  answer(brandt, 'FR12345678901', 36, { code: 'evatr-2006', result: 'invalid', message: 'Die angefragte USt-IdNr. ist zum Anfragezeitpunkt nicht gültig. Sie war gültig im Zeitraum, der durch die Werte in den Feldern gueltigAb und gueltigBis beschrieben ist.', until: endOfMonth(addMonths(today(), -3)) })
  answer(brandt, 'LU12345678', 36, { ...good, matches: { ...same, city: 'B', street: 'B' } })
  answer(nordlicht, 'NL123456789B13', 36, good)
  setSetting(db, 'vat.idCheck', 'quarter')
}

/** The tax office cut the input tax of one advance return; the assessment came through Mein ELSTER. */
async function deviation(db: Db, userId: number): Promise<void> {
  const brandt = demoClient(db, 'brandt')
  const filed = [demoYear() - 1, demoYear()].flatMap((year) => vatYear(db, brandt, year)).filter((p) => p.state === 'filed' && p.filingId).at(-3)
  if (!filed) return
  const filing = getFiling(db, brandt.id, filed.filingId!)
  const date = addDays(today(), -11)
  const cut = 38_000
  const inputTax = readable(filing.type, filing.version, filing.xml).find((l) => l.key === 'Kz66')?.cents ?? 0
  const amount = declaredAmount(filing)! + cut
  const name = `Bescheid Umsatzsteuer-Vorauszahlung ${periodLabel(filed.period)}`
  const bytes = await letterPdf(db, {
    from: officeAddress(brandt), to: { name: 'Sommer & Partner Steuerberatung', street: 'Gerbergasse 12', zip: '74523', city: 'Schwäbisch Hall' }, date, subject: name, facts: [['Steuernummer', brandt.taxNumber ?? '']],
    content: [
      { text: `Für ${brandt.name}, ${brandt.street}, ${brandt.zip} ${brandt.city}`, margin: [0, 0, 0, 8] },
      { text: `Die Umsatzsteuer-Vorauszahlung wird festgesetzt auf ${formatEuro(amount)}.`, bold: true, margin: [0, 0, 0, 8] },
      { text: `Vorsteuer aus einer Rechnung über ${formatEuro(cut)} war nicht abziehbar, weil die Rechnung die Angaben nach § 14 Abs. 4 UStG nicht enthält.`, margin: [0, 0, 0, 8] },
      { text: 'Gegen diesen Bescheid können Sie innerhalb eines Monats nach Bekanntgabe Einspruch einlegen.', margin: [0, 0, 0, 8] },
      { text: `Muster aus den Demodaten von OpenKanzlei vom ${formatDate(date)}, kein echter Bescheid.`, style: 'muted' },
    ],
  })
  db.tx(() => {
    const documentId = saveDocument(db, { clientId: brandt.id, name: `${name}.pdf`, mime: 'application/pdf', bytes, kind: 'assessment', status: 'filed', title: name, date, source: 'upload', data: { filing: filing.id }, userId })
    saveAssessment(db, filing, { date, delivery: 'electronic', amount, lines: { Kz66: inputTax - cut }, documentId, note: 'Lieferant um eine berichtigte Rechnung bitten.' }, undefined, userId)
  })
}

/** The past, and what is still on the desk: last year's annual return, a corrected one, an asset under § 15a UStG. */
export async function vatDemo(db: Db): Promise<void> {
  const y = demoYear()
  const chief = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")!
  const drafts = db.tx(() => {
    history(db, chief)
    fileReturns(db, chief, '', demoEnd())
    sentBack(db, demoClient(db, 'nordlicht'), chief)
    confirmations(db, chief)
    setSetting(db, 'vat.offices', { 2884: { iban: demoIban('60000000', 1_111_111_111), bic: 'MARKDEF1600' }, 2246: { iban: demoIban('20000000', 2_222_222_222), bic: 'MARKDEF1200' }, 2118: { iban: demoIban('21000000', 3_333_333_333), bic: 'MARKDEF1210' } })
    for (const key of ['nordlicht', 'petersen'] as const) {
      const client = demoClient(db, key)
      saveClientSetting(db, client.id, 'vat', { ...vatSettings(client), pay: 'transfer' })
    }
    const brandt = demoClient(db, 'brandt')
    // Two invoices came after their months were filed: one return is corrected, the other still has to be.
    const filed = vatYear(db, brandt, y).filter((p) => p.state === 'filed')
    for (const [p, doc1, amount] of [[filed.at(-5), 'R30718', 119_000], [filed.at(-2), 'R31544', 83_300]] as const) {
      if (p) post(db, brandt.id, [{ date: periodRange(p.period).to, amount, side: 'H', account: '70003', contra: '3400', doc1, text: 'Lacke, Rechnung kam verspätet', dueDate: addDays(today(), 9) }], { userId: chief })
    }
    const day = addDays(today(), -9)
    if (filed.length > 4) fileByHand(db, brandt.id, prepareReturn(db, brandt, filed.at(-5)!.period, {}, chief).filingId, { date: day, ticket: `et${day.replaceAll('-', '')}000088123` }, chief)
    lock(db, chief)

    const petersen = demoClient(db, 'petersen')
    const asset = saveAsset(db, petersen.id, { name: 'Ausbau Verkaufsraum und Lager', land: true, start: `${y - 2}-04-01`, inputTax: 3_420_000, deducted: 100, note: 'Seit dem Vorjahr ist ein Teil des Lagers steuerfrei vermietet.' })
    for (const year of [y - 1, y]) setUse(db, petersen.id, asset, year, 82)
    return `${y - 1}-12-31` < today() ? [[brandt.id, prepareAnnual(db, brandt, y - 1, { overrides: {} }, chief)] as const] : []
  })
  for (const [clientId, id] of drafts) await checkFiling(db, clientId, id, chief)
  await deviation(db, chief)
}

/** Runs when every module has booked. In January and February the books end with the old year, but its last returns are due already. */
export function vatDemoLast(db: Db): void {
  const chief = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")!
  // Clients that other modules have added since are up to date, too.
  const added = filers(db).filter((id) => !db.value('SELECT 1 FROM filings WHERE clientId = ? LIMIT 1', [id]))
  db.tx(() => fileReturns(db, chief, '', demoEnd(), added))
  if (demoYear() < yearOf(today())) db.tx(() => fileReturns(db, chief, demoEnd(), addDays(today(), -1)))
}
