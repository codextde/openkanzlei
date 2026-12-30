import { formatDate } from '../../../core/dates.ts'
import type { Sheet } from '../../xlsx.ts'
import type { FiscalYear } from '../clients/index.ts'
import { carriedOver, equity, grantRows, terms } from './annexes.ts'
import { assetMovements } from './assets.ts'
import { accountName, type Books } from './base.ts'
import { commitments } from './reservations.ts'

const money = (label: string) => ({ label, type: 'money' as const, width: 14 })
const indent = (id: string, label: string) => `${'  '.repeat(id.split('.').length - 1)}${id}. ${label}`

/** Annexes of the annual accounts. */
export function annexSheets(b: Books, fy: FiscalYear): Sheet[] {
  const year = Number(fy.start.slice(0, 4))
  const title = (name: string) => [`${b.client.name}, ${name} zum ${formatDate(fy.end)}`]
  const movements = assetMovements(b, fy)
  const term = (side: 'claims' | 'debts', name: string): Sheet => {
    const rows = terms(b, fy, side)
    return { name, title: title(name), columns: [{ label: 'Art', width: 50 }, money(`Gesamt 31.12.${year}`), money('bis zu 1 Jahr'), money('1 bis 5 Jahre'), money('mehr als 5 Jahre'), money(`Gesamt 31.12.${year - 1}`)], rows: rows.map((r) => [indent(r.id, r.label), r.total, r.one, r.five, r.more, r.before]), bold: [0] }
  }
  const own = equity(b, fy)
  const carried = carriedOver(b, fy)
  const committed = commitments(b, year, fy.id).filter((x) => x.used)
  const reserves = grantRows(b, fy)
  return [
    { name: 'Anlagenspiegel', title: title('Anlagenspiegel'), columns: [{ label: 'Posten', width: 44 }, money('Kosten 1.1.'), money('Zugänge'), money('Abgänge'), money('Umbuchungen'), money('Kosten 31.12.'), money('Abschreibungen bis 1.1.'), money('Abschreibungen des Jahres'), money('auf Abgänge'), money('Abschreibungen bis 31.12.'), money('Buchwert 31.12.'), money('Buchwert Vorjahr')], rows: movements.map((r) => [indent(r.id, r.label), ...r.values]), bold: movements.flatMap((r, k) => (r.id.includes('.') ? [] : [k])) },
    term('claims', 'Forderungsspiegel'), term('debts', 'Verbindlichkeitenspiegel'),
    { name: 'Eigenkapitalspiegel', title: title('Eigenkapitalspiegel'), columns: [{ label: 'Posten', width: 44 }, money(`31.12.${year - 1}`), money('Verwendung des Vorjahresergebnisses'), money(b.profile.rows.direct ? 'Verrechnung nach § 44 Abs. 3 KomHVO' : 'Unmittelbare Verrechnung'), money('Veränderung im Jahr'), money(`31.12.${year}`)], rows: own.map((r) => [indent(r.id, r.label), ...r.values]), bold: [own.length - 1] },
    ...(reserves.length ? [{ name: 'Sonderposten', title: title('Sonderposten'), columns: [{ label: 'Konto', width: 44 }, money('Erhalten'), money('Aufgelöst'), money('Bestand')], rows: reserves.map((r) => [`${r.account} ${r.name}`, r.amount, r.released, r.value]) }] : []),
    ...(carried.length ? [{ name: 'Übertragene Ermächtigungen', title: title('Übertragene Ermächtigungen'), columns: [{ label: 'Produkt', width: 12 }, { label: 'Konto', width: 40 }, { label: 'Maßnahme', width: 14 }, money('Betrag'), { label: 'Begründung', width: 50 }], rows: carried.map((r) => [r.product, `${r.account} ${r.name}`, r.measure, r.amount, r.reason]) }] : []),
    ...(committed.length ? [{ name: 'Verpflichtungen künftiger Jahre', title: title('Verpflichtungen aus Verpflichtungsermächtigungen'), columns: [{ label: 'Jahr', width: 8 }, { label: 'Produkt', width: 12 }, { label: 'Konto', width: 40 }, { label: 'Maßnahme', width: 14 }, money('Ermächtigt'), money('Verpflichtet')], rows: committed.map((r) => [String(r.year), r.product, `${r.account} ${accountName(b, r.account)}`, r.measure, r.planned, r.used]) }] : []),
  ]
}
