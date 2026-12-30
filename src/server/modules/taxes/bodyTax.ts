import { formatDate, year as yearOf } from '../../../core/dates.ts'
import { churchNr } from '../../../core/industry/church/accounts.ts'
import { type Notice, noticeUntil } from '../../../core/industry/nonprofit/receipts.ts'
import { noAmounts, type Sphere, type SphereAmounts, sphereIds, splitBySphere } from '../../../core/industry/nonprofit/spheres.ts'
import type { ChartName } from '../../../core/ledger/types.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import { mulDiv } from '../../../core/tax/est.ts'
import type { KstInput } from '../../../core/tax/kst.ts'
import { taxDuties } from '../../../core/tax/legalForms.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { keysOf, sphereBooks } from '../industry/nonprofit/books.ts'
import { limitView } from '../industry/nonprofit/limits.ts'
import { rate, settingsOf } from '../industry/nonprofit/settings.ts'
import { hasPack } from '../industry/store.ts'
import { type BookFigures, type BookValue, fiscalYearsOf, namesOf } from './books.ts'
import type { Forecast } from './forecast.ts'
import { type Data, only, pathOf, type Reader, type Suggestions, type Value, type Values } from './forms/types.ts'
import { openStatus } from './states.ts'
import { dataOf, type ReturnRow } from './store.ts'

export type Status = 'taxable' | 'charity' | 'other'
type NoticeFacts = Pick<Notice, 'kind' | 'date' | 'period'>
export interface Standing {
  /** null: nobody knows, so the page asks. */
  status: Status | null
  source: string
  notice?: NoticeFacts
  question?: string
}

/** Clubs and foundations have income that is not from trade (§ 8 Abs. 2 KStG does not reach them). */
const hasSpheres = (c: Pick<Client, 'legalForm'>) => taxDuties[c.legalForm].trade === 'business'
const soundsCharitable = (name: string) => /\bg(gmbh|ug)\b|gemeinnützig/i.test(name)
export const businessLimit = (year: number): Cents => rate('businessLimit', `${year}-12-31`)

/** § 63 Abs. 5 AO: from the first year it speaks of until it is too old. */
function covers(n: NoticeFacts, year: number): boolean {
  const day = `${year}-12-31`
  const first = Number(/\d{4}/.exec(n.period ?? '')?.[0] ?? yearOf(n.date))
  return year >= first && year <= yearOf(noticeUntil(n, { notice: rate('noticeYears', day), statute: rate('statuteYears', day) }))
}

/** What was answered in the corporation tax returns up to this year, newest first. */
const answers = (db: Db, clientId: number, year: number): { year: number; values: Values }[] =>
  db.all<ReturnRow>("SELECT * FROM taxReturns WHERE clientId = ? AND kind = 'kst' AND year <= ? ORDER BY year DESC", [clientId, year]).flatMap((row) => {
    const values = dataOf(row).legal?.find((i) => i.id === only)?.values
    return values?.status ? [{ year: row.year, values }] : []
  })

/** Exempt or not: the notice in the client file, then what an earlier return says, then the legal form. */
export function standingOf(db: Db, c: Client, year: number): Standing {
  const file = settingsOf(db, c).notice
  const told = answers(db, c.id, year)
  const notices: { notice: NoticeFacts; source: string }[] = [
    ...(file ? [{ notice: file, source: 'Angaben zur Gemeinnützigkeit' }] : []),
    ...told.flatMap(({ year: y, values: v }) => (v.status === 'charity' && v.noticeDate ? [{ notice: { kind: (v.notice as Notice['kind']) || 'freistellung', date: String(v.noticeDate), period: v.noticePeriod ? String(v.noticePeriod) : null }, source: `Körperschaftsteuer ${y}` }] : [])),
  ]
  const last = told.find((t) => t.values.status !== 'charity')
  const valid = notices.find((n) => covers(n.notice, year) && !(last && last.year > yearOf(n.notice.date)))
  if (valid) return { status: 'charity', ...valid }
  if (last) return { status: last.values.status as Status, source: `Körperschaftsteuer ${last.year}` }
  const old = notices[0]?.notice
  if (old) return { status: null, source: '', question: `${openStatus}Der Bescheid vom ${formatDate(old.date)}${old.period ? ` für ${old.period}` : ''} belegt die Befreiung für ${year} nicht. Gerechnet ist, als wäre alles steuerpflichtig. Gibt es einen anderen Bescheid?` }
  if (hasSpheres(c) || soundsCharitable(c.name) || hasPack(db, c.id, 'nonprofit')) return { status: null, source: '', question: `${openStatus}Ist die Körperschaft gemeinnützig? In der Akte steht kein Freistellungsbescheid und keine Feststellung nach § 60a AO. Gerechnet ist, als wäre sie voll steuerpflichtig.` }
  return { status: 'taxable', source: 'Rechtsform' }
}

const churchSpheres: [Sphere, number[]][] = [['vermoegen', [10, 11, 20, 21, 22, 28]], ['ideell', [25, 26, 30, 31, 32, 33, 34, 40, 41]]]
/** Accounts of a foundation or parish, which know no spheres of their own. */
const churchSphere = (chart: ChartName, nr: string): Sphere | null => (/^\d{4}0*$/.test(nr) ? (churchSpheres.find(([, list]) => list.some((n) => churchNr(chart, n) === nr.slice(0, 4)))?.[0] ?? null) : null)

export interface BodyBooks {
  result: SphereAmounts
  /** Entries nobody has put into a sphere. */
  open: { income: Cents; costs: Cents; count: number }
  /** All taxable businesses together: income with VAT, and the result with the flat profit from advertising (§ 64 Abs. 6 AO). */
  business: { income: Cents; profit: Cents }
  /** Income of a commercial business, or of what nobody has put into a sphere. */
  tradeIncome: Cents
  /** By month: income of the businesses with VAT, results. */
  months: Map<string, SphereAmounts & { income: Cents }>
  /** The books as if there were only these spheres; null stands for entries without one. */
  cut(f: BookFigures, spheres: (Sphere | null)[]): BookFigures
}
export function bodyBooks(db: Db, c: Client, years: FiscalYear[]): BodyBooks {
  const keys = keysOf(db, c.id)
  const result = noAmounts()
  const open = { income: 0, costs: 0, count: 0 }
  const business = { income: 0, profit: 0 }
  const accounts = new Map<string, SphereAmounts & { none: Cents; income: boolean }>()
  const months: BodyBooks['months'] = new Map()
  for (const fy of years) {
    const books = sphereBooks(db, c, fy)
    const view = limitView(db, c, fy, books).business
    business.income += view.income
    business.profit += view.profit
    for (const l of books.lines) {
      const row = accounts.get(l.account) ?? accounts.set(l.account, { ...noAmounts(), none: 0, income: l.income }).get(l.account)!
      const target = l.target ?? churchSphere(c.chart, l.account)
      if (target) {
        const parts = splitBySphere(l.amount, target, keys)
        const month = months.get(l.date.slice(0, 7)) ?? months.set(l.date.slice(0, 7), { ...noAmounts(), income: 0 }).get(l.date.slice(0, 7))!
        month.income += splitBySphere(l.gross, target, keys).geschaeft
        for (const s of sphereIds) {
          row[s] += parts[s]
          month[s] += parts[s]
          result[s] += parts[s]
        }
        continue
      }
      row.none += l.amount
      open.count++
      if (l.income) open.income += l.amount
      else open.costs -= l.amount
    }
  }
  const inside = (a: { nr: string; amount: Cents }, wanted: (Sphere | null)[]): Cents => {
    const row = accounts.get(a.nr)
    if (!row) return wanted.includes(null) ? a.amount : 0
    const all = row.none + sum(sphereIds.map((s) => row[s]))
    return all ? Math.round((a.amount * sum(wanted.map((s) => (s ? row[s] : row.none)))) / all) : 0
  }
  return {
    result, open, business, months,
    tradeIncome: sum([...accounts.values()].filter((a) => a.income).map((a) => a.zweck + a.geschaeft + a.none)),
    cut(f, wanted) {
      const one = (v: BookValue): BookValue => {
        const list = v.accounts.map((a) => ({ ...a, amount: inside(a, wanted) })).filter((a) => a.amount)
        return { amount: sum(list.map((a) => a.amount)), accounts: list }
      }
      const each = <K extends string>(values: Record<K, BookValue>) => Object.fromEntries(Object.entries<BookValue>(values).map(([k, v]) => [k, one(v)])) as Record<K, BookValue>
      const turnover = sum([...accounts.values()].filter((a) => a.income).map((a) => sum(wanted.map((s) => (s ? a[s] : a.none)))))
      return { ...f, taxAdjustments: 0, turnover, wages: 0, addBacks: each(f.addBacks), financing: each(f.financing), shares: each(f.shares), group: each(f.group), interest: each(f.interest), exempt: one(f.exempt) }
    },
  }
}

/** What a body will have by the end of the year: the booked months, then last year's or the average ones, like the forecast of the whole result. */
export function planBody(db: Db, c: Client, year: number, f: Pick<Forecast, 'until' | 'months' | 'method'>): { income: Cents; profit: Cents; ideal: Cents; assets: Cents } {
  const [now, last] = [bodyBooks(db, c, fiscalYearsOf(db, c.id, year)), f.method === 'lastYear' ? bodyBooks(db, c, fiscalYearsOf(db, c.id, year - 1)) : null]
  const booked = f.months.filter((m) => m <= f.until)
  const open = f.months.filter((m) => m > f.until)
  const whole = (of: Sphere | 'income'): Cents => {
    const soFar = sum(booked.map((m) => now.months.get(m)?.[of] ?? 0))
    return soFar + (last ? sum(open.map((m) => last.months.get(`${Number(m.slice(0, 4)) - 1}${m.slice(4)}`)?.[of] ?? 0)) : mulDiv(soFar, open.length, booked.length))
  }
  return { income: whole('income'), profit: whole('geschaeft') + now.business.profit - now.result.geschaeft, ideal: whole('ideell'), assets: whole('vermoegen') }
}

export interface BodyView {
  status: Status | null
  /** null: everything in the books counts. */
  books: BodyBooks | null
  /** Add-backs that belong to what is taxed. */
  forIncome(f: BookFigures): BookFigures
  /** Only the commercial business, § 2 Abs. 3 GewStG; nothing below the limit of § 64 Abs. 3 AO. */
  forTrade(f: BookFigures, untaxed: boolean): BookFigures
  /** Of a body that is not exempt: income without trade tax from its asset management, and whether there is any business at all. */
  withoutTrade: Cents
  noTrade: boolean
}
export function bodyView(db: Db, c: Client, years: FiscalYear[], status: Status | null): BodyView {
  const exempt = status === 'charity' || status === 'other'
  const books = years.length && (exempt || hasSpheres(c)) ? bodyBooks(db, c, years) : null
  const noTrade = !exempt && books !== null && !books.tradeIncome
  const cut = (spheres: (Sphere | null)[]) => (f: BookFigures) => (books ? books.cut(f, spheres) : f)
  return {
    status, books,
    forIncome: cut(exempt ? ['geschaeft'] : ['vermoegen', 'zweck', 'geschaeft', null]),
    forTrade: (f, untaxed) => cut(untaxed || noTrade ? [] : exempt ? ['geschaeft'] : ['zweck', 'geschaeft', null])(f),
    withoutTrade: !exempt && books ? books.result.vermoegen : 0,
    noTrade,
  }
}

const kinds: Partial<Record<Client['legalForm'], string>> = { eg: 'coop', verein: 'association', stiftung: 'foundation', bga: 'public' }
/** The group on the tax status of the corporation tax return, and what of the books counts because of it. */
export function putStatus(db: Db, c: Client, year: number, years: FiscalYear[], data: Data, list: Suggestions): BodyView & Pick<Standing, 'question'> {
  const put = (field: string, value: Value | undefined, source: string) => value !== null && value !== undefined && value !== 0 && (list[pathOf('legal', only, field)] = { value, source })
  const own = data.legal?.find((i) => i.id === only)?.values.status as Status | undefined
  const found = standingOf(db, c, year)
  const view = bodyView(db, c, years, own ?? found.status)
  put('body', kinds[c.legalForm] ?? 'company', 'Stammdaten')
  put('status', found.status, found.source)
  if (taxDuties[c.legalForm].bodyAllowance) put('association', true, 'Rechtsform')
  if (found.notice) for (const [field, value] of [['notice', found.notice.kind], ['noticeDate', found.notice.date], ['noticePeriod', found.notice.period]] as const) put(field, value, found.source)
  if (view.books) {
    const source = `Bereiche der Buchführung ${namesOf(years)}`
    put('businessIncome', view.books.business.income, source)
    put('businessProfit', view.books.business.profit, source)
    put('ideal', view.books.result.ideell, source)
  }
  return { ...view, question: own ? undefined : found.question }
}

type Add = (level: 'wrong' | 'check' | 'tip', topic: string, text: string) => void
/** What the group on the tax status should be asked about. */
export function statusHints(db: Db, c: Client, r: Reader, year: number, profit: Cents, add: Add): void {
  const legal = r.one('legal')
  const say = (level: 'wrong' | 'check' | 'tip', text: string) => add(level, 'ergebnis', text)
  const status = (legal.text('status') || null) as Status | null
  const body = legal.text('body')
  if (status === 'charity' && !legal.has('noticeDate')) say('check', 'Das Datum des Freistellungsbescheids fehlt. Ohne einen gültigen Bescheid ist die Befreiung nicht belegt.')
  if (status === 'charity' && !legal.has('businessIncome') && legal.money('businessProfit') > 0) say('check', 'Es gibt einen Überschuss der Geschäftsbetriebe, aber keine Einnahmen. Ob er steuerfrei bleibt, hängt von den Einnahmen mit Umsatzsteuer ab (§ 64 Abs. 3 AO).')
  if (status === 'other' && !legal.filled) say('check', 'Bitte das Ergebnis des steuerpflichtigen Teils eintragen, zum Beispiel aus einem wirtschaftlichen Geschäftsbetrieb.')
  const open = bodyView(db, c, fiscalYearsOf(db, c.id, year), status).books?.open
  // For an exempt body only income can carry it over the limit.
  if (open?.count && (open.income || !(status === 'charity' || status === 'other'))) {
    const what = `${open.count === 1 ? 'Eine Buchung steht' : `${open.count} Buchungen stehen`} in keinem Bereich: Einnahmen ${formatEuro(open.income)}, Ausgaben ${formatEuro(open.costs)}.`
    say('check', status === 'charity' || status === 'other' ? `${what} Sie zählen hier als steuerfrei. Zuordnen lassen sie sich im Branchenpaket „Verein und Gemeinnützigkeit“.` : `${what} Sie zählen hier als steuerpflichtig. Beiträge, Spenden und Ausgaben für den Satzungszweck gehören zum Ergebnis des ideellen Bereichs.`)
  }
  if (body === 'coop' && legal.money('refunds') && !legal.has('memberShare')) say('wrong', 'Für die Rückvergütung fehlt der Anteil der Umsätze mit Mitgliedern. Bis dahin ist sie nicht abgezogen (§ 22 Abs. 1 KStG).')
  if (body === 'public' && profit > 0) say('tip', 'Was von diesem Gewinn nicht in die Rücklagen geht, kostet 15 % Kapitalertragsteuer und den Solidaritätszuschlag darauf, die der Träger anmeldet (§ 20 Abs. 1 Nr. 10 Buchst. b, § 43a Abs. 1 Satz 1 Nr. 2 EStG). Das gilt bei Bilanz immer, sonst ab 30.000 € Gewinn oder 350.000 € Umsatz.')
}

/** The part of the corporation tax input that depends on the status. */
export function statusInput(r: Reader, year: number): Pick<KstInput, 'exempt' | 'ideal' | 'association' | 'farming' | 'refunds'> {
  const legal = r.one('legal')
  const [status, body] = [legal.text('status'), legal.text('body')]
  const exempt = status === 'charity' || status === 'other'
  return {
    exempt: exempt ? { law: status === 'charity' ? '§ 5 Abs. 1 Nr. 9 KStG' : '§ 5 Abs. 1 KStG', income: legal.money('businessIncome'), profit: legal.money('businessProfit'), limit: status === 'charity' ? businessLimit(year) : null } : undefined,
    ideal: !exempt && (body === 'association' || body === 'foundation') ? legal.money('ideal') : undefined,
    association: legal.flag('association'),
    farming: legal.flag('farming'),
    refunds: body === 'coop' && legal.money('refunds') ? { paid: legal.money('refunds'), share: legal.number('memberShare'), side: legal.money('sideProfit') } : undefined,
  }
}
