import { addMonths, formatDate, today, year } from '../../../../core/dates.ts'
import { stockKinds, type StockKind } from '../../../../core/industry/farming/accounts.ts'
import type { Check } from '../../../../core/industry/types.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { cropsLate } from './crops.ts'
import { herdView } from './herds.ts'
import { landView } from './land.ts'
import { farmSettings } from './settings.ts'
import { stockView } from './stock.ts'
import { deductedInputTax, flatSales, limitText, periodRows, turnoverLimit } from './vat.ts'

const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

function vatChecks(db: Db, client: Client, fy: FiscalYear): Check[] {
  const result: Check[] = []
  const { vat } = farmSettings(db, client.id)
  const add = (c: Omit<Check, 'tab'>) => void result.push({ ...c, tab: 'umsatzsteuer' })
  if (vat === 'flat') {
    const limit = turnoverLimit(db, client, year(fy.end))
    if (limit.over) add({ id: 'limit', tone: 'bad', title: `Durchschnittssätze ${year(fy.end)} nicht mehr erlaubt`, text: limitText(limit) })
    const open = periodRows(db, client, fy).filter((p) => p.finished && p.open !== 0)
    if (open.length) add({ id: 'drinks', tone: 'bad', title: 'Umsatzsteuer auf Getränke noch nicht gebucht', text: `${formatEuro(sum(open.map((p) => p.open)))} für ${open.length > 3 ? `${open.length} Zeiträume` : open.map((p) => p.label).join(', ')}.` })
    const twice = deductedInputTax(db, client, fy)
    if (twice > 0) add({ id: 'inputTax', tone: 'warn', title: 'Vorsteuer auf Konten der Landwirtschaft', text: `${formatEuro(twice)} sind abgezogen. Mit dem Durchschnittssatz ist die Vorsteuer schon abgegolten (§ 24 Abs. 1 Satz 4 UStG).` })
  } else if (flatSales(db, client, fy.start, fy.end).length) {
    add({ id: 'flatSales', tone: 'bad', title: 'Umsätze zum Durchschnittssatz trotz Regelbesteuerung', text: 'Bitte auf die Konten mit 7 % oder 19 % umbuchen oder die Einstellung ändern.' })
  }
  return result
}

export function checks(db: Db, client: Client, fy: FiscalYear): Check[] {
  const result = vatChecks(db, client, fy)
  const { result: units, hectares } = herdView(db, client, fy)
  const commercial = units.branches.filter((b) => !b.farm)
  if (commercial.length) result.push({ id: 'units', tone: 'warn', tab: 'tiere', title: `${number(units.units)} Vieheinheiten, erlaubt sind ${number(units.limit)}`, text: `Bei ${number(hectares)} ha wird gewerblich, wenn es drei Jahre so bleibt: ${commercial.map((b) => b.label).join('; ')}.` })

  const land = landView(db, client, fy)
  const soon = addMonths(today(), 6)
  const ending = land.rows.filter((p) => p.held !== 'own' && p.until !== null && p.until >= today() && p.until <= soon)
  if (ending.length) result.push({ id: 'lease', tone: 'warn', tab: 'flaechen', title: ending.length === 1 ? 'Ein Pachtvertrag läuft aus' : `${ending.length} Pachtverträge laufen aus`, text: ending.map((p) => `${p.name} am ${formatDate(p.until!)}`).join(', ') })
  if (fy.end < today() && land.lease.due > 0 && Math.abs(land.lease.difference) >= 100) result.push({ id: 'rent', tone: 'warn', tab: 'flaechen', title: 'Pacht weicht von den Verträgen ab', text: `Gebucht sind ${formatEuro(land.lease.booked)}, laut Verträgen ${formatEuro(land.lease.due)}.` })

  const crops = cropsLate(db, client, fy)
  if (crops) result.push({ id: 'crops', tone: 'warn', tab: 'anbauverzeichnis', title: `Anbauverzeichnis ${fy.name} ist nicht vollständig`, text: `${crops}. Wer nach Aufforderung des Finanzamts Bücher führt, braucht es für jedes Wirtschaftsjahr (§ 142 AO).` })

  const stock = stockView(db, client, fy)
  const open = stock.kinds.filter((k) => k.open !== 0)
  if (stock.books && fy.end < today() && open.length) result.push({ id: 'stock', tone: 'warn', tab: 'inventur', title: 'Inventur und Konto stimmen nicht überein', text: open.map((k) => `${stockKinds[k.kind as StockKind].label}: ${formatEuro(k.open)}`).join(', ') })
  return result
}
