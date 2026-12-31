import { addMonths, formatDate, formatMonth, type IsoDate } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { type EmployeeRecord, weekHours } from '../../../core/payroll/record.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { payTypes } from '../../../core/payroll/requestKinds.ts'
import { isConversion, type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { inBranch } from '../../../core/payroll/sv.ts'
import { amounts, before, decimals, hundredths, monthOf, plain, transferPay } from './requestAmounts.ts'
import { choosePeriods, type Period, shortTimeOf, shortTimeSpan, TRANSFER, unknownBefore } from './requestMonths.ts'
import type { Fields, SheetInput, SheetTable } from './requestParts.ts'

/** Pay before a benefit, as the certificates of the EEL procedure want it (Verfahrensbeschreibung EEL, 3.5 to 3.8). */
const endCodes: Record<string, [number, string]> = { employer: [1, 'Kündigung des Arbeitgebers'], employee: [2, 'Kündigung des Arbeitnehmers'], limited: [3, 'befristet'], agreement: [4, 'Aufhebungsvertrag'] }
/** `permitted`: the authority has allowed the dismissal (§ 17 Abs. 2 MuSchG, § 18 BEEG). */
export function jobEnd(e: EmployeeRecord, given: string | null = null, permitted = false): { fields: Fields; values: FieldValues; gap: string | null } {
  const [code, words] = permitted && e.endReason === 'employer' ? [6, 'zulässige Auflösung'] : (endCodes[e.endReason ?? ''] ?? [5, 'Sonstiges'])
  // A limited contract has no day on which it was ended.
  const needed = Boolean(e.end) && code !== 3
  const day = given ?? e.endGiven
  return {
    fields: [['Beschäftigung endet zum', e.end && formatDate(e.end)], ['Grund des Endes', e.end && `${String(code).padStart(2, '0')} ${words}`], ['Gekündigt oder vereinbart am', needed && day && formatDate(day)]],
    values: e.end ? { 'ende-bv-zum': e.end, grundbeend: code, ...(needed && day ? { 'ende-bv-am': day } : {}) } : {},
    gap: needed && !day ? 'Tag der Kündigung oder des Aufhebungsvertrags' : null,
  }
}

/** Slips of twelve months up to a month, also those of an earlier job here. */
export const lastYear = (i: SheetInput, last: string): Slip[] =>
  [...i.person.earlier, ...[...i.person.known].map(([m, k]): [string, Slip] => [m, k.slip])].filter(([m]) => m > before(last, 12) && m <= last).map(([, s]) => s)
export const kids = (e: EmployeeRecord, day: IsoDate) => {
  const n = e.children.filter((c) => addMonths(c.birthDate, 300) > day).length
  return n > 1 ? Math.min(5, n) : null
}

/** What the program used before has paid, when the last twelve months reach back to it; `missing` until it is typed in. */
export function carriedPay(i: SheetInput, day: IsoDate): { once: Record<'kv' | 'rvAlv' | 'alv', Cents>; converted: Cents; missing: string | null } {
  const a = i.answers
  const typed = a.earlier === true
  const value = (key: string) => (typed ? Number(a[key] ?? 0) : 0)
  const first = unknownBefore(i, day)
  return {
    once: { kv: value('earlierOnceKv'), rvAlv: value('earlierOnceRv'), alv: value('earlierOnceAlv') }, converted: value('earlierConverted'),
    missing: first && !typed ? `Angaben aus dem früheren Lohnprogramm: Hier beginnt die Abrechnung erst mit ${first.slice(5)}/${first.slice(0, 4)}` : null,
  }
}

export interface PayBase {
  last: Slip | null
  /** The month certified, with which the figures of a year end. */
  month: string
  fields: Fields
  tables: SheetTable[]
  /** Blocks DBAE, DBZA, DBAW and DBTK, and what the DBAL says about short-time work. */
  blocks: FieldValues
  general: FieldValues
  surcharges: Cents[]
  gaps: string[]
  warnings: string[]
}
/** `office`: whose benefit it is. A Übergangsgeld needs the last period only (3.5.11). */
export function payBase(i: SheetInput, day: IsoDate, payType: string, office: 'health' | 'pension' = 'health'): PayBase {
  const chosen = choosePeriods(i, day, payType, office)
  const [hourly, all] = [payType === '1', chosen.periods]
  const own = all[0]?.month ?? null
  const agreed = payType === '2' && own ? amounts(i, own, { ...plain, agreed: true, paid: () => true }) : null
  const transfer = chosen.mark === TRANSFER || all[0]?.mark === TRANSFER
  const differs = agreed !== null && !transfer && all.map((p) => p.gross !== agreed.gross)
  const special = differs !== false && differs[0] === true
  const count = office === 'pension' || transfer ? 1 : payType === '2' && !(differs && differs.length === 3 && differs.every(Boolean)) ? 1 : 3
  const list = all.slice(0, count)
  const year = lastYear(i, chosen.last)
  const carried = carriedPay(i, day)
  const once = (key: 'kv' | 'rvAlv' | 'alv') => year.reduce((n, s) => n + inBranch(s.sv.once, key), carried.once[key])
  const converted = year.reduce((n, s) => n + sumLines(s.lines, (l) => isConversion(l) && l.sv === 'frei'), carried.converted)
  const week = weekHours(i.person.record(monthOf(day)))
  // Overtime only when there was some in all three periods; without weekly hours what was worked in each (3.6.3).
  const extra = (p: Period) => (week ? p.extra : p.hours)
  const regular = hourly && list.length === 3 && list.every((p) => extra(p) > 0)
  const used = hourly && !regular ? list.slice(0, 1) : list
  const short = chosen.mark || list.find((p) => p.mark)?.mark ? shortTimeSpan(i, day) : null
  const row = (label: string, cell: (p: Period) => string, shown = list) => [label, ...shown.map(cell)]
  const later = (n: number) => (list[n] && !hourly ? { [`eaz-beginn-${n + 1}`]: list[n].from, [`eaz-ende-${n + 1}`]: list[n].to, [`brutto-${n + 1}`]: list[n].gross, [`netto-${n + 1}`]: list[n].net } : {})
  const [first] = list
  // The certified month, or the last one with the benefit up to the day.
  const from = transfer && (all[0]?.mark === TRANSFER ? own : [...i.person.known].filter(([m, k]) => m <= monthOf(day) && shortTimeOf(k.slip) === TRANSFER).map(([m]) => m).sort().at(-1))
  const lost = from ? transferPay(i, from, all[0]?.share) : null
  return {
    last: chosen.slip, month: chosen.last,
    fields: [
      ['Kurzarbeit im Bemessungszeitraum', short ? 'Ja' : 'Nein'], ['Kurzarbeit von', short && formatDate(short.start)], ['Kurzarbeit bis', short?.end && formatDate(short.end)],
      ['Entgeltart', payType && `${payType} ${payTypes[payType as keyof typeof payTypes]}`], ['Wöchentliche Arbeitszeit', hourly && (week ? `${decimals(week)} Stunden` : 'nicht vereinbart')],
      ['Vereinbartes Brutto im Monat', special && euro(agreed!.gross)], ['Netto daraus', special && euro(agreed!.net)],
      ['Beitragsfrei umgewandelt in zwölf Monaten', euro(converted)],
      ['Einmalzahlungen in zwölf Monaten, Krankenversicherung', euro(once('kv'))], ['Einmalzahlungen in zwölf Monaten, Rentenversicherung', euro(once('rvAlv'))], ['Einmalzahlungen in zwölf Monaten, Arbeitslosenversicherung', euro(once('alv'))],
    ],
    tables: list.length ? [{
      title: 'Abgerechnete Zeiträume', columns: ['', ...list.map((_, n) => `Zeitraum ${n + 1}`)],
      rows: [
        row('Beginn', (p) => formatDate(p.from)), row('Ende', (p) => formatDate(p.to)),
        ...(transfer ? [] : [row('Laufendes SV-Brutto', (p) => euro(p.gross), hourly ? list.slice(0, 1) : list), row('Netto daraus', (p) => euro(p.net), hourly ? list.slice(0, 1) : list)]),
        ...(hourly ? [row('Bezahlte Stunden', (p) => decimals(p.hours), week ? list.slice(0, 1) : list), ...(week ? [row('Davon Mehrarbeit', (p) => decimals(p.extra))] : [])] : []),
        ...(list.some((p) => p.off) ? [row('Tage ohne Entgelt', (p) => String(p.off))] : []),
      ],
    }, ...(lost ? [{
      title: 'Transfer-Kurzarbeitergeld', columns: ['', formatMonth(lost.month)],
      rows: [
        ['Soll-Entgelt', euro(lost.target.gross)], ['Netto-Soll', euro(lost.target.net)], ['Ausgezahltes Transfer-Kurzarbeitergeld', euro(lost.benefit)],
        ['Ist-Entgelt', euro(lost.actual.gross)], ['Netto-Ist', euro(lost.actual.net)], ['Beitragsfreier Zuschuss des Arbeitgebers', euro(lost.topUp)],
      ],
    }] : [])] : [],
    blocks: {
      DBAE: [{
        ...(first ? { 'eaz-beginn-1': first.from, 'eaz-ende-1': first.to, ...(transfer ? {} : { 'brutto-1': first.gross, 'netto-1': first.net }) } : {}), entgart: payType, umgewae: converted,
        ...(special ? { bruttoae: agreed!.gross, nettoae: agreed!.net } : {}), ...later(1), ...later(2), ezkv: once('kv'), ezrv: once('rvAlv'), ezalv: once('alv'),
      }],
      ...(hourly && first ? { DBZA: [{
        'anzahl-std': hundredths(first.hours), 'reg-az': hundredths(week),
        ...(regular ? Object.fromEntries(list.flatMap((p, n) => [...(n ? [[`azbeginn-${n + 1}`, p.from], [`azende-${n + 1}`, p.to]] : []), [`mazr-${n + 1}`, hundredths(extra(p))]])) : {}),
      }] } : {}),
      ...(used.some((p) => p.off) ? { DBAW: [Object.fromEntries(used.map((p, n) => [`tage-${n + 1}`, p.off]))] } : {}),
      ...(lost ? { DBTK: [{ 'brutto-soll': lost.target.gross, 'netto-soll': lost.target.net, 'transfer-kug': lost.benefit, 'brutto-ist': lost.actual.gross, 'netto-ist': lost.actual.net, 'auf-stockungs-betrag': lost.topUp }] } : {}),
    },
    general: short ? { 'mm-kug': short.mark, ...(short.end ? { 'kug-beginn': short.start, 'kug-ende': short.end } : {}) } : {},
    surcharges: used.map((p) => p.surcharges),
    gaps: [
      ...chosen.gaps, ...(carried.missing ? [carried.missing] : []), ...(short && !short.end ? ['Kurzarbeit mit Beginn und Ende unter „Kurzarbeit“'] : []), ...(transfer && first && !lost ? ['Abrechnung des Monats mit Transfer-Kurzarbeitergeld'] : []),
      // The record of hourly pay asks for hours that were worked.
      ...(transfer && hourly && first && !first.hours ? [`Entgeltart „${payTypes[2]}“: Beim Stundenlohn verlangt die Datei gearbeitete Stunden, hier sind alle ausgefallen`] : []),
      // The program used before knows the other periods.
      ...(!carried.missing && unknownBefore(i, day) && first && list.length < count && (payType === '3' || (hourly && (!week || list.every((p) => p.extra > 0)))) ? [`Zeiträume vor dem ${formatDate(list.at(-1)!.from)} aus dem früheren Lohnprogramm`] : []),
    ],
    warnings: chosen.warnings,
  }
}
