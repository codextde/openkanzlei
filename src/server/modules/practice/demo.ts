import { addDays, addMonths, diffDays, endOfMonth, formatDate, makeDate, month as monthOf, pad, today, year } from '../../../core/dates.ts'
import { isWorkday, nextWorkday } from '../../../core/tax/deadlines.ts'
import { formatEuro } from '../../../core/money.ts'
import type { FeeLineInput } from '../../../core/practice/fee.ts'
import { computeGewst, financingAddition } from '../../../core/tax/gewst.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoYear, random } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { letterPdf } from '../../pdf.ts'
import { saveClientSetting } from '../clients/index.ts'
import { saveDocument } from '../files/service.ts'
import { setSetting } from '../system/settings.ts'
import { gewstFigures } from '../taxes/corporate.ts'
import { demoFirm } from './demoFirm.ts'
import { addEngagement, type NewEngagement } from './engagements.ts'
import { feeSettings } from './feeData.ts'
import { issue } from './feeIssue.ts'
import { addPayment } from './feeMoney.ts'
import { createDraft, type InvoiceRow, propose } from './fees.ts'
import { type EngagementKind, type EngagementState, taxKinds } from './kinds.ts'
import { officeAddress } from './letters.ts'
import { planClient } from './plan.ts'
import { draftPoa, grantors } from './poa.ts'
import { assessmentDeadline, createLetter, issueLetter, type PostRow } from './post.ts'
import { type DeadlineRow, logDeadline, responsibleFor } from './service.ts'
import { addTask, logTask, startProcedure } from './tasks.ts'
import { addTime, ensureActivities } from './times.ts'

const keys = ['brandt', 'linde', 'nordlicht', 'weber', 'kern', 'petersen'] as const
type Key = (typeof keys)[number]
const iso = (date: string, time = '09:00') => `${date}T${time}:00.000Z`
const workday = (d: string) => nextWorkday(d, 'BW')
/** The last working day before. */
const before = (d: string): string => (isWorkday(addDays(d, -1), 'BW') ? addDays(d, -1) : before(addDays(d, -1)))

export async function demo(db: Db): Promise<void> {
  const who = (name: string) => db.value<number>('SELECT id FROM users WHERE name = ?', [name])!
  const johanna = who('Johanna Sommer')
  const mehmet = who('Mehmet Aydin')
  const clara = who('Clara Neumann')
  const y = demoYear()
  const now = today()
  const c = Object.fromEntries(keys.map((k) => [k, demoClient(db, k)])) as Record<Key, Client>
  const r = random(47)
  const e = {} as Record<string, number>

  db.tx(() => {
    ensureActivities(db)
    for (const [userId, week, hourlyRate, costRate, target] of [[johanna, [480, 480, 480, 480, 420, 0, 0], 14500, 8200, 35], [mehmet, [240, 240, 240, 240, 240, 0, 0], 9800, 5200, 78], [clara, [180, 180, 180, 180, 180, 0, 0], 8800, 4600, 75]] as const) db.insert('staffProfiles', { userId, week: JSON.stringify(week), hourlyRate, costRate, target })
    setSetting(db, 'practice.fees', { ...feeSettings(db), creditorId: 'DE98ZZZ09999999999', interest: true })

    people(db, c, johanna, mehmet, now)
    const add = (key: Key, kind: EngagementKind, forYear: number, userId: number, status: EngagementState, o: Partial<NewEngagement> = {}) => (e[`${key}:${kind}:${forYear}`] = addEngagement(db, { clientId: c[key].id, kind, year: forYear, userId, status, createdBy: johanna, ...o }))
    const services = (list: [string, number | null, number, number?][]) => JSON.stringify(list.map(([service, value, rate, quantity = 1]) => ({ service, value, rate, quantity })))
    for (const at of [y - 1, y, y + 1]) {
      const run: EngagementState = at < y ? 'done' : at > y ? 'planned' : 'working'
      add('brandt', 'bookkeeping', at, mehmet, run, { budgetMinutes: 6000, billing: 'stbvv', services: services([['33.1', 95_000_000, 5]]) })
      add('brandt', 'payroll', at, clara, run, { budgetMinutes: 2160, billing: 'stbvv', services: services([['34.2', null, 1450, 6]]) })
      add('linde', 'bookkeeping', at, mehmet, run, { budgetMinutes: 2400, billing: 'monthly', fee: 24_500 })
      add('nordlicht', 'bookkeeping', at, mehmet, run, { budgetMinutes: 3600, billing: 'monthly', fee: 39_000 })
      add('weber', 'bookkeeping', at, mehmet, run, { budgetMinutes: 2400, billing: 'stbvv', services: services([['33.1', 41_000_000, 4]]) })
      add('petersen', 'bookkeeping', at, mehmet, run, { budgetMinutes: 1800, billing: 'monthly', fee: 21_000 })
      if (at >= y) add('petersen', 'payroll', at, clara, run, { budgetMinutes: 720, billing: 'stbvv', services: services([['34.2', null, 1200, 2]]) })
    }
    add('brandt', 'accounts', y - 1, mehmet, 'done', { budgetMinutes: 2400, billing: 'stbvv' })
    add('brandt', 'returns', y - 1, johanna, 'done', { budgetMinutes: 480, billing: 'stbvv' })
    add('nordlicht', 'accounts', y - 1, mehmet, 'done', { budgetMinutes: 1500, billing: 'flat', fee: 185_000 })
    add('nordlicht', 'returns', y - 1, johanna, 'approval', { budgetMinutes: 360, billing: 'stbvv' })
    add('linde', 'accounts', y - 1, mehmet, 'done', { budgetMinutes: 480, billing: 'stbvv', title: `Einnahmenüberschussrechnung ${y - 1}` })
    add('linde', 'returns', y - 1, johanna, 'review', { budgetMinutes: 420, billing: 'stbvv' })
    add('weber', 'accounts', y - 1, mehmet, 'done', { budgetMinutes: 480, billing: 'stbvv', title: `Einnahmenüberschussrechnung ${y - 1}` })
    add('weber', 'returns', y - 1, johanna, 'done', { budgetMinutes: 360, billing: 'stbvv' })
    add('kern', 'returns', y - 1, mehmet, 'done', { budgetMinutes: 300, billing: 'stbvv', services: services([['24.1.1', null, 3.5], ['27.1', null, 3]]) })
    add('petersen', 'accounts', y - 1, mehmet, 'done', { budgetMinutes: 420, billing: 'stbvv', title: `Einnahmenüberschussrechnung ${y - 1}` })
    add('petersen', 'returns', y - 1, johanna, 'waiting', { budgetMinutes: 300, billing: 'stbvv' })
    for (const key of ['brandt', 'nordlicht'] as const) add(key, 'accounts', y, mehmet, 'planned', { budgetMinutes: key === 'brandt' ? 2400 : 1500, billing: key === 'brandt' ? 'stbvv' : 'flat', fee: key === 'brandt' ? null : 192_000 })
    for (const key of keys) add(key, 'returns', y, key === 'kern' ? mehmet : johanna, 'planned', { budgetMinutes: 360, billing: 'stbvv' })
    add('brandt', 'advice', y, johanna, 'working', { budgetMinutes: 1800, billing: 'hours', hourlyRate: 16_500, title: `Nachfolgeplanung ${y}` })
    add('nordlicht', 'advice', y, johanna, 'working', { budgetMinutes: 1500, billing: 'hours', hourlyRate: 16_500, title: `Beteiligung neuer Gesellschafter ${y}` })
    for (const [key, m, status, note] of [['petersen', addMonths(now, -1), 'waiting', 'Kassenberichte fehlen'], ['weber', addMonths(now, -1), 'waiting', 'Kontoauszüge Apobank fehlen']] as const) if (year(m) === y) db.insert('engagementMonths', { engagementId: e[`${key}:bookkeeping:${y}`]!, month: m.slice(0, 7), status, note, changedAt: iso(now), changedBy: mehmet })
    for (let m = 1; m <= monthOf(now) && year(now) === y; m++) for (const key of ['brandt', 'petersen'] as const) db.insert('engagementMonths', { engagementId: e[`${key}:payroll:${y}`]!, month: `${y}-${pad(m)}`, status: m < monthOf(now) ? 'done' : 'working', changedAt: iso(now), changedBy: clara })

    for (const key of keys) for (const at of [y, y + 1]) planClient(db, c[key], at, johanna, `${y}-01-01`)
    settle(db, now, johanna, mehmet, clara)
    income(db, c, e, y, now, r, johanna)
    hours(db, c, e, y, now, r, [johanna, mehmet, clara])
    tasks(db, c, e, y, now, johanna, mehmet, clara)
    absences(db, now, johanna, mehmet, clara)
    demoFirm({ db, now, y, c, johanna, mehmet, clara })
    // Other parts entered deadlines before anybody was responsible.
    for (const d of db.all<DeadlineRow>('SELECT * FROM deadlines WHERE userId IS NULL AND clientId IS NOT NULL')) db.update('deadlines', d.id, { userId: responsibleFor(db, d.clientId, d.kind, year(d.due)) })
  })
  await mail(db, c, y, now, johanna, mehmet, clara)
  await draftPoa(db, c.petersen.id, grantors(db, c.petersen)[0]!, johanna)
}

/** Everything behind us is ticked off; around today something is left for every view. */
function settle(db: Db, now: string, johanna: number, mehmet: number, clara: number): void {
  // The year was planned the autumn before.
  db.run("UPDATE deadlines SET createdAt = ? WHERE source = 'plan'", [iso(`${year(now) - 1}-11-20`)])
  const past = db.all<DeadlineRow>("SELECT * FROM deadlines WHERE source = 'plan' AND status = 'open' AND due < ? ORDER BY due", [now])
  past.forEach((d, n) => {
    if (n === past.length - 1) return
    const at = iso(addDays(d.due, -1 - (n % 4)), '13:20')
    const by = d.userId ?? mehmet
    db.update('deadlines', d.id, { status: 'done', doneAt: at, doneBy: by })
    db.insert('deadlineLog', { deadlineId: d.id, at, userId: by, action: 'done' })
  })
  const own = (title: string, due: string, clientId: number | null, userId: number, o: Record<string, string | number | null> = {}) => {
    const id = db.insert('deadlines', { clientId, kind: 'other', title, due, notice: addDays(due, -7), source: 'manual', sourceDue: due, userId, createdAt: iso(addDays(now, -20)), createdBy: johanna, ...o })
    db.insert('deadlineLog', { deadlineId: id, at: iso(addDays(now, -20)), userId: johanna, action: 'created', data: JSON.stringify({ due }) })
    return id
  }
  const id = (number: number) => db.value<number>('SELECT id FROM clients WHERE number = ?', [number])!
  own('Stellungnahme zur Lohnsteuer-Außenprüfung', now, id(10001), clara)
  own('Antwort auf Rückfrage zur Vermietung', now, id(10005), mehmet)
  own('Anhörung zum Verspätungszuschlag', workday(addDays(now, 3)), id(10006), johanna)
  own('Fortbildungsnachweis bei der Kammer einreichen', workday(addDays(now, 9)), null, johanna)
  const checked = own('Einspruch Umsatzsteuer Vorjahr', workday(addDays(now, 2)), id(10003), mehmet, { kind: 'objection', strict: 1, status: 'check', doneAt: iso(addDays(now, -1), '15:05'), doneBy: mehmet })
  logDeadline(db, checked, 'done', mehmet, 'Per ELSTER eingelegt, Protokoll liegt bei')
  const struck = own('Antrag auf Fristverlängerung Grundsteuer', addDays(now, -12), id(10004), mehmet, { status: 'void' })
  logDeadline(db, struck, 'struck', johanna, 'Bescheid ist schon da')
  const moved = db.one<DeadlineRow>("SELECT * FROM deadlines WHERE clientId = ? AND kind = 'return' AND status = 'open' ORDER BY due LIMIT 1", [id(10006)])
  if (moved) {
    db.update('deadlines', moved.id, { extensionState: 'requested', extensionUntil: addMonths(moved.due, 2) })
    logDeadline(db, moved.id, 'extensionRequested', johanna, 'Kassenberichte des Mandanten fehlen', { until: addMonths(moved.due, 2) })
  }
}

/** A year and a half of bills: monthly ones, annual work, a few open, a few late, two drafts. */
function income(db: Db, c: Record<Key, Client>, e: Record<string, number>, y: number, now: string, r: ReturnType<typeof random>, by: number): void {
  // Numbers follow the dates, so everything is written down first.
  const bills: { date: string; write: () => void }[] = []
  const bill = (key: Key, date: string, lines: () => FeeLineInput[], paidAfter: number | null) => bills.push({ date, write: () => write(key, date, lines(), paidAfter) })
  const write = (key: Key, date: string, lines: FeeLineInput[], paidAfter: number | null) => {
    if (lines.length === 0) return
    const id = createDraft(db, { clientId: c[key].id, lines, timeIds: [], expenses: [] }, { userId: by, date })
    const row = issue(db, db.one<InvoiceRow>('SELECT * FROM feeInvoices WHERE id = ?', [id])!, by)
    db.update('feeInvoices', id, { issuedAt: iso(date), sentAt: iso(date, '10:00'), sentTo: c[key].email })
    if (paidAfter !== null && addDays(date, paidAfter) < now) addPayment(db, id, { date: addDays(date, paidAfter), amount: row.gross, method: row.payment }, null)
  }
  const last = addMonths(`${now.slice(0, 7)}-01`, -2)
  for (let m = `${y - 1}-01-01`; m <= last; m = addMonths(m, 1)) {
    const period = m.slice(0, 7)
    const date = workday(addDays(endOfMonth(m), 8))
    for (const key of ['brandt', 'linde', 'nordlicht', 'weber', 'petersen'] as const) {
      const monthly = [`${key}:bookkeeping:${year(m)}`, `${key}:payroll:${year(m)}`].flatMap((k) => e[k] ?? [])
      const late = key === 'petersen' && m >= addMonths(last, -1)
      bill(key, date, () => propose(db, c[key].id, period, monthly).lines, late ? null : r.int(6, 24))
    }
  }
  const annual: [Key, string, number, number][] = [['weber', 'accounts', 4, 12], ['weber', 'returns', 5, 14], ['linde', 'accounts', 5, 9], ['nordlicht', 'accounts', 7, 16], ['brandt', 'accounts', 8, 21], ['petersen', 'accounts', 9, 18], ['brandt', 'returns', 9, 24]]
  for (const [key, kind, m, day] of annual) {
    const date = makeDate(y, m, day)
    const id = e[`${key}:${kind}:${y - 1}`]!
    if (date < addDays(now, -20)) bill(key, date, () => propose(db, c[key].id, date.slice(0, 7), [id]).lines, r.int(8, 28))
  }
  bill('kern', addDays(now, -19), () => propose(db, c.kern.id, now.slice(0, 7), [e[`kern:returns:${y - 1}`]!]).lines, null)
  bill('nordlicht', before(now), () => propose(db, c.nordlicht.id, addMonths(last, 1).slice(0, 7), [e[`nordlicht:bookkeeping:${year(addMonths(last, 1))}`]!]).lines, null)
  for (const b of bills.sort((a, b) => a.date.localeCompare(b.date))) b.write()
  const late = db.all<{ id: number }>("SELECT i.id FROM feeInvoices i WHERE i.clientId = ? AND i.due < ? AND NOT EXISTS (SELECT 1 FROM feePayments WHERE invoiceId = i.id) ORDER BY i.due LIMIT 1", [c.petersen.id, now])
  for (const { id } of late) {
    db.update('feeInvoices', id, { dunningLevel: 1, dunnedAt: addDays(now, -12) })
    db.insert('feeDunnings', { clientId: c.petersen.id, date: addDays(now, -12), level: 1, invoices: JSON.stringify([{ id }]), amount: 0, createdAt: iso(addDays(now, -12)), createdBy: by })
  }
  db.insert('feeExpenses', { clientId: c.brandt.id, engagementId: e[`brandt:advice:${y}`]!, date: addDays(now, -9), text: 'Beglaubigter Handelsregisterauszug', amount: 2_000, createdAt: iso(now), createdBy: by })
  db.run("UPDATE documents SET engagementId = ? WHERE clientId = ? AND title IN ('Gesellschafterbeschluss Geschäftsführervergütung', 'Mietvertrag Werkstatt Industriestraße 8')", [e[`brandt:advice:${y}`]!, c.brandt.id])
}

/** Two months of timesheets that fit the engagements. */
function hours(db: Db, c: Record<Key, Client>, e: Record<string, number>, y: number, now: string, r: ReturnType<typeof random>, [johanna, mehmet, clara]: [number, number, number]): void {
  type Work = [key: Key | null, engagement: string | null, activity: string, texts: string[], weight: number]
  const plan: Record<number, Work[]> = {
    [johanna]: [['brandt', `advice:${y}`, 'BER', ['Übergabe an die nächste Generation, Varianten', 'Gespräch mit Jonas Brandt', 'Bewertung vorbereitet'], 1], ['nordlicht', `advice:${y}`, 'BER', ['Beteiligungsvertrag durchgesehen', 'Telefonat mit dem Notariat'], 1], ['linde', `returns:${y - 1}`, 'STE', ['Erklärung geprüft'], 1], ['nordlicht', `returns:${y - 1}`, 'STE', ['Körperschaftsteuer geprüft'], 1], ['petersen', `returns:${y - 1}`, 'STE', ['Feststellungserklärung begonnen'], 1], [null, null, 'ORG', ['Personalgespräch', 'Fristenkontrolle', 'Rechnungen freigegeben'], 7], [null, null, 'FORT', ['Jahressteuergesetz'], 2]],
    [mehmet]: [['brandt', `bookkeeping:${y}`, 'BUCH', ['Belege gebucht', 'Bank abgestimmt', 'Offene Posten geklärt'], 5], ['nordlicht', `bookkeeping:${y}`, 'BUCH', ['Auslandsumsätze geprüft', 'Bank abgestimmt'], 3], ['linde', `bookkeeping:${y}`, 'BUCH', ['Kasse geprüft', 'Belege gebucht'], 3], ['weber', `bookkeeping:${y}`, 'BUCH', ['Belege gebucht'], 2], ['petersen', `bookkeeping:${y}`, 'BUCH', ['Kassenberichte nachgefordert', 'Belege gebucht'], 2], ['brandt', `accounts:${y}`, 'JA', ['Inventur vorbereitet'], 1], [null, null, 'ORG', ['Teamrunde'], 1]],
    [clara]: [['brandt', `payroll:${y}`, 'LOHN', ['Abrechnung vorbereitet', 'Krankmeldungen erfasst', 'Jahresmeldungen'], 5], ['petersen', `payroll:${y}`, 'LOHN', ['Minijobs abgerechnet'], 2], ['brandt', null, 'TEL', ['Rückfrage zum Weihnachtsgeld'], 1], [null, null, 'ORG', ['Post', 'Ablage'], 2]],
  }
  const free = (d: string) => !isWorkday(d, 'BW')
  // Orders fill up to their plan; one goes over it, so that the early warning has something to say.
  const room = new Map(Object.entries(e).map(([key, id]) => [key, db.value<number>('SELECT budgetMinutes FROM engagements WHERE id = ?', [id])! * (key === `nordlicht:advice:${y}` ? 1.08 : key === `linde:returns:${y - 1}` ? 0.95 : 0.8)]))
  for (let day = addDays(now, -62); day < now; day = addDays(day, 1)) {
    if (free(day)) continue
    for (const [user, work] of Object.entries(plan)) {
      const userId = Number(user)
      if (userId === clara && day >= addDays(now, -4)) continue
      const pool = work.flatMap((w) => Array.from({ length: w[4] }, () => w))
      let clock = 8 * 60 + r.int(0, 2) * 15
      let left = ({ [johanna]: 480, [mehmet]: 240, [clara]: 180 }[userId] ?? 0) - r.int(0, 2) * 15
      while (left > 0) {
        const minutes = Math.min(left, r.int(3, 11) * 15)
        const fits = pool.filter(([key, engagement]) => !engagement || (room.get(`${key}:${engagement}`) ?? 0) >= minutes)
        const [key, engagement, activity, texts] = r.pick(fits)
        if (engagement) room.set(`${key}:${engagement}`, room.get(`${key}:${engagement}`)! - minutes)
        addTime(db, userId, { date: day, startAt: `${pad(Math.floor(clock / 60))}:${pad(clock % 60)}`, minutes, clientId: key ? c[key].id : null, engagementId: key && engagement ? e[`${key}:${engagement}`] : null, activity, text: r.pick(texts), billable: key !== null })
        clock += minutes + (clock < 720 && clock + minutes >= 720 ? 45 : 0)
        left -= minutes
      }
    }
  }
  db.insert('workTimers', { userId: johanna, startedAt: new Date(Date.now() - 42 * 60_000).toISOString(), clientId: c.brandt.id, engagementId: e[`brandt:advice:${y}`]!, activity: 'BER', text: 'Varianten der Übergabe' })
}

function tasks(db: Db, c: Record<Key, Client>, e: Record<string, number>, y: number, now: string, johanna: number, mehmet: number, clara: number): void {
  const last = addMonths(`${now.slice(0, 7)}-01`, -1).slice(0, 7)
  const steps = (id: number, count: number, userId: number) => {
    for (const s of db.all<{ id: number }>('SELECT id FROM taskSteps WHERE taskId = ? ORDER BY position LIMIT ?', [id, count])) db.update('taskSteps', s.id, { state: 'done', doneAt: iso(before(now), '11:40'), doneBy: userId })
    db.update('firmTasks', id, { status: count ? 'doing' : 'open' })
  }
  for (const [key, done, wait] of [['brandt', 17, false], ['nordlicht', 11, false], ['linde', 4, false], ['weber', 1, true], ['petersen', 1, true]] as const) {
    const id = startProcedure(db, 'buchfuehrung', { clientId: c[key].id, engagementId: e[`${key}:bookkeeping:${y}`] ?? null, userId: mehmet, due: workday(addDays(now, 6)), period: last, repeat: 'month', createdBy: mehmet })
    steps(id, done, mehmet)
    if (wait) (db.update('firmTasks', id, { status: 'waiting' }), logTask(db, id, mehmet, 'comment', key === 'weber' ? 'Kontoauszüge der Apobank sind angefordert.' : 'Frau Petersen schickt die Kassenberichte in den nächsten Tagen.'))
  }
  steps(startProcedure(db, 'lohnmonat', { clientId: c.brandt.id, engagementId: e[`brandt:payroll:${y}`] ?? null, userId: clara, due: workday(addDays(now, 1)), period: now.slice(0, 7), repeat: 'month', createdBy: clara }), 6, clara)
  steps(startProcedure(db, 'einkommensteuer', { clientId: c.linde.id, engagementId: e[`linde:returns:${y - 1}`] ?? null, userId: johanna, due: workday(addDays(now, 14)), period: String(y - 1), createdBy: johanna }), 8, mehmet)
  steps(startProcedure(db, 'betriebliche-steuern', { clientId: c.nordlicht.id, engagementId: e[`nordlicht:returns:${y - 1}`] ?? null, userId: johanna, due: workday(addDays(now, 4)), period: String(y - 1), createdBy: johanna }), 7, johanna)
  steps(startProcedure(db, 'tagesstart', { clientId: null, engagementId: null, userId: clara, due: now, period: null, repeat: null, createdBy: johanna }), 2, clara)
  const own = (title: string, o: Parameters<typeof addTask>[1] extends infer T ? Partial<T> : never) => addTask(db, { title, createdBy: johanna, ...o })
  own('Inventurliste und Zählbögen verschicken', { clientId: c.brandt.id, userId: mehmet, due: now, important: 1, steps: [{ title: 'Zählbögen Holz und Beschläge' }, { title: 'Angefangene Aufträge zum Stichtag' }, { title: 'Termin mit Jonas Brandt' }] })
  own('Notartermin für Kapitalerhöhung abstimmen', { clientId: c.nordlicht.id, userId: johanna, due: workday(addDays(now, 1)), engagementId: e[`nordlicht:advice:${y}`] })
  own('Freistellungsauftrag der Kinder prüfen', { clientId: c.kern.id, userId: mehmet, due: addDays(now, -2) })
  own('Neue Pauschalen ab Januar mitteilen', { userId: johanna, due: workday(addDays(now, 2)), text: 'Für Café Linde und Hofladen Petersen. Anpassung um 4 %.' })
  own('Lohnprogramm: Rechengrößen des neuen Jahres prüfen', { userId: clara, due: workday(addDays(now, 8)), important: 1 })
  own('Kaffee und Papier bestellen', { userId: clara, due: workday(addDays(now, 5)), repeat: 'month' })
  const done = own('Zugang zum Steuerkonto beantragt', { clientId: c.weber.id, userId: mehmet, due: addDays(now, -6) })
  db.update('firmTasks', done, { status: 'done', doneAt: iso(addDays(now, -6), '16:10'), doneBy: mehmet })
}

function absences(db: Db, now: string, johanna: number, mehmet: number, clara: number): void {
  const add = (userId: number, kind: string, start: string, end: string, half = false) => db.insert('staffAbsences', { userId, kind, start, end, half, createdAt: iso(now), createdBy: userId })
  add(clara, 'vacation', addDays(now, -4), addDays(now, 6))
  add(mehmet, 'vacation', workday(addDays(now, 28)), addDays(workday(addDays(now, 28)), 11))
  add(johanna, 'training', workday(addDays(now, 17)), addDays(workday(addDays(now, 17)), 1))
  add(mehmet, 'sick', workday(addDays(now, -33)), workday(addDays(now, -33)))
}

function people(db: Db, c: Record<Key, Client>, johanna: number, mehmet: number, now: string): void {
  const crm = (key: Key, tags: string[], salutation: 'herr' | 'frau' | null, leadId = johanna) => saveClientSetting(db, c[key].id, 'practice.crm', { tags, salutation, leadId })
  crm('brandt', ['Handwerk', 'Lohn', 'A-Mandant'], 'herr')
  crm('linde', ['Gastronomie', 'Kasse'], 'frau')
  crm('nordlicht', ['IT', 'Auslandsumsätze'], 'frau')
  crm('weber', ['Heilberuf'], 'frau')
  crm('kern', ['Privat', 'Vermietung'], 'herr', mehmet)
  crm('petersen', ['Handel', 'Landwirtschaft'], 'frau')
  saveClientSetting(db, c.nordlicht.id, 'practice.fees', { payment: 'debit', mandateRef: 'SP-10003', mandateDate: addMonths(now, -20), termDays: 10, email: '', format: 'zugferd', reference: '', dunningBlocked: false, consumer: false })
  const born = (age: number, inDays: number) => addMonths(addDays(now, inDays), -12 * age)
  const person = (key: Key, role: string, name: string, o: Record<string, string | number | null> = {}) => db.insert('clientContacts', { clientId: c[key].id, role, name, createdAt: iso(now), ...o })
  person('brandt', 'managing', 'Jonas Brandt', { birthday: born(58, 12), email: 'jonas@tischlerei-brandt.example', phone: '0791 5550211', mailing: 1 })
  person('brandt', 'shareholder', 'Jonas Brandt', { share: 60, beneficial: 1, birthday: born(58, 12) })
  person('brandt', 'shareholder', 'Miriam Brandt', { share: 40, beneficial: 1, birthday: born(29, 143) })
  person('brandt', 'contact', 'Petra Hahn', { email: 'buero@tischlerei-brandt.example', phone: '0791 5550210', note: 'Büro, dienstags bis donnerstags' })
  person('linde', 'managing', 'Marta Linde', { birthday: born(44, 201), mailing: 1 })
  person('nordlicht', 'managing', 'Svea Harms', { birthday: born(36, 5), email: 'svea@nordlicht-software.example', mailing: 1 })
  person('nordlicht', 'shareholder', 'Svea Harms', { share: 75, beneficial: 1 })
  person('nordlicht', 'shareholder', 'Tarek Issa', { share: 25, beneficial: 0 })
  person('weber', 'managing', 'Dr. Anke Weber', { birthday: born(52, 88) })
  person('kern', 'spouse', 'Lena Kern', { birthday: born(41, 23), email: 'lena@kern.example' })
  person('kern', 'child', 'Emil Kern', { birthday: born(9, 61) })
  person('petersen', 'shareholder', 'Inga Petersen', { share: 50, beneficial: 1, birthday: born(47, 310) })
  person('petersen', 'shareholder', 'Ole Petersen', { share: 50, beneficial: 1 })
  const aml = (key: Key, name: string, monthsAgo: number, renew: number, risk: string, reason: string, owners: string | null) => {
    const date = addMonths(now, -monthsAgo)
    db.insert('amlChecks', { clientId: c[key].id, date, person: name, idKind: 'idcard', idNumber: `L01X${key.length}7T4${monthsAgo}`, idAuthority: 'Stadtverwaltung', idExpires: addMonths(date, 74), method: 'person', owners, registerDate: owners ? date : null, registerMatches: owners ? 1 : null, risk, reason, renewAt: addMonths(date, renew), createdAt: iso(date), createdBy: johanna })
  }
  aml('brandt', 'Jonas Brandt', 14, 36, 'normal', 'Langjähriges Mandat, regionale Kunden, kaum Bargeld.', 'Jonas Brandt 60 %, Miriam Brandt 40 %')
  aml('linde', 'Marta Linde', 13, 12, 'high', 'Bargeldintensives Geschäft.', null)
  aml('nordlicht', 'Svea Harms', 22, 36, 'normal', 'Zahlungen nur über Bankkonten, Kunden in der EU.', 'Svea Harms 75 %')
  aml('weber', 'Dr. Anke Weber', 40, 60, 'low', 'Heilberuf, Abrechnung über die Kassenzahnärztliche Vereinigung.', null)
  aml('kern', 'Thomas Kern', 30, 60, 'low', 'Privatpersonen mit Einkünften aus Arbeit und Vermietung.', null)
  const paper = (key: Key, kind: string, title: string, signedAt: string | null, o: Record<string, string | number | null> = {}) => db.insert('clientPapers', { clientId: c[key].id, kind, title, status: signedAt ? 'signed' : 'sent', signedAt, createdAt: iso(signedAt ?? now), createdBy: johanna, ...o })
  for (const key of keys) {
    paper(key, 'engagement', 'Mandatsvereinbarung', key === 'petersen' ? null : (c[key].since ?? now))
    if (key !== 'petersen') paper(key, 'poa', 'Vollmacht für alle Steuerarten', c[key].since ?? now, { database: key === 'nordlicht' || key === 'weber' ? 0 : 1, scope: 'Alle Steuerarten, Bekanntgabe, Abruf der Bescheinigungen', validUntil: key === 'weber' ? addDays(now, 40) : null })
  }
}

async function mail(db: Db, c: Record<Key, Client>, y: number, now: string, johanna: number, mehmet: number, clara: number): Promise<void> {
  const at = iso(now)
  const delivered = (d: string): string => (isWorkday(d, 'BW') ? d : delivered(addDays(d, -1)))
  const incoming = ({ date, ...o }: Record<string, string | number | null>) => db.insert('postItems', { direction: 'in', channel: 'post', kind: 'letter', createdAt: at, createdBy: clara, date: delivered(date as string), ...o } as Record<string, string | number | null>)
  const assessment = (o: { key: Key; taxKind: keyof typeof taxKinds; date: string; amount: number; documentId: number; userId: number; done: boolean }) => {
    const id = incoming({ date: addDays(o.date, 3), clientId: c[o.key].id, kind: 'assessment', partner: officeAddress(c[o.key]).name, subject: `Bescheid über ${taxKinds[o.taxKind]} ${y - 1}`, documentId: o.documentId, userId: o.userId, noticeDate: o.date, taxKind: o.taxKind, taxYear: y - 1, amount: o.amount, status: o.done ? 'done' : 'open', doneAt: o.done ? at : null, doneBy: o.done ? o.userId : null })
    assessmentDeadline(db, db.one<PostRow>('SELECT * FROM postItems WHERE id = ?', [id])!, clara)
  }
  // The office forgets the allowance of § 8 Nr. 1 GewStG: a notice that differs on purpose, and an objection that says why.
  const { input, result: ours } = gewstFigures(db, c.brandt, y - 1)
  const financing = financingAddition(input.financing ?? {}, y - 1).sum
  const added = Math.floor(financing / 4)
  const theirs = computeGewst({ ...input, profit: input.profit + added })
  const noticeDate = addDays(now, -7)
  const bytes = await letterPdf(db, {
    from: officeAddress(c.brandt), to: { name: 'Sommer & Partner Steuerberatung', street: 'Gerbergasse 12', zip: '74523', city: 'Schwäbisch Hall' }, date: noticeDate, subject: `Bescheid für ${y - 1} über den Gewerbesteuermessbetrag`, facts: [['Steuernummer', c.brandt.taxNumber ?? '']],
    content: [{ text: `Für ${c.brandt.name}\n\nMaßgebender Gewerbeertrag: ${formatEuro(theirs.tradeIncome)}\nFestgesetzter Steuermessbetrag: ${formatEuro(theirs.base)}\n\nAbweichung von Ihrer Erklärung: Von den Finanzierungsaufwendungen von ${formatEuro(financing)} wurde ein Viertel hinzugerechnet, das sind ${formatEuro(added)} (§ 8 Nr. 1 GewStG). Erklärt waren ein Gewerbeertrag von ${formatEuro(ours.tradeIncome)} und ein Messbetrag von ${formatEuro(ours.base)}.\n\nMuster aus den Demodaten von OpenKanzlei, kein echter Bescheid.` }],
  })
  db.tx(() => {
    const kern = db.one<{ date: string; main: number; documentId: number }>("SELECT date, main, documentId FROM taxAssessments WHERE clientId = ? AND kind = 'est' AND year = ?", [c.kern.id, y - 1])!
    assessment({ key: 'kern', taxKind: 'est', date: kern.date, amount: kern.main, documentId: kern.documentId, userId: mehmet, done: true })
    const title = `Bescheid über ${taxKinds.gewstm} ${y - 1}`
    const documentId = saveDocument(db, { clientId: c.brandt.id, name: `${title}.pdf`, mime: 'application/pdf', bytes, kind: 'assessment', status: 'filed', title, date: noticeDate, source: 'post', userId: clara })
    assessment({ key: 'brandt', taxKind: 'gewstm', date: noticeDate, amount: theirs.base, documentId, userId: johanna, done: false })
  })
  db.tx(() => {
    const older = Math.max(0, diffDays(`${now.slice(0, 7)}-01`, now))
    incoming({ date: now, clientId: c.weber.id, partner: 'Apobank', subject: 'Zinsbescheinigung', kind: 'documents', userId: mehmet })
    incoming({ date: now, clientId: null, partner: 'Noch offen', subject: `Scan ${formatDate(now)}`, userId: null })
    incoming({ date: addDays(now, -3), clientId: c.linde.id, partner: 'Finanzamt Schwäbisch Hall', subject: 'Prüfungsanordnung Umsatzsteuer-Sonderprüfung', kind: 'audit', userId: johanna })
    incoming({ date: addDays(now, -5), clientId: c.brandt.id, partner: 'Finanzamt Schwäbisch Hall', subject: 'Lohnsteuer-Außenprüfung, Bitte um Stellungnahme', userId: clara, status: 'done', doneAt: at, doneBy: clara })
    incoming({ date: addDays(now, -Math.min(older, 9)), clientId: c.nordlicht.id, partner: 'Svea Harms', subject: 'Entwurf Beteiligungsvertrag', kind: 'contract', channel: 'email', userId: johanna, status: 'done', doneAt: at, doneBy: johanna })
    const request = (key: Key, title: string, due: string, sentAgo: number, reminders: number, items: [string, boolean][]) => {
      const id = db.insert('documentRequests', { clientId: c[key].id, title, due, every: 7, reminders, sentAt: iso(addDays(now, -sentAgo)), remindedAt: reminders ? iso(addDays(now, -4)) : null, nextAt: addDays(now, 3), userId: mehmet, createdAt: iso(addDays(now, -sentAgo)), createdBy: mehmet })
      items.forEach(([item, here], position) => db.insert('requestItems', { requestId: id, position, title: item, receivedAt: here ? iso(addDays(now, -2)) : null }))
    }
    request('petersen', `Steuererklärungen ${y - 1}`, addDays(now, -2), 18, 1, [['Kassenberichte Oktober bis Dezember', false], ['Darlehensvertrag Kühlhaus', true], ['Aufstellung Eigenverbrauch', false]])
    request('weber', 'Buchführung letzter Monat', addDays(now, 5), 6, 0, [['Kontoauszüge Apobank', false], ['Abrechnung der Kassenzahnärztlichen Vereinigung', false]])
    const notice = db.one<PostRow>("SELECT * FROM postItems WHERE clientId = ? AND kind = 'assessment'", [c.brandt.id])!
    const grund = `Das Finanzamt hat dem Gewerbeertrag ein Viertel der Finanzierungsaufwendungen hinzugerechnet, ${formatEuro(added)}. Das ist nur zulässig, soweit ihre Summe den Freibetrag von 200.000 € übersteigt (§ 8 Nr. 1 GewStG). Sie beträgt aber nur ${formatEuro(financing)}. Wir beantragen, den Steuermessbetrag wie erklärt auf ${formatEuro(ours.base)} festzusetzen.`
    createLetter(db, { clientId: c.brandt.id, templateKey: 'einspruch', postId: notice.id, deadlineId: notice.deadlineId, values: { grund }, userId: johanna, userName: 'Johanna Sommer' })
    const wait = db.one<{ id: number; extensionUntil: string }>("SELECT id, extensionUntil FROM deadlines WHERE extensionState = 'requested' LIMIT 1")
    if (wait) db.update('deadlines', wait.id, { extensionPostId: createLetter(db, { clientId: c.petersen.id, templateKey: 'fristverlaengerung', deadlineId: wait.id, values: { neueFrist: formatDate(wait.extensionUntil), grund: 'Die Kassenberichte des Mandanten liegen noch nicht vollständig vor.' }, userId: johanna, userName: 'Johanna Sommer' }) })
  })
  const letter = createLetter(db, { clientId: c.kern.id, templateKey: 'bescheid-mandant', postId: db.value<number>("SELECT id FROM postItems WHERE clientId = ? AND kind = 'assessment'", [c.kern.id]), values: { ergebnis: 'Das Finanzamt ist der Erklärung in zwei Punkten nicht gefolgt: Es hat weniger Tage im Homeoffice anerkannt und aus der Malerrechnung nur den Arbeitslohn. Wir prüfen den Bescheid und legen bis zum Ablauf der Frist Einspruch ein, wenn es sich lohnt.' }, userId: mehmet, userName: 'Mehmet Aydin' })
  await issueLetter(db, db.one<PostRow>('SELECT * FROM postItems WHERE id = ?', [letter])!, 'post', mehmet)
}

/** Clients other parts of the demo brought along: who looks after them, tags and the identity check. */
export function practiceDemoLast(db: Db): void {
  const [johanna, mehmet, clara] = db.all<{ id: number }>("SELECT id FROM users WHERE kind = 'staff' ORDER BY id LIMIT 3").map((u) => u.id)
  if (!johanna || !mehmet || !clara) return
  const now = today()
  const rest: Record<string, { tags: string[]; lead: number; person: string; risk: 'low' | 'normal'; reason: string; owners?: string; months: number }> = {
    10007: { tags: ['Verein', 'Gemeinnützig'], lead: mehmet, person: 'Harald Vogt', risk: 'low', reason: 'Gemeinnütziger Verein, Beiträge über Lastschrift.', months: 9 },
    10008: { tags: ['Stiftung', 'Gemeinnützig'], lead: mehmet, person: 'Renate Kocher', risk: 'low', reason: 'Gemeinnützige Stiftung unter staatlicher Aufsicht.', months: 11 },
    10020: { tags: ['Kommune'], lead: johanna, person: 'Hilde Brockmann', risk: 'low', reason: 'Inländische Behörde.', months: 6 },
    10023: { tags: ['Energie', 'Kommunal'], lead: johanna, person: 'Karin Feld', risk: 'low', reason: 'Gesellschaft in kommunaler Hand.', owners: 'Gemeinde Auenrode 60 %, Stadt Hohenau 40 %', months: 6 },
    10024: { tags: ['Tourismus', 'Kommunal'], lead: johanna, person: 'Mira Lindt', risk: 'low', reason: 'Gesellschaft in überwiegend kommunaler Hand.', owners: 'Stadt Hohenau 50 %, Gemeinde Auenrode 30 %', months: 6 },
    10030: { tags: ['Bau', 'Lohn'], lead: clara, person: 'Matthias Holder', risk: 'normal', reason: 'Regionale Bauherren, Zahlungen über Bankkonten.', owners: 'Matthias Holder 100 %', months: 5 },
    10031: { tags: ['Kommunal', 'Lohn'], lead: clara, person: 'Jörg Seidel', risk: 'low', reason: 'Gesellschaft in kommunaler Hand.', owners: 'Gemeinde 100 %', months: 4 },
    10032: { tags: ['Handwerk', 'Lohn'], lead: clara, person: 'Ralf Sturm', risk: 'normal', reason: 'Regionale Kunden, Zahlungen über Bankkonten.', owners: 'Ralf Sturm 100 %', months: 3 },
    10033: { tags: ['Seeschifffahrt', 'Lohn'], lead: clara, person: 'Birte Ahrens', risk: 'normal', reason: 'Lohn einer bekannten Reederei, Zahlungen über Bankkonten.', owners: 'Birte Ahrens 100 %', months: 2 },
    10034: { tags: ['Transfergesellschaft', 'Lohn'], lead: clara, person: 'Petra Wolff', risk: 'normal', reason: 'Lohn einer zugelassenen Transfergesellschaft, Geld der Agentur für Arbeit.', owners: 'Petra Wolff 100 %', months: 1 },
    10040: { tags: ['Industrie', 'Kostenrechnung'], lead: johanna, person: 'Ruth Weiler', risk: 'normal', reason: 'Gewerbliche Stammkunden, Zahlungen über Bankkonten.', owners: 'Ruth Weiler 100 %', months: 16 },
    10041: { tags: ['Handel', 'Konzern'], lead: mehmet, person: 'Paula Dietrich', risk: 'normal', reason: 'Möbelhandel mit wenig Barzahlung.', owners: 'Paula Dietrich 100 %', months: 8 },
    10042: { tags: ['Handwerk', 'Konzern'], lead: mehmet, person: 'Paula Dietrich', risk: 'normal', reason: 'Beliefert fast nur die Muttergesellschaft.', owners: 'Paula Dietrich über Dietrich Möbelhaus GmbH', months: 8 },
    10050: { tags: ['Energie', 'Beteiligung'], lead: johanna, person: 'Volker Haller', risk: 'normal', reason: 'Einspeisevergütung vom Netzbetreiber.', owners: 'Kein Kommanditist über 25 %', months: 19 },
    10051: { tags: ['Vermietung', 'Beteiligung'], lead: mehmet, person: 'Thomas Kern', risk: 'low', reason: 'Vermietung an zwei bekannte Mieter.', owners: 'Thomas Kern 50 %, Volker Haller 50 %', months: 12 },
    10060: { tags: ['Bau', 'Immobilien'], lead: clara, person: 'Miriam Falk', risk: 'normal', reason: 'Käufer zahlen über Bankkonten, Verträge beim Notar.', owners: 'Miriam Falk 100 %', months: 13 },
    10061: { tags: ['Pflege'], lead: mehmet, person: 'Sabine Krug', risk: 'low', reason: 'Zahlungen der Pflegekassen und Bewohner über Bankkonten.', months: 10 },
    10052: { tags: ['Holding', 'Konzern'], lead: johanna, person: 'Renate Kocher', risk: 'normal', reason: 'Beteiligungen nur im Inland.', owners: 'Renate Kocher 100 %', months: 7 },
  }
  const missing = db.all<{ id: number; number: number }>(`SELECT id, number FROM clients WHERE json_extract(settings, '$."practice.crm"') IS NULL`)
  for (const c of missing) {
    const o = rest[c.number]
    saveClientSetting(db, c.id, 'practice.crm', { tags: o?.tags ?? (c.number === 10053 ? ['Holding', 'Vermietung'] : ['Intern']), salutation: null, leadId: o?.lead ?? johanna })
    if (!o || db.value<number>('SELECT COUNT(*) FROM amlChecks WHERE clientId = ?', [c.id])) continue
    const date = addMonths(now, -o.months)
    db.insert('amlChecks', { clientId: c.id, date, person: o.person, idKind: 'idcard', idNumber: `L01X${c.number}T`, idAuthority: 'Stadtverwaltung', idExpires: addMonths(date, 70), method: 'person', owners: o.owners ?? null, registerDate: o.owners ? date : null, registerMatches: o.owners ? 1 : null, risk: o.risk, reason: o.reason, renewAt: addMonths(date, o.risk === 'low' ? 60 : 36), createdAt: iso(date), createdBy: o.lead })
  }
}
