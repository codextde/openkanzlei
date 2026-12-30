import { formatDate, formatMonth, startOfMonth, today, year } from '../../../../core/dates.ts'
import type { Check } from '../../../../core/industry/types.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { monthsOf, previousYear } from '../../reports/data.ts'
import { careAnnex } from './careAnnex.ts'
import { careMonths, dutyOf, pbvStatements } from './care.ts'
import { prescriptions } from './pharmacy.ts'
import { healthSettings } from './settings.ts'
import { vatView } from './vat.ts'
import { incomeOverview } from './income.ts'

const list = (months: string[]) => (months.length > 3 ? `${months.length} Monate, zuerst ${formatMonth(months[0]!)}` : months.map((m) => formatMonth(m)).join(', '))

export function checks(db: Db, c: Client, fy: FiscalYear): Check[] {
  const { house, small } = healthSettings(db, c)
  const tab = 'auswertung'
  const result: Check[] = []
  const over = monthsOf(fy).filter((m) => m < startOfMonth(today()).slice(0, 7))
  const active = over.filter((m) => db.value('SELECT 1 FROM postings WHERE clientId = ? AND substr(date, 1, 7) = ? AND phase <> \'open\' LIMIT 1', [c.id, m]))
  if (house === 'pflege') {
    const known = new Set(careMonths(db, c.id, fy.start, fy.end).map((m) => m.month))
    const missing = active.filter((m) => !known.has(m))
    if (missing.length) result.push({ id: 'days', tone: 'warn', tab, title: 'Belegungstage fehlen', text: list(missing) })
    const duty = dutyOf(db, c, fy)
    if (!duty) result.push({ id: 'pbv', tone: 'warn', tab, title: 'Größe der Einrichtung fehlt', text: 'Plätze oder Vollzeitkräfte entscheiden, ob die Pflege-Buchführungsverordnung gilt.' })
    else if (duty.duty === null) result.push({ id: 'pbvTurnover', tone: 'warn', tab, title: 'Umsatz des Vorjahres fehlt', text: 'Er entscheidet, ob die Pflege-Buchführungsverordnung gilt (§ 9 Abs. 1 PBV). Tragen Sie ihn unter „Pflegeeinrichtung“ ein.' })
    if (duty?.duty === 'free') return result
    // A short first year may start on any day.
    if (!fy.end.endsWith('-12-31') || (!fy.start.endsWith('-01-01') && previousYear(db, fy))) result.push({ id: 'pbvYear', tone: 'bad', tab, title: 'Geschäftsjahr ist nicht das Kalenderjahr', text: `Für Pflegeeinrichtungen gilt das Kalenderjahr (§ 2 PBV). Hier läuft es vom ${formatDate(fy.start)} bis ${formatDate(fy.end)}.` })
    const annex = careAnnex(db, c, fy, fy.end)
    if (annex.reduced.length) result.push({ id: 'pbvReduced', tone: 'bad', tab, title: 'Zuschüsse von den Anschaffungskosten abgezogen', text: `${formatEuro(sum(annex.reduced.map((g) => g.amount)))}. In der Pflege steht die Anlage mit dem vollen Wert und der Zuschuss als Sonderposten (§ 5 Abs. 2 PBV).` })
    const { unassigned } = pbvStatements(db, c, fy, fy.end)
    if (unassigned.length) result.push({ id: 'pbvOpen', tone: 'bad', tab, title: `${unassigned.length === 1 ? 'Ein Konto' : `${unassigned.length} Konten`} ohne Platz in den PBV-Anlagen`, text: unassigned.slice(0, 4).map((u) => `${u.nr} ${u.name}`).join(', ') })
    return result
  }
  if (house === 'apotheke') {
    const rows = prescriptions(db, c.id, fy.start, fy.end)
    const missing = active.filter((m) => !rows.some((r) => r.month === m))
    if (missing.length) result.push({ id: 'prescriptions', tone: 'warn', tab, title: 'Rezeptabrechnung fehlt', text: list(missing) })
    const unbooked = rows.filter((r) => r.booked.length === 0 && r.month < startOfMonth(today()).slice(0, 7))
    if (unbooked.length) result.push({ id: 'discount', tone: 'warn', tab, title: 'Kassenabschlag noch nicht gebucht', text: list(unbooked.map((r) => r.month).sort()) })
    return result
  }
  const income = incomeOverview(db, c, fy, fy.start, fy.end)
  if (income.open.count) result.push({ id: 'income', tone: 'warn', tab, title: `${income.open.count === 1 ? 'Eine Einnahme' : `${income.open.count} Einnahmen`} ohne Zuordnung`, text: `Zusammen ${formatEuro(income.open.amount)}.` })
  const vat = vatView(db, c, year(fy.end))
  if (small && vat.current > 0 && !vat.olderLaw) {
    if (vat.crossedOn) result.push({ id: 'small', tone: 'bad', tab, title: `Kleinunternehmergrenze am ${formatDate(vat.crossedOn)} überschritten`, text: `Ab diesem Umsatz fällt Umsatzsteuer an. Grenze: ${formatEuro(vat.currentLimit)}.` })
    else if (vat.exempt === false) result.push({ id: 'small', tone: 'bad', tab, title: 'Kleinunternehmerregelung gilt nicht', text: `Der steuerpflichtige Umsatz des Vorjahres lag über ${formatEuro(vat.previousLimit)}.` })
    else if (vat.exempt === null) result.push({ id: 'small', tone: 'warn', tab, title: 'Steuerpflichtiger Umsatz des Vorjahres fehlt', text: 'Ohne ihn lässt sich die Kleinunternehmerregelung nicht prüfen.' })
    else if (!vat.nextYear) result.push({ id: 'smallNext', tone: 'warn', tab, title: 'Im nächsten Jahr kein Kleinunternehmer mehr', text: `Der steuerpflichtige Umsatz liegt über ${formatEuro(vat.previousLimit)}.` })
  }
  if (vat.withoutTax.length) result.push({ id: 'vat', tone: 'bad', tab, title: 'Steuerpflichtige Leistungen ohne Umsatzsteuer gebucht', text: `${vat.withoutTax.length === 1 ? 'Eine Buchung' : `${vat.withoutTax.length} Buchungen`}, zusammen ${formatEuro(sum(vat.withoutTax.map((l) => l.amount)))}.` })
  return result
}
