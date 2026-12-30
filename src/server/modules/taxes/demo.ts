import type { Content } from 'pdfmake/interfaces'
import { addDays, addMonths, formatDate, makeDate, today, year } from '../../../core/dates.ts'
import { type Cents, formatEuro } from '../../../core/money.ts'
import { prepayments } from '../../../core/tax/deadlines.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, demoYear } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { letterPdf, moneyCell, renderPdf } from '../../pdf.ts'
import { fileByHand } from '../elster/sending.ts'
import { saveDocument } from '../files/service.ts'
import { askClient } from '../portal/service.ts'
import { officeAddress } from '../practice/letters.ts'
import { placeOf } from '../practice/plan.ts'
import { finishDeadline } from '../practice/service.ts'
import { addPayment, dues, setPrepayments } from './account.ts'
import { saveAssessment } from './assessments.ts'
import { type Line, linesFor } from './compare.ts'
import { demoCollect } from './demoCollect.ts'
import { kernYear } from './demoKern.ts'
import { demoCertificates, demoNotices } from './demoNotices.ts'
import { demoGroupPaid } from './demoPaid.ts'
import { demoPartnerships } from './demoPartnerships.ts'
import { demoTaxGroup } from './demoTaxGroup.ts'
import { fileDistribution } from './distributions.ts'
import { record } from './filing.ts'
import { figuresOf, type Outcome } from './figures.ts'
import { type RequestKey, requests } from './forms/requests.ts'
import type { Data } from './forms/types.ts'
import { papersOf } from './papers.ts'
import { ensureReturn, refreshTotals } from './returns.ts'
import type { AssessmentKind, ReturnStatus } from './states.ts'
import { dataOf, getReturn, logReturn, type ReturnRow } from './store.ts'

const euro = (n: number): Cents => Math.round(n * 100)

export async function taxDemo(db: Db): Promise<void> {
  const y = demoYear()
  const now = today()
  const by = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
  const colleague = db.value<number>("SELECT id FROM users WHERE email = 'mehmet@openkanzlei.example'") ?? by
  const [brandt, linde, nordlicht, weber, kern, petersen] = (['brandt', 'linde', 'nordlicht', 'weber', 'kern', 'petersen'] as const).map((k) => demoClient(db, k)) as [Client, Client, Client, Client, Client, Client]

  const start = (owner: Client, year: number, kind: ReturnRow['kind'], status: ReturnStatus, userId: number | null, edit?: (data: Data) => void, o: { title?: string; due?: string; form?: RequestKey } = {}): number => {
    const id = ensureReturn(db, owner, year, kind, { ...o, userId: by })
    const data = dataOf(getReturn(db, owner.id, id))
    edit?.(data)
    db.update('taxReturns', id, { data: JSON.stringify(data), status, userId, updatedBy: userId })
    refreshTotals(db, owner, id)
    return id
  }
  const file = (owner: Client, id: number, date: string) => fileByHand(db, owner.id, record(db, owner, getReturn(db, owner.id, id), by), { date, ticket: `et${date.replaceAll('-', '')}${String(id).padStart(8, '0')}` }, by)

  // Kern: last year assessed with a small difference, this year waiting for documents.
  const before = kernYear(y - 1)
  const kernLast = db.tx(() => {
    const id = start(kern, y - 1, 'est', 'review', colleague, (data) => Object.assign(data, before))
    const outcome = figuresOf(db, kern, getReturn(db, kern.id, id)).outcome!
    file(kern, id, addDays(now, -74))
    return { id, outcome }
  })
  // The office counted fewer days at home and took the material out of the painter's bill.
  const office = structuredClone(before)
  office['costs:A']![0]!.values.homeOffice = 40
  office.household![0]!.values.labour = euro(920)
  const theirs = figuresOf(db, kern, { ...getReturn(db, kern.id, kernLast.id), data: JSON.stringify(office), status: 'working', filedData: null }).outcome!
  const day = addDays(now, -28)
  const lines = compared('est', kernLast.outcome, theirs)
  const amount = (label: string) => theirs.headline.find((h) => h.label === label)?.amount ?? 0
  const notice = await assessmentLetter(db, kern, y - 1, day, lines, theirs)
  db.tx(() => {
    const documentId = saveDocument(db, { clientId: kern.id, name: `Einkommensteuerbescheid ${y - 1}.pdf`, mime: 'application/pdf', bytes: notice, kind: 'assessment', status: 'filed', title: `Einkommensteuerbescheid ${y - 1}`, date: day, source: 'post', userId: by })
    saveAssessment(db, kern, {
      kind: 'est', year: y - 1, date: day, delivery: 'post', received: null, missingInstruction: false, lines, main: amount('Einkommensteuer'), soli: amount('Solidaritätszuschlag'), church: amount('Kirchensteuer'), credited: amount('Schon gezahlt'), interest: 0,
      provisional: 'Vorläufig nach § 165 Abs. 1 Satz 2 Nr. 3 AO wegen der Höhe der Freibeträge für Kinder.', reserved: false, basis: null, amends: null, documentId, note: null,
    }, undefined, by)
  })

  const receipt = await renderPdf({ content: [{ text: 'Malerbetrieb Hofmann', style: 'title' }, { text: `Rechnung ${y - 1}-118 an Familie Kern, Lindenweg 5, Michelfeld`, margin: [0, 8, 0, 12] }, { table: { widths: ['*', 80], body: [['Arbeitslohn und Anfahrt', moneyCell(euro(1240))], ['Farbe und Material', moneyCell(euro(620))], [{ text: 'Summe mit 19 % Umsatzsteuer', bold: true }, moneyCell(euro(1860), { bold: true })]] } }] })
  db.tx(() => {
    const id = saveDocument(db, { clientId: kern.id, name: 'Rechnung Malerbetrieb Hofmann.pdf', mime: 'application/pdf', bytes: receipt, kind: 'tax', status: 'filed', title: 'Rechnung Malerbetrieb Hofmann', date: makeDate(y - 1, 5, 12), source: 'upload', data: { taxReturn: kernLast.id }, userId: colleague })
    db.insert('taxFieldDocuments', { returnId: kernLast.id, path: 'household/maler/labour', documentId: id })

    const current = start(kern, y, 'est', 'requested', colleague, (data) => Object.assign(data, kernYear(y)))
    const row = getReturn(db, kern.id, current)
    for (const [i, p] of papersOf(db, kern, row, figuresOf(db, kern, row).reader).entries()) {
      const state = i % 3 === 1 ? 'received' : 'asked'
      db.insert('taxItems', { returnId: current, key: p.key, title: p.title, state, askedAt: `${addDays(now, -9)}T09:00:00.000Z`, doneAt: state === 'received' ? `${addDays(now, -3)}T09:00:00.000Z` : null })
      if (state === 'asked') askClient(db, { clientId: kern.id, kind: 'document', title: p.title, due: addDays(now, 40), area: 'steuern', ref: `tax:${current}:${p.key}`, userId: colleague })
    }
    logReturn(db, current, 'requested', colleague, `Bis ${formatDate(addDays(now, 40))}`)
    // Last year everything had arrived.
    const filed = getReturn(db, kern.id, kernLast.id)
    for (const p of papersOf(db, kern, filed, figuresOf(db, kern, filed).reader)) db.insert('taxItems', { returnId: filed.id, key: p.key, title: p.title, state: 'received', doneAt: `${addDays(now, -90)}T09:00:00.000Z` })
    db.insert('taxScenarios', { clientId: kern.id, year: y, name: 'Lena arbeitet ab Januar voll', changes: JSON.stringify([{ path: 'job:B/buch/gross', value: euro(41_000) }, { path: 'job:B/buch/wageTax', value: euro(5_890) }]), createdAt: new Date().toISOString(), createdBy: colleague })
    start(kern, y, 'other', 'working', colleague, (data) => Object.assign(data, { info: [{ id: '1', values: { office: 'Finanzamt Schwäbisch Hall, Bewertungsstelle', number: '84/701/00412', object: 'Anbau eines Wintergartens am Lindenweg 5', notes: 'Fläche vom Architekten bestätigen lassen.' } }] }), { title: 'Grundsteuer, Anzeige der Änderung', due: makeDate(y + 1, 3, 31) })
  })

  // Applications for next year: a tax-free amount on the wages, and construction work without tax withheld.
  db.tx(() => {
    const next = year(now) + 1
    const apply = (owner: Client, form: RequestKey, data: Data) => start(owner, next, 'other', 'working', colleague, (all) => Object.assign(all, data), { title: requests[form].title, form })
    apply(kern, 'wageRelief', { 'person:A': [{ id: '1', values: { twoYears: true } }] })
    apply(brandt, 'exemption48b', { scope: [{ id: '1', values: { from: makeDate(next, 1, 1), until: makeDate(next + 2, 12, 31), old: makeDate(next - 1, 12, 31) } }] })
  })

  await demoCollect(db, kern, db.value<number>("SELECT id FROM taxReturns WHERE clientId = ? AND year = ? AND kind = 'est'", [kern.id, y])!, colleague)

  db.tx(() => {
    // Companies: closed year filed. Their prepayments are on the account since the seed (demoPaid.ts).
    db.run("INSERT OR IGNORE INTO taxLosses (clientId, kind, year, amount, assessed) VALUES (?, 'kst', ?, ?, 1), (?, 'gewst', ?, ?, 1)", [nordlicht.id, y - 2, euro(12_400), nordlicht.id, y - 2, euro(12_400)])
    const quarters = (owner: Client, year: number, main: number, soli: number, church = 0) =>
      setPrepayments(db, owner, 'est', year, prepayments('est', year, placeOf(db, owner.id)).map((d, i) => ({ quarter: i + 1, due: d.due, main: euro(main), soli: euro(soli), church: euro(church) })))
    quarters(linde, y, 1_400, 0, 112)
    quarters(weber, y - 1, 9_800, 380)
    quarters(weber, y, 10_500, 420)
    for (const owner of [linde, weber]) {
      for (const d of dues(db, owner.id).filter((x) => x.tax === 'est')) {
        // The last date of the café is still open, so the account shows a late payment.
        if (d.due <= now && !(owner === linde && d.quarter === 4)) addPayment(db, owner, d.id, { date: d.due, amount: d.amount, note: 'Lastschrift' }, by)
      }
    }
    for (const [owner, ago] of [[brandt, 61], [nordlicht, 47]] as const) for (const kind of ['kst', 'gewst'] as const) file(owner, start(owner, y - 1, kind, 'review', by), addDays(now, -ago))
    const nordlichtKst = db.value<number>("SELECT id FROM taxReturns WHERE clientId = ? AND year = ? AND kind = 'kst'", [nordlicht.id, y - 1])!
    const kst = figuresOf(db, nordlicht, getReturn(db, nordlicht.id, nordlichtKst)).outcome!
    const value = (label: string) => kst.headline.find((h) => h.label === label)?.amount ?? 0
    const checked = saveAssessment(db, nordlicht, {
      kind: 'kst', year: y - 1, date: addDays(now, -19), delivery: 'electronic', received: null, missingInstruction: false, lines: compared('kst', kst, kst), main: value('Körperschaftsteuer'), soli: value('Solidaritätszuschlag'), church: 0, credited: value('Schon gezahlt'), interest: 0,
      provisional: null, reserved: true, basis: null, amends: null, documentId: null, note: null,
    }, undefined, by)
    db.update('taxAssessments', checked, { status: 'accepted', note: 'Entspricht der Erklärung.' })
    finishDeadline(db, `assessment:${nordlicht.id}:${checked}`, by)

    const paidOut = db.one<{ id: number; paidOn: string }>('SELECT id, paidOn FROM taxDistributions WHERE clientId = ?', [brandt.id])!
    if (paidOut.paidOn <= demoEnd()) fileDistribution(db, brandt, paidOut.id, paidOut.paidOn, `et${paidOut.paidOn.replaceAll('-', '')}00000771`, by)

    // The others are on their way.
    start(petersen, y - 1, 'fest', 'working', by)
    demoPartnerships(db, kern, start, by)
    demoTaxGroup(db, start, by)
    demoGroupPaid(db, by)
    // Its notice of exemption lies with the return; the sports club has its own on the pages of the club.
    const foundation = db.one<Client>("SELECT * FROM clients WHERE legalForm = 'stiftung' ORDER BY number LIMIT 1")
    if (foundation) start(foundation, y - 1, 'kst', 'working', by, (data) => Object.assign(data, { legal: [{ id: '1', values: { status: 'charity', notice: 'freistellung', noticeDate: makeDate(y - 2, 10, 7), noticePeriod: `${y - 5} bis ${y - 3}` } }] }))
    start(petersen, y - 1, 'gewst', 'working', by)
    start(linde, y - 1, 'est', 'review', by, (data) => {
      Object.assign(data['person:A']![0]!.values, { firstName: 'Marta', lastName: 'Linde', birthDate: addMonths(addDays(now, 201), -44 * 12), taxId: '86095742719', religion: 'ev', occupation: 'Gastwirtin' })
      data['insurance:A'] = [{ id: '1', values: { health: euro(5_860), sickPay: true, care: euro(1_190), basic: euro(1_800), liability: euro(420) } }]
      data.donation = [{ id: 'tafel', values: { recipient: 'Tafel Schwäbisch Hall', amount: euro(150) } }]
    })
    start(linde, y - 1, 'gewst', 'review', by)
    start(weber, y - 1, 'est', 'complete', colleague, (data) => {
      Object.assign(data['person:A']![0]!.values, { firstName: 'Anke', lastName: 'Weber', birthDate: addMonths(addDays(now, 88), -52 * 12), taxId: '47036892816', religion: 'none', occupation: 'Zahnärztin' })
      data['insurance:A'] = [{ id: '1', values: { fund: euro(16_800), health: euro(8_940), care: euro(1_320), extra: euro(1_760), liability: euro(690) } }]
      data['bank:A'] = [{ id: 'apo', values: { bank: 'Apobank', income: euro(3_180), allowance: euro(1_000), tax: euro(545), soli: euro(29.97) } }]
    })
  })
  await demoNotices(db, nordlicht, brandt, by)
  await demoCertificates(db, kern, by)
}

/** Our calculation beside another one of the same return. */
function compared(kind: AssessmentKind, ours: Outcome, theirs: Outcome): Line[] {
  const found = new Map(linesFor(kind, theirs.steps).map((l) => [l.key, l.theirs]))
  return linesFor(kind, ours.steps).map((l) => ({ ...l, theirs: found.get(l.key) ?? 0 }))
}

function assessmentLetter(db: Db, owner: Client, year: number, date: string, lines: Line[], o: Outcome): Promise<Uint8Array> {
  const amount = (label: string) => o.headline.find((h) => h.label === label)?.amount ?? 0
  const fixed = [amount('Einkommensteuer'), amount('Solidaritätszuschlag'), amount('Kirchensteuer')]
  const rest = fixed.reduce((a, b) => a + b, 0) - amount('Schon gezahlt')
  const content: Content = [
    { text: `Für ${owner.name}, ${owner.street}, ${owner.zip} ${owner.city}` },
    { text: `Bescheid für ${year} über Einkommensteuer, Solidaritätszuschlag und Kirchensteuer`, bold: true, margin: [0, 8, 0, 6] },
    { table: { widths: ['*', 74, 74, 74], body: [['', { text: 'ESt', alignment: 'right' }, { text: 'SolZ', alignment: 'right' }, { text: 'KiSt', alignment: 'right' }], ['Festgesetzt werden', ...fixed.map((n) => moneyCell(n))]] }, layout: 'noBorders' },
    { text: `${rest < 0 ? 'Erstattungsbetrag' : 'Nachzahlung'} ${formatEuro(Math.abs(rest))}`, margin: [0, 4, 0, 10] },
    { text: 'Der Bescheid ist nach § 165 Abs. 1 Satz 2 AO teilweise vorläufig hinsichtlich der Höhe der Freibeträge für Kinder.' },
    { text: 'Besteuerungsgrundlagen', bold: true, margin: [0, 10, 0, 4] },
    { table: { widths: ['*', 90], body: lines.map((l) => [l.label, moneyCell(l.theirs)]) }, layout: 'noBorders', fontSize: 8 },
    { text: 'Erläuterungen', bold: true, margin: [0, 10, 0, 4] },
    { text: 'Beim Homeoffice wurden 40 Tage anerkannt. Aus der Rechnung des Malerbetriebs waren die Materialkosten herauszunehmen.' },
    { text: 'Gegen diesen Bescheid können Sie innerhalb eines Monats nach Bekanntgabe Einspruch einlegen.', margin: [0, 8, 0, 8] },
    { text: `Muster aus den Demodaten von OpenKanzlei vom ${formatDate(date)}, kein echter Bescheid.`, style: 'muted' },
  ]
  return letterPdf(db, { from: officeAddress(owner), to: { name: 'Sommer & Partner Steuerberatung', street: 'Gerbergasse 12', zip: '74523', city: 'Schwäbisch Hall' }, date, subject: `Einkommensteuerbescheid ${year}`, facts: [['Steuernummer', owner.taxNumber ?? '']], content })
}
