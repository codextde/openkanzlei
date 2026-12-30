import { addMonths, endOfMonth, formatDate, type IsoDate } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { certifiedNet } from '../../../core/payroll/calculate.ts'
import { monthDays } from '../../../core/payroll/month.ts'
import { type EmployeeRecord, weekHours } from '../../../core/payroll/record.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { payTypes } from '../../../core/payroll/requestKinds.ts'
import { isConversion, type PayLine, type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { inBranch } from '../../../core/payroll/sv.ts'
import type { Fiction } from './compute.ts'
import type { Fields, SheetInput, SheetTable } from './requestParts.ts'

/** Pay before a benefit, as the certificates of the EEL procedure want it (Verfahrensbeschreibung EEL, 3.5 to 3.8). */
export const decimals = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
export const monthOf = (d: IsoDate) => d.slice(0, 7)
export const before = (month: string, n: number) => monthOf(addMonths(`${month}-01`, -n))
/** Hundredths, as hours stand in the records. */
export const hundredths = (n: number) => Math.round(n * 100)

const endCodes: Record<string, [number, string]> = { employer: [1, 'Kündigung des Arbeitgebers'], employee: [2, 'Kündigung des Arbeitnehmers'], limited: [3, 'befristet'], agreement: [4, 'Aufhebungsvertrag'] }
export function jobEnd(e: EmployeeRecord, given: string | null = null): { fields: Fields; values: FieldValues; gap: string | null } {
  const [code, words] = endCodes[e.endReason ?? ''] ?? [5, 'Sonstiges']
  // A limited contract has no day on which it was ended.
  const needed = Boolean(e.end) && code !== 3
  return {
    fields: [['Beschäftigung endet zum', e.end && formatDate(e.end)], ['Grund des Endes', e.end && `${String(code).padStart(2, '0')} ${words}`], ['Gekündigt oder vereinbart am', needed && given && formatDate(given)]],
    values: e.end ? { 'ende-bv-zum': e.end, grundbeend: code, ...(needed && given ? { 'ende-bv-am': given } : {}) } : {},
    gap: needed && !given ? 'Tag der Kündigung oder des Aufhebungsvertrags' : null,
  }
}

/** Regular contributable pay: no one-time pay, no tax-free additions. */
const regular = (l: PayLine) => (l.kind === 'earning' || l.kind === 'benefit') && (l.sv === 'laufend' || l.sv === 'pauschal')
/** Without one-time pay, conversion and the Übergangsbereich (3.5.5 and 3.5.6). */
export const plain: Fiction = { lines: regular, ordinary: true }
export const withConversion = (l: PayLine) => regular(l) || isConversion(l)
export function amounts(i: SheetInput, month: string, other: Fiction): { gross: Cents; net: Cents } {
  const slip = i.person.slip(month, 0, other)
  const winter = sumLines(i.person.known.get(month)?.slip.lines ?? [], (l) => l.nr === '5220')
  return { gross: slip.sv.regular, net: certifiedNet(i.person.record(month), slip) - winter }
}
/** Surcharges for nights, Sundays and holidays free of tax and contributions: the accident insurance counts them (3.10.4). */
export const surcharges = (l: PayLine) => /^12(00|01|10|20|21)$/.test(l.nr) && l.tax === 'frei' && l.sv === 'frei'
const shortTime = (s: Slip | undefined) => Boolean(s?.lines.some((l) => l.shortTime))

/** Locked months with regular pay before a day, newest first. */
const settled = (i: SheetInput, day: IsoDate): [string, Slip][] =>
  [...i.person.known].filter(([m, k]) => m < monthOf(day) && k.slip.sv.regular > 0).sort(([a], [b]) => b.localeCompare(a)).map(([m, k]) => [m, k.slip])
export const lastYear = (i: SheetInput, day = i.start): Slip[] => [...i.person.known].filter(([m]) => m >= before(monthOf(day), 12) && m < monthOf(day)).map(([, k]) => k.slip)
export const kids = (e: EmployeeRecord, day: IsoDate) => {
  const n = e.children.filter((c) => addMonths(c.birthDate, 300) > day).length
  return n > 1 ? Math.min(5, n) : null
}

export interface PayBase {
  last: Slip | null
  fields: Fields
  tables: SheetTable[]
  /** Blocks DBAE, DBZA and DBAW, and what the DBAL says about short-time work. */
  blocks: FieldValues
  general: FieldValues
  surcharges: Cents[]
  gaps: string[]
}
/** `office`: whose benefit it is; the pension insurance and the employment agency skip months with short-time work (3.5.3). */
export function payBase(i: SheetInput, day: IsoDate, payType: string, office: 'health' | 'pension' = 'health'): PayBase {
  const all = settled(i, day)
  const during = shortTime(i.person.known.get(monthOf(day))?.slip) || (!i.person.known.has(monthOf(day)) && shortTime(all[0]?.[1]))
  const skip = during || (office === 'pension' && payType !== '1' && shortTime(all[0]?.[1]))
  const usable = skip ? all.filter(([, s]) => !shortTime(s)) : all
  const last3 = (usable.length ? usable : all).slice(0, 3)
  const short = during || last3.some(([, s]) => shortTime(s)) || shortTime(all[0]?.[1])
  const agreed = payType === '2' && last3[0] ? amounts(i, last3[0][0], { ...plain, agreed: true, paid: () => true }) : null
  const pay = last3.map(([m]) => amounts(i, m, plain))
  const differs = agreed !== null && pay.map((p) => p.gross !== agreed.gross)
  const months = last3.slice(0, payType === '2' && !(differs && differs.length === 3 && differs.every(Boolean)) ? 1 : 3)
  const special = differs !== false && differs[0] === true
  const year = lastYear(i, day)
  const once = (key: 'kv' | 'rvAlv' | 'alv') => year.reduce((n, s) => n + inBranch(s.sv.once, key), 0)
  const converted = year.reduce((n, s) => n + sumLines(s.lines, (l) => isConversion(l) && l.sv === 'frei'), 0)
  const hourly = payType === '1'
  const work = months.map(([, s]) => {
    const own = (test: (l: PayLine) => boolean) => s.lines.reduce((n, l) => (l.kind === 'earning' && l.unit === 'hour' && l.percent === 100 && test(l) ? n + (l.quantity ?? 0) : n), 0)
    return { all: own(() => true), extra: own((l) => l.nr === '1100') }
  })
  const off = months.map(([m]) => monthDays(i.person.record(m), m, i.absences).unpaidDays)
  const span = months.map(([, s]) => ({ from: s.days.from, to: s.days.to }))
  const paid = hourly ? 1 : months.length
  const row = (label: string, cell: (n: number) => string, count = months.length) => [label, ...months.map((_, n) => (n < count ? cell(n) : ''))]
  const later = (n: number) => (span[n] && !hourly ? { [`eaz-beginn-${n + 1}`]: span[n].from, [`eaz-ende-${n + 1}`]: span[n].to, [`brutto-${n + 1}`]: pay[n]!.gross, [`netto-${n + 1}`]: pay[n]!.net } : {})
  // Of hourly paid people only earlier months with overtime are reported (3.6.4).
  const used = months.map((_, n) => n).filter((n) => n === 0 || !hourly || work[n]!.extra > 0)
  const extra = used.slice(1).map((n, k) => ({ [`azbeginn-${k + 2}`]: span[n]!.from, [`azende-${k + 2}`]: span[n]!.to, [`mazr-${k + 2}`]: hundredths(work[n]!.extra) }))
  const period = short ? i.person.shared.db.one<{ kind: string; start: string; end: string | null }>('SELECT kind, start, "end" FROM payShortTime WHERE clientId = ? AND start <= ? ORDER BY start DESC LIMIT 1', [i.client.id, day]) : null
  const until = period && (period.end ?? endOfMonth(addMonths(period.start, 11)))
  const week = weekHours(i.person.record(monthOf(day)))
  return {
    last: last3[0]?.[1] ?? null,
    fields: [
      ['Kurzarbeit im Bemessungszeitraum', short ? 'Ja' : 'Nein'], ['Kurzarbeit von', period && formatDate(period.start)], ['Kurzarbeit bis', until && formatDate(until)],
      ['Entgeltart', payType && `${payType} ${payTypes[payType as keyof typeof payTypes]}`], ['Wöchentliche Arbeitszeit', hourly && `${decimals(week)} Stunden`],
      ['Vereinbartes Brutto im Monat', special && euro(agreed!.gross)], ['Netto daraus', special && euro(agreed!.net)],
      ['Beitragsfrei umgewandelt in zwölf Monaten', euro(converted)],
      ['Einmalzahlungen in zwölf Monaten, Krankenversicherung', euro(once('kv'))], ['Einmalzahlungen in zwölf Monaten, Rentenversicherung', euro(once('rvAlv'))], ['Einmalzahlungen in zwölf Monaten, Arbeitslosenversicherung', euro(once('alv'))],
    ],
    tables: months.length ? [{
      title: 'Abgerechnete Zeiträume', columns: ['', ...months.map((_, n) => `Zeitraum ${n + 1}`)],
      rows: [
        row('Beginn', (n) => formatDate(span[n]!.from)), row('Ende', (n) => formatDate(span[n]!.to)),
        row('Laufendes SV-Brutto', (n) => euro(pay[n]!.gross), paid).slice(0, paid + 1), row('Netto daraus', (n) => euro(pay[n]!.net), paid).slice(0, paid + 1),
        ...(hourly ? [row('Bezahlte Stunden', (n) => decimals(work[n]!.all), 1), row('Davon Mehrarbeit', (n) => decimals(work[n]!.extra))] : []),
        ...(off.some(Boolean) ? [row('Tage ohne Entgelt', (n) => String(off[n]))] : []),
      ],
    }] : [],
    blocks: {
      DBAE: [{
        ...(span[0] ? { 'eaz-beginn-1': span[0].from, 'eaz-ende-1': span[0].to, 'brutto-1': pay[0]!.gross, 'netto-1': pay[0]!.net } : {}), entgart: payType, umgewae: converted,
        ...(special ? { bruttoae: agreed!.gross, nettoae: agreed!.net } : {}), ...later(1), ...later(2), ezkv: once('kv'), ezrv: once('rvAlv'), ezalv: once('alv'),
      }],
      ...(hourly && work[0] ? { DBZA: [{ 'anzahl-std': hundredths(work[0].all), 'reg-az': hundredths(week), 'mazr-1': hundredths(work[0].extra), ...Object.assign({}, ...extra) }] } : {}),
      ...(used.some((n) => off[n]) ? { DBAW: [Object.fromEntries(used.map((n, k) => [`tage-${k + 1}`, off[n]!]))] } : {}),
    },
    general: short ? { 'mm-kug': period?.kind === 'seasonal' ? 2 : 1, ...(period ? { 'kug-beginn': period.start, 'kug-ende': until! } : {}) } : {},
    surcharges: used.map((n) => sumLines(months[n]![1].lines, surcharges)),
    gaps: [!last3.length && 'Abgerechneter Monat vor diesem Tag', short && !period && 'Kurzarbeit mit Beginn und Ende unter „Kurzarbeit“'].filter((x) => typeof x === 'string'),
  }
}
