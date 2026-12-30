import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import type { LineInput } from './lines.ts'
import { yearParams } from './params.ts'
import type { Car } from './record.ts'
import { line, type PayLine } from './slip.ts'
import { standardWageType } from './wagetypes.ts'

/** Car, bike and meals: the value for wage tax, and the one the VAT is taken from (UStAE 1.8, 15.23, 15.24). */

const params = (i: LineInput) => yearParams(Number(i.month.slice(0, 4)))
/** List prices are rounded down to full 100 EUR. */
const hundreds = (cents: Cents) => Math.floor(cents / 10_000) * 10_000
/** Sum of what was entered for a wage type; null when nothing was. */
function entered(i: LineInput, nr: string): number | null {
  const found = i.entries.filter((m) => m.nr === nr)
  return found.length ? found.reduce((n, m) => n + (m.quantity ?? 0), 0) : null
}

const valued = (nr: string, amount: Cents, vatValue: Cents, how: string[], extra: Partial<PayLine> = {}): PayLine[] => (amount || vatValue ? [line(standardWageType(nr), amount, how, { vatValue, ...extra })] : [])

/** The way to work: flat for the month, or for the days entered, 180 a year at most (BMF 3 March 2022, no. 13). */
function commuteLines(i: LineInput, car: Car, base: Cents, full: Cents, days: number | null, warnings: string[]): PayLine[] {
  const p = params(i)
  const byTrip = car.commute === 'trips'
  if (!byTrip && days !== null) warnings.push('Tage mit Fahrten zur Arbeit sind erfasst, gerechnet wird aber mit 0,03 % je Kilometer. Die Methode steht in den Stammdaten.')
  if (byTrip && days === null) warnings.push('Die Tage mit Fahrten zur Arbeit fehlen (Lohnart 3003). Der Arbeitsweg ist deshalb nicht versteuert.')
  const most = p.kfz.fahrtenMaxJahr
  const count = byTrip ? Math.max(0, Math.min(days ?? 0, most - (i.year.carTrips ?? 0))) : 15
  const rate = byTrip ? p.kfz.arbeitswegJeFahrt * count : p.kfz.arbeitswegJeKm
  const value = percentOf(base * car.km, rate)
  const vatValue = percentOf(full * car.km, rate)
  const how = [byTrip ? `0,002 % von ${formatEuro(base)} × ${car.km} km × ${count} Tage = ${formatEuro(value)}` : `0,03 % von ${formatEuro(base)} × ${car.km} km = ${formatEuro(value)}`]
  if (byTrip && count < (days ?? 0)) how.push(`Erfasst sind ${days} Tage. Im Jahr zählen höchstens ${most}.`)
  const extra: Partial<PayLine> = byTrip ? { quantity: count, unit: 'day' } : {}
  if (!car.flat15 || !value) return valued('3003', value, vatValue, how, extra)
  const perDay = p.reisekosten.entfernungspauschale.reduce((n, step, k, all) => n + Math.max(0, Math.min(car.km, (all[k + 1]?.abKm ?? 1000) - 1) - step.abKm + 1) * step.satz, 0)
  const flat = Math.min(value, perDay * count)
  const flatVat = round((vatValue * flat) / value)
  return [
    ...valued('3004', flat, flatVat, [...how, `Davon mit 15 % pauschal versteuert: Entfernungspauschale ${formatEuro(perDay)} × ${count} Tage`], extra),
    ...valued('3003', value - flat, vatValue - flatVat, [...how, `Abzüglich ${formatEuro(flat)} pauschal versteuert`], extra),
  ]
}

/** Company car: 1 percent of the list price, 0.03 percent for each km to work or 0.002 percent for each trip (§ 8 Abs. 2 EStG). */
export function carLines(i: LineInput, warnings: string[]): PayLine[] {
  const car = i.employee.car
  const [days, further, weekly] = [entered(i, '3003'), entered(i, '3006'), entered(i, '3008')]
  const someTrips = days !== null || further !== null || weekly !== null
  if (!car) {
    if (someTrips) warnings.push('Fahrten mit dem Firmenwagen sind erfasst, in den Stammdaten steht aber keiner.')
    return []
  }
  const p = params(i)
  const full = hundreds(car.listPrice)
  const base = hundreds(car.listPrice * car.share)
  const share = car.share === 1 ? '' : ` (${car.share === 0.25 ? 'ein Viertel' : 'die Hälfte'} des Listenpreises)`
  const result: PayLine[] = []
  const add = (...l: Parameters<typeof valued>) => void result.push(...valued(...l))

  if (car.method === 'logbook') {
    // The net costs of the private part, whatever the car runs on; VAT comes on top (UStAE 15.23 Abs. 11 Satz 2 Nr. 2).
    const net = (car.privateNet ?? 0) + (car.privateNoVat ?? 0)
    add('3005', car.logbook, net ? net + percentOf(net, 19) : car.logbook, ['Privatnutzung nach dem Fahrtenbuch'])
    if (someTrips) warnings.push('Beim Fahrtenbuch stecken Arbeitsweg und Familienheimfahrten schon in der Privatnutzung. Die erfassten Fahrten zählen nicht.')
  } else {
    add(car.share === 1 ? '3000' : car.share === 0.5 ? '3002' : '3001', percentOf(base, p.kfz.privatnutzung), percentOf(full, p.kfz.privatnutzung), [`1 % von ${formatEuro(base)}, auf volle 100 € abgerundet${share}`])
    result.push(...commuteLines(i, car, base, full, days, warnings))
    if (!car.homeKm && (further || weekly)) warnings.push('Für die Familienheimfahrten fehlt in den Stammdaten die Entfernung zur Familienwohnung.')
    const home = (price: Cents, trips: number) => percentOf(price * (car.homeKm ?? 0) * trips, p.kfz.arbeitswegJeFahrt)
    if (further) add('3006', home(base, further), home(full, further), [`0,002 % von ${formatEuro(base)} × ${car.homeKm} km × ${further} Fahrten`], { quantity: further })
    if (weekly) add('3008', 0, home(full, weekly), ['Eine Fahrt je Woche ist kein Arbeitslohn (§ 8 Abs. 2 Satz 5 EStG), Umsatzsteuer fällt trotzdem an'], { quantity: weekly })
  }

  if (car.copay) {
    const total = result.reduce((n, l) => n + (l.nr === '3004' ? 0 : l.amount), 0)
    const lowers = Math.min(car.copay, total)
    const own = car.copayWithheld === false
    // The co-payment leaves the VAT base alone (UStAE 15.23 Abs. 10, 11).
    result.push(line({ ...standardWageType('3007'), accounts: (i.wageType('3000') ?? standardWageType('3000')).accounts }, lowers ? -lowers : 0, [`Zuzahlung ${formatEuro(car.copay)}, höchstens bis zum geldwerten Vorteil`, 'Die Umsatzsteuer senkt sie nicht'], { vatValue: 0, text: own ? 'zahlt der Mitarbeiter selbst' : 'wird vom Lohn einbehalten', ...(own ? { owed: car.copay } : {}) }))
    if (!own) result.push(line(standardWageType('8141'), car.copay, ['Vereinbarte Zuzahlung zum Firmenwagen']))
  }
  return result
}

/** Bike without number plate: 1 percent of a quarter of the price; VAT from the whole price, also when the benefit is free of tax (UStAE 15.24 Abs. 3). */
export function bikeLines(i: LineInput): PayLine[] {
  const bike = i.employee.bike
  if (!bike) return []
  const base = hundreds(bike.listPrice / 4)
  return [line(standardWageType(bike.extra ? '3010' : '3011'), percentOf(base, 1), [`1 % von ${formatEuro(base)}: ein Viertel des Preises, auf volle 100 € abgerundet`], bike.listPrice >= 500_00 ? { vatValue: percentOf(hundreds(bike.listPrice), 1) } : {})]
}

/** Food at the reduced rate since 2026 (§ 12 Abs. 2 Nr. 15 UStG); of a price with drinks 30 percent count for them (UStAE 1.8 Abs. 9, 10.1 Abs. 12). */
const mealVat = (i: LineInput, value: Cents, drinks: boolean): Partial<PayLine> => ({ vatValue: value, ...(params(i).sachbezug.speisenUst === 7 ? { vat7: drinks ? round(value * 0.7) : value } : {}) })
const sells = (i: LineInput) => i.canteen.mode === 'own' || i.canteen.mode === 'bought'

/** Free board and contributions to the canteen that were entered as amounts. */
export const withMealVat = (i: LineInput, l: PayLine): PayLine => (l.nr === '3030' ? { ...l, ...mealVat(i, l.amount, true) } : l.nr === '8150' && sells(i) ? { ...l, ...mealVat(i, l.amount, i.canteen.drinks) } : l)

/** Meals at work: taxed is what is missing up to the official value; VAT is due on the price, at least on that value or on the purchase price (UStAE 1.8 Abs. 11, 12). */
export function mealLines(i: LineInput, warnings: string[]): PayLine[] {
  const { mode, price, cost, withheld, drinks } = i.canteen
  return i.entries.filter((m) => m.nr === '3040' && m.quantity).flatMap((m) => {
    if (mode === 'open') warnings.push('In den Lohn-Einstellungen fehlt, wer das Essen in der Kantine verkauft. Bis dahin wird dafür keine Umsatzsteuer gebucht.')
    const n = m.quantity!
    const official = m.rate ?? params(i).sachbezug.mittagTag
    const benefit = Math.max(0, official - price)
    const vat = (each: Cents) => (sells(i) ? mealVat(i, round(n * each), drinks) : {})
    const least = Math.max(0, (mode === 'bought' ? cost : official) - price)
    const extra = { cost: m.cost, text: m.text, quantity: n }
    return [
      line(standardWageType('3040'), round(n * benefit), [`${n.toLocaleString('de-DE')} Essen × ${formatEuro(benefit)}: Sachbezugswert ${formatEuro(official)} − Preis ${formatEuro(price)}`], { ...extra, ...vat(least) }),
      ...(withheld && price ? [line(standardWageType('8150'), round(n * price), [`${n.toLocaleString('de-DE')} Essen × ${formatEuro(price)}`], { ...extra, unit: 'meal', ...vat(price) })] : []),
    ]
  })
}
