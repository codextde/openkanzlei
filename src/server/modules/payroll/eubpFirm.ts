import { endOfMonth, localDay } from '../../../core/dates.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { percentOf } from '../../../core/money.ts'
import { type EubpRecord, eubpStamp, type EubpValues } from '../../../core/payroll/eubpFormat.ts'
import { MINIJOB_CENTER, yearParams } from '../../../core/payroll/params.ts'
import { type Slip, svParts } from '../../../core/payroll/slip.ts'
import { statementSums } from '../../../core/payroll/svBuild.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { type Groups, monthGroups, statementCopy, statements, type Stored } from './authorities.ts'
import { nextMonth } from './run.ts'
import { levyRates, payrollSettings, ratesFor, settingsAt } from './settings.ts'

/** The employer in the wage file (euBP): name, address and levies over time, refund rates, and the contribution statements. */

/** What the pay slips say about the levies: the duty holds for a calendar year (§ 3 AAG), the refund rate for an insurer. */
export class Levies {
  readonly #years = new Map<string, { u1: boolean; u2: boolean; insolvency: boolean }>()
  readonly #rates = new Map<string, Map<string, number>>()
  readonly #settings
  constructor(client: Client) {
    this.#settings = payrollSettings(client)
  }
  add(s: Slip): void {
    const year = s.month.slice(0, 4)
    const known = this.#years.get(year) ?? { u1: false, u2: false, insolvency: false }
    const settings = settingsAt(this.#settings, s.month)
    // A fund of the trade takes the place of the insurers (§ 12 AAG); the duty is the same.
    const fund = s.lines.some((l) => l.nr === '5180') ? settings.levyFund : null
    const has = (branch: string) => s.sv.lines.some((l) => l.branch === branch)
    this.#years.set(year, { u1: known.u1 || has('u1') || Boolean(fund?.u1), u2: known.u2 || has('u2') || Boolean(fund?.u2), insolvency: known.insolvency || has('insolvenzgeld') })
    for (const p of svParts(s)) for (const l of p.lines) {
      if (l.branch !== 'u1' || !p.insurer) continue
      const rates = ratesFor({ personGroup: p.insurer === MINIJOB_CENTER ? '109' : '101', insurer: p.insurer }, s.month)
      const chosen = levyRates(settings, rates)
      // The rate the levy was worked out with: older settings were not kept.
      const best = rates?.u1.toSorted((a, b) => Math.abs(percentOf(l.basis, a.satz) - l.arbeitgeber) - Math.abs(percentOf(l.basis, b.satz) - l.arbeitgeber) || Number(b === chosen) - Number(a === chosen))[0]
      if (!best) continue
      const months = this.#rates.get(p.insurer) ?? new Map<string, number>()
      months.set(s.month, best.erstattung)
      this.#rates.set(p.insurer, months)
    }
  }
  /** KENNZUM and KENNZUI; a year without pay goes on like the one before. */
  duty(year: string): { kennzum: string; kennzui: string } {
    const near = [...this.#years.keys()].sort().filter((y) => y <= year).at(-1) ?? [...this.#years.keys()].sort()[0]
    const d = near ? this.#years.get(near)! : { u1: this.#settings.u1, u2: true, insolvency: this.#settings.insolvency }
    return { kennzum: d.u1 ? '2' : d.u2 ? '1' : '0', kennzui: d.insolvency ? '1' : '0' }
  }
  /** One record for each insurer: an entry when the rate changes, and one when the duty begins again (Anlage 5, 4.5). */
  records(mandant: string, first: string): EubpRecord[] {
    return [...this.#rates].map(([bbnrkk, months]) => {
      const list = [...months].sort(([a], [b]) => a.localeCompare(b))
      const entries = list.filter(([month, rate], i) => {
        const before = list[i - 1]
        const paused = before && Number(month.slice(0, 4)) - Number(before[0].slice(0, 4)) > 1 && !this.#years.get(String(Number(month.slice(0, 4)) - 1))?.u1
        return !before || before[1] !== rate || paused
      }).map(([month, erstsatz], i) => {
        const day = i === 0 && month.slice(0, 4) === first.slice(0, 4) ? first : `${month}-01`
        return { gltab: day, aenddat: dayStamp(day), erstsatz }
      })
      return { name: 'DSEK', values: { mandant, bbnrkk, ansatz: entries } }
    })
  }
}
/** Without a known time of the change its day stands there (Anlage 5, 4.4.2.2). */
const dayStamp = (day: string) => `${day.replaceAll('-', '')}000000000`

type FirmData = Pick<Client, 'name' | 'street' | 'zip' | 'city' | 'state' | 'taxNumber'>
const firmKeys = ['name', 'street', 'zip', 'city', 'state', 'taxNumber'] as const
const split = (text: string, size: number): string[] => [text.slice(0, size), text.slice(size, 2 * size), text.slice(2 * size, 3 * size)]

/** The employer as it was: one entry for the first day and each later change (Anlage 5, 4.4.2). Changes of the master data count from the day they were entered. */
export function firmRecord(db: Db, client: Client, mandant: string, span: { from: string; to: string }, levies: Levies): EubpRecord {
  const edits = db.all<{ at: string; data: string }>("SELECT at, data FROM auditLog WHERE entity = 'client' AND entityId = ? AND action = 'update' AND data IS NOT NULL ORDER BY id DESC", [String(client.id)])
    .map((r) => ({ at: r.at, before: (JSON.parse(r.data) as { before?: Partial<FirmData> }).before ?? {} })).filter((r) => firmKeys.some((k) => k in r.before))
  // From today back: before an edit the earlier values held.
  let state: FirmData = client
  const states: { day: string; at: string; data: FirmData }[] = []
  for (const e of edits) {
    states.unshift({ day: localDay(e.at), at: e.at, data: state })
    state = { ...state, ...Object.fromEntries(firmKeys.filter((k) => k in e.before).map((k) => [k, e.before[k]])) }
  }
  const at = (day: string) => states.findLast((s) => s.day <= day)
  const years = Array.from({ length: Number(span.to.slice(0, 4)) - Number(span.from.slice(0, 4)) + 1 }, (_, i) => String(Number(span.from.slice(0, 4)) + i))
  const days = [...new Set([span.from, ...states.map((s) => s.day).filter((d) => d > span.from && d <= span.to), ...years.slice(1).map((y) => `${y}-01-01`)])].sort()
  const entries = days.map((day): EubpValues => {
    const known = at(day)
    const f = known?.data ?? state
    const names = split(f.name, 30)
    return {
      gltab: day, aenddat: known && (day === span.from || known.day === day) ? eubpStamp(known.at) : dayStamp(day), namebb1: names[0], namebb2: names[1], namebb3: names[2], ldkz: 'D', plz: f.zip, ort: f.city, str: f.street,
      ...levies.duty(day.slice(0, 4)), bufanr: elsterTaxNumber(f.taxNumber, f.state)?.slice(0, 4), stnr: f.taxNumber,
    }
  })
  const same = ({ gltab: _, aenddat: __, ...rest }: EubpValues) => JSON.stringify(rest)
  return { name: 'DSAG', values: { mandant, anstag: entries.filter((v, i) => i === 0 || same(v) !== same(entries[i - 1]!)) } }
}

/** The same groups in the blocks for estimated and carried contributions. */
const blockField: Record<string, string> = { '1000': 'kv1', '3000': 'kv3', '0001': 'pv', '0100': 'rv1', ZBP: 'zbp', '0010': 'av1', '0300': 'rv3', '0050': 'inso', '0020': 'av2', U1: 'u1', U2: 'u2', '6000': 'kv6', '0500': 'rv5', St: 'beitr', '9000': 'kvf', PVF: 'pvf', ZBF: 'zbf' }
/** `always`: with zeros too. */
const block = (groups: Groups, end: string, always = false): EubpValues[] => (always || Object.values(groups).some(Boolean) ? [Object.fromEntries(Object.entries(always ? { ...Object.fromEntries(Object.keys(blockField).map((k) => [k, 0])), ...groups } : groups).map(([code, amount]): [string, number] => [`${blockField[code]}${end}`, amount]))] : [])

export function statementRecords(db: Db, client: Client, months: string[], mandant: string): { records: EubpRecord[]; open: number } {
  const lists = new Map<string, EubpValues[]>()
  const estimated = new Set(db.all<{ insurer: string; month: string }>('SELECT insurer, month FROM payStatements WHERE clientId = ? AND estimated = 1', [client.id]).map((r) => `${r.insurer} ${nextMonth(r.month)}`))
  const settings = payrollSettings(client)
  let open = 0
  for (const month of months) {
    const known = monthGroups(db, client, month)
    for (const s of statements(db, client, month, known)) {
      // After an estimate the statement is there even when nothing is due.
      const settles = estimated.has(`${s.insurer} ${month}`)
      if (s.payer || !/^\d{8}$/.test(s.insurer) || (!s.submittedAt && s.total === 0 && !settles)) continue
      if (!s.submittedAt) open++
      const stored = db.value<string>('SELECT groups FROM payStatements WHERE clientId = ? AND insurer = ? AND month = ?', [client.id, s.insurer, month])
      const parts = stored ? (JSON.parse(stored) as Stored) : statementCopy(db, client, month, s.insurer, known).groups
      const { amounts, zws, sum } = statementSums(s.groups)
      const p = yearParams(Number(month.slice(0, 4))).sv.kv
      const extra = s.insurer === MINIJOB_CENTER ? null : (ratesFor({ personGroup: '101', insurer: s.insurer }, month)?.supplement ?? 0)
      lists.set(s.insurer, [...(lists.get(s.insurer) ?? []), {
        keart: 0, keinsbn: settingsAt(settings, month).releasedOnly ? 1 : 0, zrbeg: `${month}-01`, zrend: endOfMonth(`${month}-01`), ...amounts, zws, sum, dsid: s.ticket,
        beitrsa: extra === null ? 0 : Math.round((p.allgemein + extra) * 100), beitrsh: extra === null ? 0 : Math.round((p.ermaessigt + extra) * 100), kennzuml: '0', stnr: client.taxNumber,
        // The difference to the estimate is named also when it is zero (Anlage 5, 4.6.3.13).
        dbsc: s.estimated && stored ? block(parts.own, 'schaetz') : [], dbrb: block(parts.carry, 'rest', settles),
      }])
    }
  }
  return { open, records: [...lists].map(([bbnrezu, anbnw]) => ({ name: 'DSBN', values: { mandant, bbnrezu, anbnw } })) }
}
