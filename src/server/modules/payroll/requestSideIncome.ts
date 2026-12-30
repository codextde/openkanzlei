import { addDays, endOfMonth, formatDate, formatMonth, type IsoDate, weekday } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { agencyPay } from '../../../core/payroll/agencyPay.ts'
import { isMini } from '../../../core/payroll/jobs.ts'
import { monthDays } from '../../../core/payroll/month.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { flag, hoursOn } from './agencyParts.ts'
import { amounts, decimals, hundredths, plain } from './requestAmounts.ts'
import type { Part, SheetInput } from './requestParts.ts'

/** Nebeneinkommen beside unemployment benefit (DSNE), Verfahrensbeschreibung BEA 4.6. */

/** Weeks from Monday to Sunday, cut to the month (DBNB). */
export function weeksOf(month: string): { from: IsoDate; to: IsoDate }[] {
  const list: { from: IsoDate; to: IsoDate }[] = []
  const last = endOfMonth(`${month}-01`)
  for (let d = `${month}-01`; d <= last; ) {
    const sunday = addDays(d, 7 - weekday(d))
    list.push({ from: d, to: sunday < last ? sunday : last })
    d = addDays(sunday, 1)
  }
  return list
}
export function sideIncome(i: SheetInput): Part {
  const month = i.start.slice(0, 7)
  const e = i.person.record(month)
  const slip = i.person.known.get(month)?.slip
  const a = i.answers
  const mini = isMini(e) || e.personGroup === '110'
  const counted = slip && !mini ? agencyPay(slip) : null
  const lawful = slip?.net ?? 0
  const regular = slip ? amounts(i, month, plain).net : 0
  const once: Cents = slip && slip.lines.some((l) => l.sv === 'einmal') ? lawful - regular : 0
  // The base of the pension insurance counts, up to its ceiling.
  const gross = { regular: counted?.regular ?? 0, once: counted?.once ?? 0 }
  const net = { regular: once ? regular : lawful, once }
  const days = monthDays(e, month, i.absences)
  const free = (d: IsoDate) => i.absences.some((x) => x.start <= d && x.end >= d && x.kind !== 'training')
  const worked = weeksOf(month).map((w, n) => {
    const entered = a[`week${n + 1}`]
    return entered === null || entered === undefined || entered === '' ? days.workDates.filter((d) => d >= w.from && d <= w.to && !free(d)).reduce((s, d) => s + e.week[weekday(d) - 1]!, 0) : Number(entered)
  })
  const record: FieldValues = {
    avbeg: e.start,
    DBNE: [{
      avend: e.end, monatbeg: days.from, monatend: days.to, mifa: flag(a.helper), svbreglf: gross.regular, svbrege: gross.once, ...(once ? { svbregebeg: a.onceFrom ? String(a.onceFrom) : null, svbregeend: a.onceTo ? String(a.onceTo) : null } : {}),
      nettolfd: net.regular, nettoeinmal: net.once, azwoech: hundredths(hoursOn(e, days.to).hours), ttaufent: a.voluntary === true ? 1 : 0, bvunfort: flag(a.same), bvunfortu: flag(a.low === true && a.same !== true),
    }],
    DBSA: [{ bygra: e.contributionGroup, ttsc: e.activityKey }],
    DBNB: [Object.fromEntries(Array.from({ length: 6 }, (_, n) => [`stu${n + 1}kw`, hundredths(worked[n] ?? 0)]))],
  }
  return {
    until: 'Sofort nach der Abrechnung des Monats', record,
    fields: [
      ['Beginn des Arbeitsverhältnisses', formatDate(e.start)], ['Ende des Arbeitsverhältnisses', e.end && formatDate(e.end)], ['Zeitraum', `${formatDate(days.from)} bis ${formatDate(days.to)}`],
      ['Laufendes SV-Brutto', mini ? 'nicht anzugeben, geringfügig beschäftigt' : euro(gross.regular)], ['Einmaliges SV-Brutto', gross.once ? euro(gross.once) : null], ['Laufendes Netto', euro(net.regular)], ['Einmaliges Netto', net.once ? euro(net.once) : null],
      ['Einmalzahlung für', once > 0 && a.onceFrom && a.onceTo && `${formatDate(String(a.onceFrom))} bis ${formatDate(String(a.onceTo))}`], ['Wöchentliche Arbeitszeit', `${decimals(hoursOn(e, days.to).hours)} Stunden`], ['Beitragsgruppe', e.contributionGroup], ['Tätigkeitsschlüssel', e.activityKey],
      ['Entgelt und Stunden bleiben gleich', a.same === true ? 'Ja' : 'Nein'], ['Künftig höchstens 165 € und unter 15 Stunden', a.low === true && a.same !== true ? 'Ja' : 'Nein'], ['Ehrenamt', a.voluntary === true ? 'Ja' : 'Nein'], ['Mithelfender Familienangehöriger', a.helper === true ? 'Ja' : 'Nein'],
    ],
    tables: [{ title: 'Tatsächliche Arbeitszeit', columns: ['Woche', 'Stunden'], rows: weeksOf(month).map((w, n) => [`${formatDate(w.from)} bis ${formatDate(w.to)}`, decimals(worked[n]!)]) }],
    gaps: [...(slip ? [] : [`Festgeschriebene Abrechnung ${formatMonth(month)}`]), ...(once > 0 && !(a.onceFrom && a.onceTo) ? ['Zeitraum der Einmalzahlung'] : []), ...(e.activityKey ? [] : ['Tätigkeitsschlüssel'])],
  }
}
