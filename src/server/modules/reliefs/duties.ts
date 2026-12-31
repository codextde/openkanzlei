import { z } from 'zod'
import { formatDate, isDate, makeDate, today, year as yearOf } from '../../../core/dates.ts'
import { type DutyFacts, duties, dutiesChecked, type DutyId, dutyIds, dutyInfo, type QuestionKey, questions, questionsOf } from '../../../core/tax/reliefs/duties.ts'
import { formatEuro } from '../../../core/money.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, zDate } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { fiscalYears } from '../clients/index.ts'
import { bwa, bwaRow, lastMonth } from '../reports/service.ts'
import { vatRows } from '../vat/service.ts'
import { keepDeadline } from './deadline.ts'
import { formPdf, section } from './form.ts'

const zYear = z.number().int().min(2023).max(2100)
const zDuty = z.enum(dutyIds)

/** Answers that hold until something changes; figures and events belong to one year. */
const lasting = new Set<string>(['group', 'foreignUnit', 'relatedAbroad', 'platform', 'packaging', 'plastic', 'registered', 'ownersReported'] satisfies QuestionKey[])
/** What was answered for the year, or what still holds from the year before. */
function answersOf(db: Db, clientId: number, year: number): DutyFacts {
  const row = db.one<{ year: number; data: string }>('SELECT year, data FROM dutyAnswers WHERE clientId = ? AND year <= ? ORDER BY year DESC LIMIT 1', [clientId, year])
  const answers = row ? readRow(`Antworten zu den Meldepflichten ${row.year}`, row, (r) => json<DutyFacts>(r.data, {})) : {}
  return row?.year === year ? answers : Object.fromEntries(Object.entries(answers).filter(([key]) => lasting.has(key)))
}

/** Figures the ledger knows: turnover by year, goods to and from the EU. */
function fromBooks(db: Db, owner: Client, year: number): { key: QuestionKey; amount: number; source: string }[] {
  const years = fiscalYears(db, owner.id)
  const turnover = (y: number) => {
    const fy = years.find((f) => yearOf(f.end) === y)
    if (!fy) return null
    return bwaRow(bwa(db, owner.id, fy, { month: lastMonth(db, fy), cumulative: true }), 'umsatz').amount
  }
  const goods = (y: number) => {
    const sums = { in: 0, out: 0 }
    for (const r of vatRows(db, owner, makeDate(y, 1, 1), makeDate(y, 12, 31))) {
      if (r.code?.startsWith('IGE')) sums.in += r.base
      if (r.code?.startsWith('EUL')) sums.out += r.base
    }
    return sums
  }
  const [now, before] = [goods(year), goods(year - 1)]
  const own = turnover(year - 1)
  return [
    ...(own ? [{ key: 'turnoverBefore' as const, amount: own, source: `BWA ${year - 1}` }] : []),
    ...([['arrivals', now.in, year], ['arrivalsBefore', before.in, year - 1], ['dispatches', now.out, year], ['dispatchesBefore', before.out, year - 1]] as const).filter(([, amount]) => amount > 0).map(([key, amount, y]) => ({ key, amount, source: `Umsatzsteuer ${y}` })),
  ]
}

const refOf = (clientId: number, year: number, duty: DutyId, n: number) => `duty:${clientId}:${year}:${duty}:${n}`
const states = { duty: 'Pflicht', light: 'Vereinfacht oder erledigt', none: 'Keine Pflicht', ask: 'Angaben fehlen' } as const

export function loadDuties(db: Db, owner: Client, year: number) {
  const own = answersOf(db, owner.id, year)
  const suggestions = fromBooks(db, owner, year)
  // Nothing booked across the border counts as nothing.
  const answers: DutyFacts = { arrivals: 0, dispatches: 0, ...Object.fromEntries(suggestions.map((s) => [s.key, s.amount])), ...own }
  const fy = fiscalYears(db, owner.id).find((f) => yearOf(f.end) === year)
  const done = new Map(db.all<{ duty: DutyId; doneOn: string }>('SELECT duty, doneOn FROM dutiesDone WHERE clientId = ? AND year = ?', [owner.id, year]).map((d) => [d.duty, d.doneOn]))
  const booked = new Set(db.all<{ ref: string }>("SELECT ref FROM deadlines WHERE ref LIKE ? AND status = 'open'", [`duty:${owner.id}:${year}:%`]).map((d) => d.ref.split(':').slice(0, 5).join(':')))
  const rows = duties({ year, fyEnd: fy?.end ?? makeDate(year, 12, 31), legalForm: owner.legalForm, answers, today: today() }).map((r) => ({
    ...r, ...dutyInfo(r.id), doneOn: done.get(r.id) ?? null,
    dates: r.dates.map((d, n) => ({ ...d, booked: booked.has(refOf(owner.id, year, r.id, n)) })),
    questions: questionsOf(r.id, owner.legalForm).filter((q) => !q.when || q.when(answers)).map(({ when: _, ...q }) => ({ ...q, source: own[q.key] === undefined ? (suggestions.find((s) => s.key === q.key)?.source ?? null) : null })),
  }))
  return { year, rows, answers, checked: dutiesChecked }
}

function fits(key: QuestionKey, value: unknown): boolean {
  const q = questions[key] as { type: string; options?: Record<string, string> }
  if (q.type === 'yesno') return typeof value === 'boolean'
  if (q.type === 'choice') return typeof value === 'string' && value in q.options!
  if (q.type === 'date') return typeof value === 'string' && isDate(value)
  return typeof value === 'number' && value >= 0 && (q.type === 'number' || Number.isSafeInteger(value))
}

/** Dates already in the deadline book follow the answers. */
function follow(db: Db, owner: Client, year: number): void {
  const { rows } = loadDuties(db, owner, year)
  for (const row of rows) {
    for (let n = 0; n < 3; n++) {
      const base = refOf(owner.id, year, row.id, n)
      if (!db.value("SELECT 1 FROM deadlines WHERE status = 'open' AND (ref = $base OR ref LIKE $base || ':%')", { base })) continue
      const date = row.dates[n]
      keepDeadline(db, date ? { clientId: owner.id, kind: 'other', title: date.title, due: date.due, ref: base } : null, base)
    }
  }
}
export function saveAnswers(db: Db, owner: Client, year: number, change: DutyFacts): void {
  const answers = answersOf(db, owner.id, year)
  for (const [key, value] of Object.entries(change) as [QuestionKey, unknown][]) {
    if (!(key in questions)) throw new AppError('Diese Frage gibt es nicht.', key)
    if (value === null || value === undefined) delete answers[key]
    else if (!fits(key, value)) throw new AppError('Die Antwort passt nicht zur Frage.', key)
    else answers[key] = value as string
  }
  db.run('INSERT INTO dutyAnswers (clientId, year, data) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data', [owner.id, year, JSON.stringify(answers)])
  follow(db, owner, year)
}
export function bookDuty(db: Db, owner: Client, year: number, duty: DutyId): number {
  const dates = loadDuties(db, owner, year).rows.find((r) => r.id === duty)!.dates.map((d, n) => ({ ...d, n })).filter((d) => d.due >= today())
  if (!dates.length) throw new AppError('Hier gibt es keinen offenen Termin.')
  for (const d of dates) {
    const base = refOf(owner.id, year, duty, d.n)
    keepDeadline(db, { clientId: owner.id, kind: 'other', title: d.title, due: d.due, ref: base }, base, { again: true })
  }
  return dates.length
}

export const dutiesPdf = (db: Db, owner: Client, year: number): Promise<Uint8Array> => {
  const { rows, answers } = loadDuties(db, owner, year)
  const shown = (value: DutyFacts[QuestionKey], q: { type: string; options?: Record<string, string> }) =>
    value === undefined || value === null ? 'offen' : typeof value === 'boolean' ? (value ? 'Ja' : 'Nein') : q.type === 'money' ? formatEuro(value as number) : q.type === 'date' ? formatDate(value as string) : (q.options?.[String(value)] ?? Number(value).toLocaleString('de-DE'))
  return formPdf(db, owner, {
    title: 'Prüfung der Meldepflichten', prose: true, subtitle: `Kalenderjahr ${year}`, note: `Nach den Angaben des Mandanten und den Büchern. Gesetzesstand ${formatDate(dutiesChecked)}.`,
    sections: rows.map((r) => section(`${r.title}: ${states[r.state]}`, ['Begründung', r.why], ['Schwelle', r.threshold], ['Vorschrift', r.law], ['Fassung', r.version], ['Zuständig', r.authority], ['Form', r.form], ...r.dates.map((d): [string, string] => [d.title, formatDate(d.due)]), ['Erledigt am', r.doneOn && formatDate(r.doneOn)], ...r.questions.map((q): [string, string] => [q.label, shown(answers[q.key], q)]))),
  })
}

export const dutyApi = {
  duties: client('steuern:read', { year: zYear }, (c, i) => loadDuties(c.db, c.client, i.year)),
  saveDutyAnswers: client('steuern:write', { year: zYear, answers: z.record(z.string(), z.union([z.string().max(40), z.number().max(1e15), z.boolean(), z.null()])) }, (c, i) => {
    saveAnswers(c.db, c.client, i.year, i.answers as DutyFacts)
    c.audit('update', 'dutyAnswers', i.year, { keys: Object.keys(i.answers) })
  }),
  bookDuty: client('steuern:write', { year: zYear, duty: zDuty }, (c, i) => {
    const count = bookDuty(c.db, c.client, i.year, i.duty)
    c.audit('deadline', 'duty', i.year, { duty: i.duty })
    return { count }
  }),
  dutyDone: client('steuern:write', { year: zYear, duty: zDuty, date: zDate.nullable() }, (c, i) => {
    c.db.run('DELETE FROM dutiesDone WHERE clientId = ? AND year = ? AND duty = ?', [c.clientId, i.year, i.duty])
    if (i.date) {
      if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
      c.db.insert('dutiesDone', { clientId: c.clientId, year: i.year, duty: i.duty, doneOn: i.date, doneBy: c.user.id })
      for (let n = 0; n < 3; n++) keepDeadline(c.db, null, refOf(c.clientId, i.year, i.duty, n), { userId: c.user.id })
    }
    c.audit(i.date ? 'done' : 'reopen', 'duty', i.year, { duty: i.duty })
  }),
}
