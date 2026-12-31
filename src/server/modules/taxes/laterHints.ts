import { formatDate, type IsoDate, year as yearOf } from '../../../core/dates.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import { eventStart, type SpecialPart } from '../../../core/tax/charges.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { estOutcome, estReader, isEstYear } from './est.ts'
import { usufructFrom } from './estAnnexes.ts'
import { type Person, Reader } from './forms/types.ts'
import type { Hint } from './hints.ts'
import { backToSale, isMet, saleOf } from './laterPrice.ts'
import { findReturn } from './store.ts'

const people: Person[] = ['A', 'B']
type Add = (level: Hint['level'], topic: string, text: string) => void

interface Notice {
  date: IsoDate
  /** Income tax it fixes. */
  main: Cents
}
/**
 * Income tax that parts of a price bring whose condition was met after the year of the sale, by the year of the event
 * (§ 233a Abs. 2a AO). A notice does not say which events it knows, so its amount has to: what the one before knew leaves the
 * smallest rest, both in its own tax and in the change to this one.
 */
export function eventEffects(r: Reader, client: Client, year: number, before: Notice | null, now: Notice): SpecialPart[] {
  if (!isEstYear(year) || year < backToSale) return []
  const metOn = [...new Set(people.flatMap((p) => r.list('laterPrice', p).filter(isMet).map((e) => e.date('met')!)))].filter((d) => d <= now.date && yearOf(d) > year).sort()
  if (!metOn.length) return []
  const taxUntil = (last: IsoDate) => {
    const data = Object.fromEntries(Object.entries(r.data).map(([key, items]) => [key, key.startsWith('laterPrice:') ? items.filter((i) => !(String(i.values.met ?? '') > last)) : items]))
    return sum(estOutcome(new Reader(r.form, data, r.suggestions), client, year).results.map((x) => x.incomeTax))
  }
  /** Without any of them, then with one after the other. */
  const steps = ['', ...metOn].map((d) => ({ d, tax: taxUntil(d || `${year}-12-31`) }))
  const last = steps.length - 1
  const nearest = (among: typeof steps, rest: (tax: Cents) => Cents) => among.reduce((best, s, n) => (rest(s.tax) <= rest(among[best]!.tax) ? n : best), 0)
  const known = before ? nearest(steps.filter((s) => s.d <= before.date), (tax) => Math.abs(before.main - tax) + Math.abs(now.main - before.main - (steps[last]!.tax - tax))) : 0
  const reached = before ? last : nearest(steps, (tax) => Math.abs(now.main - tax))
  const parts = new Map<number, Cents>()
  for (let n = known + 1; n <= reached; n++) parts.set(yearOf(steps[n]!.d), (parts.get(yearOf(steps[n]!.d)) ?? 0) + steps[n]!.tax - steps[n - 1]!.tax)
  return [...parts].map(([arose, amount]) => ({ arose, amount }))
}

/** Parts of a price that depend on a condition, and payments for a usufruct. */
export function laterHints(db: Db, client: Client, year: number, r: Reader, persons: Person[], add: Add): void {
  for (const p of persons) {
    for (const e of r.list('laterPrice', p)) {
      const name = e.name || 'Kaufpreisteil mit Bedingung'
      if (year < backToSale) {
        if (e.has('amount') || e.has('most')) add('wrong', 'selbstaendig', `${name}: Bei Verkäufen bis 31.12.2026 zählt ein ungewisser, vom Gewinn oder Umsatz abhängiger Kaufpreisteil erst in dem Jahr, in dem er gezahlt wird, ohne Freibetrag und ermäßigten Satz (BFH IV R 9/21). Hier zählt er nicht mit.`)
      } else if (!saleOf(r, p, e)) add('wrong', 'selbstaendig', `${name}: Es fehlt, zu welchem Verkauf der Kaufpreisteil gehört. Bis dahin zählt er nicht mit.`)
      else if (!isMet(e)) add('check', 'selbstaendig', `${name}: ${e.money('most') ? `Bis zu ${formatEuro(e.money('most'))} sind noch offen.` : 'Der Kaufpreisteil ist noch offen.'} Tritt die Bedingung ein, gehört der Betrag in diese Erklärung, auch nach dem Bescheid: Das Finanzamt ändert ihn dann (§ 175 Abs. 1 Satz 1 Nr. 2 AO). Freibetrag und ermäßigter Satz werden neu gerechnet.`)
      else if (yearOf(e.date('met')!) > year) add('tip', 'selbstaendig', `${name}: Zinsen auf die Steuer für diesen Teil laufen erst ab ${formatDate(eventStart(yearOf(e.date('met')!)))} (§ 233a Abs. 2a AO).`)
      const [list, item] = (saleOf(r, p, e) ?? '').split('/')
      if (isMet(e) && list === 'business' && r.list('business', p).some((b) => b.id === item && b.flag('assessed'))) add('check', 'selbstaendig', `${name}: Der Gewinn des Betriebs ist gesondert festgestellt. Der Kaufpreisteil gehört dann dort in den Verkaufsgewinn und nicht zusätzlich hierher.`)
    }
    for (const e of r.list('usufruct', p)) {
      const name = e.name || 'Aufgegebener Nießbrauch'
      if (year < usufructFrom || (e.has('paid') && yearOf(e.date('paid')!) < usufructFrom)) add('check', 'sonstiges', `${name}: Zahlungen bis 31.12.2026 fallen noch nicht unter § 22 Nr. 6 EStG. Hier zählt der Betrag nicht mit.`)
      else if (e.has('paid') && yearOf(e.date('paid')!) !== year) add('check', 'sonstiges', `${name}: Eine Zahlung am ${formatDate(e.date('paid')!)} gehört in die Erklärung für ${yearOf(e.date('paid')!)} (§ 11 Abs. 1 EStG). Hier zählt sie nicht mit.`)
      else if (e.text('kind') === 'property') add('check', 'sonstiges', `${name}: Bei einer privaten Immobilie greift § 22 Nr. 6 EStG nicht. War sie vermietet, gehört die Zahlung zu den Mieteinnahmen unter „Vermietung“ (§ 24 Nr. 1 Buchst. a EStG, BFH IX R 4/24). Für Verträge bis zu dem Tag, an dem das Urteil im Bundessteuerblatt steht, bleibt sie steuerfrei (BMF 21.10.2026).`)
      else if (!e.has('kind') && e.money('amount')) add('check', 'sonstiges', `${name}: Es fehlt, woran der Nießbrauch beim Zahler hängt. Gerechnet ist mit dem vollen Betrag; bei privat gehaltenen Anteilen ab 1 % sind es 60 %.`)
    }
  }
  openParts(db, client, year, add)
}

/** What was sold in an earlier year and may bring more money. */
function openParts(db: Db, client: Client, year: number, add: Add): void {
  for (let sold = Math.max(backToSale, year - 10); sold < year; sold++) {
    const row = findReturn(db, client.id, sold, 'est')
    if (!row) continue
    const r = estReader(db, client, sold, row)
    const open = people.flatMap((p) => r.list('laterPrice', p).filter((e) => !isMet(e)).map((e) => e.name || 'Kaufpreisteil mit Bedingung'))
    if (open.length) add('check', 'selbstaendig', `Aus dem Verkauf ${sold} ist noch offen: ${open.join(', ')}. Was davon eingetreten ist, gehört in die Erklärung für ${sold}, nicht in diese; dort eintragen und berichtigen.`)
  }
}
