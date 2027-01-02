import { addDays, addMonths, endOfMonth, type IsoDate, localDay, today } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { inAccidentInsurance } from '../../../core/payroll/accident.ts'
import { dueBy } from '../../../core/payroll/due.ts'
import { byHeads, inProcedure, type Measure, type ProofData, type ProofFigures, type ProofReason, proofReasons } from '../../../core/payroll/payProof.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { placeOf } from '../practice/place.ts'
import { type AccidentPerson, type AccidentProof, accidentProofs } from './accidentProof.ts'
import { lastLocked } from './run.ts'
import { changes, employees, lastDay } from './service.ts'
import { accidentAccounts, type FirmEvent, payrollSettings, svFileSettings } from './settings.ts'

/** Lohnnachweise with their state: what is due, what went out, and what has to be corrected. Years before were reported without this list. */
const FIRST_YEAR = 2026

export interface StoredProof {
  id: number
  clientId: number
  kind: 'query' | 'proof'
  year: number
  /** Name in the files. The first of a year has the plain one: files written before this list existed carry it. */
  key: string
  office: string
  firm: string
  due: IsoDate
  data: string
  answer: string | null
  /** replaced: handed in, but withdrawn since. */
  state: 'open' | 'submitted' | 'replaced'
  cancels: number | null
  /** What it would say today, when that is something else; empty: nothing to report any more. */
  change: string | null
  submittedAt: string | null
  ticket: string | null
  createdAt: string
}
/** A proof with every name behind its sums: the Beitragsabrechnung for the accident insurance. */
export interface ProofContent extends ProofFigures {
  carrier: string
  cap: Cents | null
  /** By their personnel number: ids change when the client moves. */
  persons: Omit<AccidentPerson, 'id' | 'months'>[]
  others: Omit<AccidentProof['others'][number], 'id'>[]
  gaps: string[]
}
export const proofRows = (db: Db, clientId: number): StoredProof[] => db.all<StoredProof>('SELECT * FROM payAccidentProofs WHERE clientId = ? ORDER BY year DESC, id DESC', [clientId])
export const answerOfRow = (r: StoredProof): ProofData | null => (r.answer ? (JSON.parse(r.answer) as ProofData) : null)
export const contentOf = (r: StoredProof): ProofContent => JSON.parse(r.data) as ProofContent
const same = (a: Pick<StoredProof, 'office' | 'firm'>, b: Pick<StoredProof, 'office' | 'firm'>) => a.office === b.office && a.firm === b.firm
/** Last answer of a carrier up to a year. */
export const lastAnswer = (rows: StoredProof[], of: Pick<StoredProof, 'office' | 'firm'>, year = 9999): ProofData | null =>
  rows.filter((r) => r.kind === 'query' && r.answer && r.year <= year && same(r, of)).map((r) => answerOfRow(r)!)[0] ?? null

const endings: Record<FirmEvent, ProofReason> = { closed: 'UV05', transfer: 'UV05', program: 'UV06', insolvency: 'UV08' }
interface Why {
  reason: ProofReason
  due: IsoDate
}
/** Why and by when the proof of a year goes out; null: the year is not over yet. Of several endings the one with the lowest number counts. */
function reasonOf(client: Client, year: number, account: number, locked: string, lastEnd: IsoDate | null, submitted: boolean): Why | null {
  const accounts = accidentAccounts(client)
  const { events } = payrollSettings(client)
  const insolvency = events.filter((e) => e.kind === 'insolvency').map((e) => e.day).sort()[0]
  const { until } = accounts[account]!
  const found: { reason: ProofReason; day: IsoDate }[] = events.filter((e) => e.kind !== 'insolvency').map((e) => ({ reason: endings[e.kind], day: e.kind === 'transfer' ? addDays(e.day, -1) : e.day }))
  if (insolvency && account === 0) found.push({ reason: 'UV08', day: addDays(insolvency, -1) })
  else if (until) found.push({ reason: accounts.some((a) => (a.until ?? '9999-12-31') > until) ? 'UV03' : 'UV05', day: until })
  if (lastEnd) found.push({ reason: 'UV07', day: lastEnd })
  const [first] = found.filter((f) => f.day.startsWith(String(year)) && f.day.slice(0, 7) <= locked).sort((a, b) => a.reason.localeCompare(b.reason))
  // Six weeks after the end; after an insolvency without delay.
  if (first) return { reason: first.reason, due: first.reason === 'UV08' ? endOfMonth(first.day) : addDays(first.day, 42) }
  if (locked < `${year}-12`) return null
  // What was still open for a year before goes out with the insolvency as its reason.
  const waiting = insolvency && account === 0 && !submitted && insolvency > `${year}-12-31` && insolvency.slice(0, 7) <= addMonths(`${locked}-01`, 1).slice(0, 7)
  return waiting && insolvency < `${year + 1}-02-16` ? { reason: 'UV08', due: insolvency } : { reason: 'UV01', due: `${year + 1}-02-16` }
}
/** Some write the zeros in front, some do not. */
const bare = (nr: string) => nr.replace(/^0+(?=.)/, '')
/** Figures of an account in a year as they would go out today. The classes of the answer win over those typed by hand; all of them are named, also without people. */
function contentFrom(p: AccidentProof, reason: ProofReason, year: number, answer: ProofData | null): ProofContent {
  const { office, firm, pin, name } = p.account
  const known = new Map((answer?.classes ?? []).map((c) => [bare(c.nr), c]))
  const found = answer ? p.rows.filter((r) => r.people) : p.rows
  const empty = [...known.values()].map((c) => c.nr).filter((nr) => !found.some((r) => bare(r.nr) === bare(nr))).map((nr) => ({ nr, people: 0, hours: 0, pay: 0 }))
  const rows = [...found, ...empty].map(({ nr, people, hours, pay }) => { const c = known.get(bare(nr)); return { nr: c?.nr ?? nr, people, hours, pay, ...(c ? { office: c.office } : {}) } }).sort((a, b) => a.nr.localeCompare(b.nr))
  const persons = p.people.flatMap((x) => x.parts.map(({ nr }) => ({ nr, who: x.name })))
  return {
    reason, from: p.from, to: p.to, people: p.people.length, rows, byHeads: byHeads(office, answer?.measure ?? null), carrier: name, cap: p.cap, persons: p.people.map(({ id: _, months: __, ...x }) => x), others: p.others.map(({ id: _, ...x }) => x),
    gaps: [
      ...accountGaps({ office, firm, pin }), ...persons.filter((x) => !x.nr).map((x) => `Gefahrtarifstelle von ${x.who}`),
      ...persons.filter((x) => answer && x.nr && !known.has(bare(x.nr))).map((x) => `gültige Gefahrtarifstelle von ${x.who}: ${x.nr} nennt die Unfallversicherung für ${year} nicht`),
      ...(p.needsCap ? [`Höchstjahresarbeitsverdienst ${year}`] : []), ...(answer ? [] : [`${answerGap} ${year}`]),
    ],
  }
}
const answerGap = 'Antwort der Unfallversicherung auf die Stammdatenabfrage'
const accountGaps = (a: { office: string; firm: string; pin: string }): string[] => [...(a.office ? [] : ['Betriebsnummer der Unfallversicherung']), ...(a.firm ? [] : ['Unternehmensnummer']), ...(a.pin ? [] : ['PIN für den Lohnnachweis (Lohneinstellungen)'])]
/** What the carrier charges by: only a change of this or of the reason needs a correction (Verfahrensbeschreibung, 3.3.3). */
function basis(c: ProofContent, measure: Measure | null): string {
  const key = !c.byHeads ? 'pay' : measure === 3 ? 'people' : 'hours'
  return JSON.stringify([c.reason, c.rows.map((r) => [r.nr, r[key]]).sort()])
}

/** What the files have carried away since counts as handed in. */
function syncSent(db: Db, clientId: number): void {
  const open = proofRows(db, clientId).filter((r) => r.state === 'open')
  if (!open.length) return
  const sent = db.all<{ key: string; year: string; trackingId: string | null; createdAt: string }>(
    `SELECT json_extract(r.about, '$.key') AS key, json_extract(r.about, '$.month') AS year, s.trackingId, s.createdAt FROM svSent r JOIN svSendings s ON s.id = r.sendingId
     WHERE r.clientId = ? AND r.freedAt IS NULL AND s.test = 0 AND s.state = 'accepted' AND json_extract(r.about, '$.what') = 'accident'`, [clientId])
  for (const row of open) {
    const hit = sent.find((s) => s.key === row.key && s.year === String(row.year))
    if (hit) db.update('payAccidentProofs', row.id, { state: 'submitted', submittedAt: localDay(hit.createdAt), ticket: hit.trackingId })
  }
}
function add(db: Db, clientId: number, row: Pick<StoredProof, 'kind' | 'year' | 'office' | 'firm' | 'due' | 'data'> & Partial<StoredProof>): void {
  const last = db.value<string>('SELECT MAX(createdAt) FROM payAccidentProofs WHERE clientId = ? AND kind = ? AND year = ?', [clientId, row.kind, row.year])
  // Two rows of the same millisecond must not have one name.
  const createdAt = new Date(Math.max(Date.now(), last ? new Date(last).getTime() + 1 : 0)).toISOString()
  db.insert('payAccidentProofs', { ...row, clientId, key: last ? `${row.kind} ${createdAt}` : row.kind, createdAt })
}

/** Brings the list up to date. A proof that is out keeps its figures; when they are others today, that is noted and waits for the user. */
export function refreshProofs(db: Db, client: Client): void {
  const locked = lastLocked(db, client.id)
  if (!locked) return
  syncSent(db, client.id)
  const place = placeOf(db, client.id)
  const jobs = employees(db, client.id, { who: 'active', date: '9999-12-31' }).flatMap(({ id, start }) => { const left = lastDay(changes(db, id), inAccidentInsurance); return left ? [{ start, left }] : [] })
  const accounts = accidentAccounts(client)
  const all = proofRows(db, client.id)
  for (let year = FIRST_YEAR; year <= Number(locked.slice(0, 4)); year++) {
    const ends = jobs.filter((e) => e.start <= `${year}-12-31`).map((e) => e.left).sort().at(-1)
    const rows = all.filter((r) => r.year === year && r.cancels === null && r.state !== 'replaced')
    const proofOf = (a: { office: string; firm: string }) => rows.find((r) => r.kind === 'proof' && same(r, a))
    const reasons = accounts.map((a, n) => reasonOf(client, year, n, locked, ends && ends <= `${year}-12-31` ? ends : null, proofOf(a)?.state === 'submitted'))
    const asks = today() >= `${year}-12-01`
    if (!rows.length && !asks && reasons.every((r) => r === null)) continue
    const left = new Set(rows)
    for (const p of accidentProofs(db, client, year)) {
      const n = accounts.findIndex((a) => same(a, p.account) && a.from === p.account.from)
      const { office, firm } = p.account
      const measure = lastAnswer(all, p.account)?.measure ?? null
      const why = reasons[n]!
      if (!p.people.length || !inProcedure(office, measure)) continue
      const query = rows.find((r) => r.kind === 'query' && same(r, p.account))
      if (query) left.delete(query)
      else if (why || asks) add(db, client.id, { kind: 'query', year, office, firm, due: why && why.reason !== 'UV01' ? why.due : `${year}-12-31`, data: '{}' })
      if (!why) continue
      const content = contentFrom(p, why.reason, year, query ? answerOfRow(query) : null)
      const data = JSON.stringify(content)
      const { due } = dueBy(why.due, place)
      const proof = proofOf(p.account)
      if (!proof) {
        add(db, client.id, { kind: 'proof', year, office, firm, due, data })
        continue
      }
      left.delete(proof)
      const change = proof.state === 'open' || basis(contentOf(proof), measure) === basis(content, measure) ? null : data
      if (proof.state === 'open' && proof.data !== data) db.update('payAccidentProofs', proof.id, { data, due: proof.due < due ? proof.due : due })
      if (proof.change !== change) db.update('payAccidentProofs', proof.id, { change })
    }
    // Somebody was hired again, or the number of the firm was another one.
    for (const r of left) {
      if (r.state === 'open') db.remove('payAccidentProofs', r.id)
      else if (r.change !== '') db.update('payAccidentProofs', r.id, { change: '' })
    }
  }
}
/** Takes back what is out and puts the figures of today in its place, if there are any. */
export function correctProof(db: Db, client: Client, id: number): void {
  const row = rowOf(db, client, id)
  if (row.change === null) throw new AppError('Hier gibt es nichts zu berichtigen.')
  const { kind, year, office, firm, data, answer, change } = row
  db.update('payAccidentProofs', id, { state: 'replaced', change: null })
  add(db, client.id, { kind, year, office, firm, due: today(), data, answer, cancels: id })
  if (change) add(db, client.id, { kind, year, office, firm, due: today(), data: change })
}

export interface ProofView {
  id: number
  kind: StoredProof['kind']
  year: number
  title: string
  carrier: string
  due: IsoDate
  state: StoredProof['state']
  submittedAt: string | null
  ticket: string | null
  gaps: string[]
  /** There is a Beitragsabrechnung for it. */
  list: boolean
  /** Sum that is out and the one of today; `now` null: nothing to report any more. */
  change: { before: Cents; now: Cents | null } | null
}
const payOf = (data: string): Cents => (JSON.parse(data) as Partial<ProofContent>).rows?.reduce((n, r) => n + r.pay, 0) ?? 0
export const proofTitle = (r: StoredProof): string => `${r.cancels ? 'Stornierung, ' : ''}${r.kind === 'query' ? `Stammdatenabfrage ${r.year}` : `Lohnnachweis ${r.year}, ${proofReasons[contentOf(r).reason]}`}`
export const accountOfRow = (client: Client, r: StoredProof) => accidentAccounts(client).find((a) => same(a, r)) ?? null
export const gapsOfRow = (client: Client, r: StoredProof): string[] => (r.state !== 'open' || r.cancels ? [] : r.kind === 'proof' ? contentOf(r).gaps : accountGaps({ ...r, pin: accountOfRow(client, r)?.pin ?? '' }))
export const listProofs = (db: Db, client: Client, year: number): ProofView[] =>
  proofRows(db, client.id).filter((r) => r.year === year).map((r) => ({
    id: r.id, kind: r.kind, year: r.year, title: proofTitle(r), carrier: accountOfRow(client, r)?.name || r.office, due: r.due, state: r.state, submittedAt: r.submittedAt, ticket: r.ticket, gaps: gapsOfRow(client, r), list: r.kind === 'proof' && r.cancels === null, change: r.change === null ? null : { before: payOf(r.data), now: r.change ? payOf(r.change) : null },
  }))
export function rowOf(db: Db, client: Client, id: number): StoredProof {
  const row = proofRows(db, client.id).find((r) => r.id === id)
  if (!row) throw new AppError('Diesen Lohnnachweis gibt es nicht.', undefined, 404)
  return row
}

/** Ticked off by hand after it was entered in the SV-Meldeportal: the portal has asked for the classes itself. */
export function submitProof(db: Db, client: Client, id: number, o: { ticket: string | null; date: string; userId: number }): void {
  const row = rowOf(db, client, id)
  if (row.state !== 'open') throw new AppError('Das ist schon als abgegeben vermerkt.')
  const missing = gapsOfRow(client, row).filter((g) => !g.startsWith(answerGap))
  if (missing.length) throw new AppError(`Es fehlt noch: ${missing.join(', ')}.`)
  db.update('payAccidentProofs', id, { state: 'submitted', submittedAt: o.date, submittedBy: o.userId, ticket: o.ticket })
}

const queryOf = (db: Db, client: Client, d: ProofData) => proofRows(db, client.id).find((r) => r.kind === 'query' && r.year === d.year && same(r, d) && r.cancels === null && r.state !== 'replaced')
/** In one order, without what an answer has around it. */
const dataOf = ({ process, year, office, firm, from, until, ended, number, measure, classes }: ProofData): ProofData => ({ process, year, office, firm, from, until, ended, number, measure, classes })
/** Whether an answer is in the program already; null: it speaks of a number that is not here. */
export const takenProofData = (db: Db, client: Client, d: ProofData): boolean | null =>
  accidentAccounts(client).some((a) => same(a, d)) ? queryOf(db, client, d)?.answer === JSON.stringify(dataOf(d)) : null
/** Takes over the answer of the carrier: classes of the year, the running number, how it charges, and the end of the account. */
export function storeProofData(db: Db, client: Client, d: ProofData): void {
  if (!accidentAccounts(client).some((a) => same(a, d))) throw new AppError(`Die Unternehmensnummer ${d.firm} gehört nicht zu diesem Mandanten.`)
  const row = queryOf(db, client, d)
  const answer = JSON.stringify(dataOf(d))
  const done = { state: 'submitted', submittedAt: today() } as const
  if (row) db.update('payAccidentProofs', row.id, { answer, ...(row.state === 'open' ? done : {}) })
  else add(db, client.id, { kind: 'query', year: d.year, office: d.office, firm: d.firm, due: `${d.year}-12-31`, data: '{}', answer, ...done })
  const settings = payrollSettings(client)
  const { bg } = settings
  const merged = (list: typeof bg.classes) => [
    ...list.map((c) => ({ ...c, name: c.name || (d.classes.find((x) => bare(x.nr) === bare(c.nr))?.name ?? '') })),
    ...d.classes.filter((c) => !list.some((x) => bare(x.nr) === bare(c.nr))).map((c) => ({ nr: c.nr, name: c.name.slice(0, 80), rate: 0 })),
  ]
  const over = d.ended && d.until ? { until: d.until } : {}
  const { accident } = svFileSettings(client)
  const next = same({ office: accident.office.trim(), firm: accident.firm }, d) ? { ...bg, ...over, classes: merged(bg.classes) } : { ...bg, others: (bg.others ?? []).map((a) => (same(a, d) ? { ...a, ...over, classes: merged(a.classes) } : a)) }
  saveClientSetting(db, client.id, 'payroll', { ...settings, bg: next })
}
