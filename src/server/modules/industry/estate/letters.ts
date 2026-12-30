import type { Content, TableCell } from 'pdfmake/interfaces'
import { addDays, addMonths, diffDays, formatDate, year } from '../../../../core/dates.ts'
import { type CostKey, costKeys } from '../../../../core/industry/estate/costs.ts'
import { estateRate } from '../../../../core/industry/estate/rates.ts'
import type { LineResult } from '../../../../core/industry/estate/statement.ts'
import { formatCents, formatEuro, percentOf, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import { ink, letterPdf, moneyCell, plainTable } from '../../../pdf.ts'
import { getPartner, sellerOf } from '../../invoicing/docs.ts'
import type { LoadedStatement, Party } from './statements.ts'

const n = (value: number, digits = 2) => value.toLocaleString('de-DE', { maximumFractionDigits: digits })
const units: Partial<Record<CostKey, string>> = { water: 'm³', hotWater: 'm³', heat: 'kWh' }
const paragraph = (text: string, top = 8): Content => ({ text, margin: [0, top, 0, 0] })
/** Never split over two pages. */
const together = (...stack: Content[]): Content => ({ stack, unbreakable: true })
const heading = (text: string): Content => ({ text, bold: true, margin: [0, 14, 0, 4] })

/** How a line was split, in words a tenant can check: own part of the whole. */
function basis(l: LineResult, s: LoadedStatement, k: number): string {
  const p = s.parties[k]!
  const days = diffDays(p.from, p.to) + 1
  const whole = diffDays(s.from, s.to) + 1
  const time = days === whole ? '' : `, ${days} von ${whole} Tagen`
  const unit = s.settled.occupancies
  if (l.key === 'direct') return `nur Ihre Einheit${time}`
  if (l.areaOnly || !units[l.key]) {
    if (l.key === 'persons') return `${n(sum(l.parts))} Personentage, davon ${n(l.parts[k]!)}`
    if (l.key === 'units') return `${new Set(unit.map((o) => o.unitId)).size} Einheiten${time}`
    if (l.areaOnly || l.key === 'area') return `${n(s.areas[p.unitId]!)} von ${n(sum(Object.values(s.areas)))} m²${time}`
    return `${costKeys[l.key]}, ${n((l.parts[k]! * 100 * whole) / (sum(l.parts) * days), 3)} %${time}`
  }
  const share = l.key === 'water' ? '' : `${n(s.object.heatShare)} % nach Verbrauch: `
  return `${share}${n(l.parts[k]!)} von ${n(sum(l.parts))} ${units[l.key]}${l.estimated.includes(p.unitId) ? ' (geschätzt)' : l.noInterim.includes(p.unitId) ? ' (ohne Zwischenablesung)' : ''}`
}

function costTable(s: LoadedStatement, k: number): Content {
  const p = s.parties[k]!
  const head = ['Kostenart', 'Kosten des Hauses', 'Verteilung', 'Ihr Anteil'].map((text, i): TableCell => ({ text, style: 'th', ...(i % 2 ? { alignment: 'right' as const } : {}) }))
  const lines = s.settled.lines.filter((l) => l.amount !== 0)
  return {
    fontSize: 8.5,
    table: {
      headerRows: 1, dontBreakRows: true, widths: ['*', 'auto', 170, 'auto'],
      body: [
        head,
        ...lines.map((l) => [{ text: l.text }, moneyCell(l.amount - l.landlordCut), { text: basis(l, s, k), color: ink.muted, fontSize: 8 }, moneyCell(l.shares[k]!)]),
        [{ text: 'Summe', bold: true }, moneyCell(sum(lines.map((l) => l.amount - l.landlordCut)), { bold: true }), '', moneyCell(p.total, { bold: true })],
      ],
    },
    layout: plainTable,
  }
}

/** Annual statement for one tenant (§ 556 Abs. 3 BGB) or one owner (§ 28 Abs. 2 WEG). */
export function statementLetter(db: Db, c: Client, s: LoadedStatement, p: Party, o: { date: string; termDays: number; late: boolean }): Promise<Uint8Array> {
  const k = s.parties.findIndex((x) => x.unitId === p.unitId && x.from === p.from)
  const weg = s.object.kind === 'weg'
  const partner = getPartner(db, c.id, p.partnerId!)
  const { name, street, zip, city, email, phone } = sellerOf(c)
  const y = year(s.to)
  const owes = p.balance > 0
  const waived = owes && o.late
  const row = (label: string, amount: number, bold = false): TableCell[] => [{ text: label, bold }, moneyCell(amount, { bold })]
  const { co2 } = s.settled
  const fuel = s.settled.lines.find((l) => l.landlordCut > 0) ?? (co2 ? s.settled.lines.find((l) => l.key === 'heat') : undefined)
  const labour = [...(p.services ? [row('Haushaltsnahe Dienstleistungen, § 35a Abs. 2 EStG', p.services)] : []), ...(p.craftsmen ? [row('Handwerkerleistungen, § 35a Abs. 3 EStG', p.craftsmen)] : [])]
  const result = p.balance === 0 ? 'Die Vorauszahlungen decken Ihre Kosten genau.' : waived
    ? `Die Kosten liegen ${formatEuro(p.balance)} über den Vorauszahlungen. Weil diese Abrechnung nach dem ${formatDate(s.deadline)} kommt, müssen Sie den Betrag nicht nachzahlen (§ 556 Abs. 3 Satz 3 BGB).`
    : owes ? `Bitte überweisen Sie ${formatEuro(p.balance)} bis zum ${formatDate(addDays(o.date, o.termDays))}. Haben wir ein SEPA-Mandat von Ihnen, ziehen wir den Betrag ein.` : `Sie bekommen ${formatEuro(-p.balance)} zurück. Wir überweisen den Betrag bis zum ${formatDate(addDays(o.date, o.termDays))}.`
  const content: Content[] = [
    { text: `Guten Tag ${partner.name},\n\n${weg ? `die Jahresabrechnung ${y} für Ihre Einheit ${p.unit} liegt vor.` : `hier ist die Abrechnung der Betriebskosten für Ihre Wohnung ${p.unit}, ${s.object.name}, vom ${formatDate(p.from)} bis ${formatDate(p.to)}.`}`, margin: [0, 0, 0, 8] },
    costTable(s, k),
    heading('Ergebnis'),
    { table: { widths: ['*', 90], body: [row('Ihr Anteil an den Kosten', p.total), row(weg ? 'Beschlossene Vorschüsse auf die Kosten' : 'Ihre Vorauszahlungen', -p.advances), row(owes ? 'Nachzahlung' : 'Guthaben', Math.abs(p.balance), true)] }, layout: plainTable },
    paragraph(weg && owes ? `${result} Fällig wird der Betrag erst mit dem Beschluss der Eigentümer (§ 28 Abs. 2 WEG).` : result),
  ]
  if (co2 && fuel && !weg) {
    content.push(together(
      heading('CO2-Kosten der Heizung'),
      paragraph(`Das Haus hat ${n(co2.kg)} kg CO2 verursacht, das sind ${n(co2.perArea, 1)} kg je Quadratmeter. Die CO2-Kosten betragen ${formatEuro(co2.cost)}. Nach ${s.object.shop ? '§ 8 CO2KostAufG' : 'der Anlage zum CO2KostAufG'} trägt der Vermieter davon ${n(co2.percent)} %, also ${formatEuro(co2.landlord)}. Dieser Betrag ist oben schon abgezogen. In Ihrem Anteil stecken ${formatEuro(sum(fuel.shares) ? percentOf(co2.tenants, (fuel.shares[k]! * 100) / sum(fuel.shares)) : 0)} CO2-Kosten.${s.object.limits ? ' Öffentliche Vorgaben schränken eine Sanierung ein, deshalb ist der Anteil des Vermieters kleiner (§ 9 CO2KostAufG).' : ''}`, 0),
    ))
  }
  if (labour.length) content.push(together(heading('Für Ihre Steuererklärung'), { table: { widths: ['*', 90], body: labour }, layout: plainTable }, paragraph('Das sind die Lohnkosten mit Umsatzsteuer in Ihrem Anteil. Wir haben sie überwiesen.', 4)))
  if (weg && s.reserve) {
    const r = s.reserve
    content.push(together(heading('Erhaltungsrücklage der Gemeinschaft'), { table: { widths: ['*', 90], body: [row(`Stand am ${formatDate(s.from)}`, r.opening), row('Eingezahlte Beiträge', r.paid), row('Zinsen', r.interest), row('Entnommen für Instandhaltung', -r.spent), row(`Stand am ${formatDate(s.to)}`, r.closing, true)] }, layout: plainTable }))
  }
  if (!weg) {
    content.push(paragraph(`Einwendungen können Sie bis zum ${formatDate(addMonths(o.date, estateRate('objectionMonths', o.date)))} erheben (§ 556 Abs. 3 Satz 5 BGB). Die Belege können Sie nach Absprache bei uns einsehen.`, 12))
    const monthly = Math.round(p.claimed / Math.max(1, Math.round((diffDays(p.from, p.to) + 1) / 30.4)))
    if (p.to === s.to && p.claimed && Math.abs(p.next - monthly) >= 500) content.push(paragraph(`Nach dieser Abrechnung passen monatlich ${formatCents(p.next)} € Vorauszahlung zu Ihren Kosten, bisher sind es rund ${formatCents(monthly)} €. Wir schlagen vor, den Betrag anzupassen (§ 560 Abs. 4 BGB).`, 6))
  }
  content.push(paragraph(`Freundliche Grüße\n\n${name}`, 14))
  return letterPdf(db, {
    from: { name, street, zip, city, email, phone }, to: partner, date: o.date, subject: weg ? `Jahresabrechnung ${y}, ${s.object.name}` : `Betriebskosten ${y}, ${s.object.name}`,
    facts: [['Zeitraum', `${formatDate(p.from)} bis`], ['', formatDate(p.to)], [weg ? 'Einheit' : 'Wohnung', p.unit]], content,
  })
}
