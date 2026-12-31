import data from '../../../data/beratung/immobilien.json'
import { addDays, addMonths, formatDate, isDate, month, today, year } from '../../dates.ts'
import { type Cents, percentOf, round, sum } from '../../money.ts'
import type { State } from '../../tax/est.ts'
import { type Calculator, eur, money, pct, plain, states } from './types.ts'

/** § 11 GrEStG: full euro, rounded down. */
export const transferTax = (price: Cents, state: State): { rate: number; tax: Cents } => {
  const { rate } = data.transferTax.states[state]
  return { rate, tax: Math.floor(percentOf(price, rate) / 100) * 100 }
}

const purchase: Calculator = {
  id: 'kaufnebenkosten', title: 'Kaufnebenkosten einer Immobilie', group: 'property', law: '§§ 9, 11 GrEStG, §§ 656c, 656d BGB', words: 'Grunderwerbsteuer Notar Makler Grundbuch',
  fields: [
    { key: 'price', label: 'Kaufpreis', kind: 'money', value: 420_000_00 },
    { key: 'movables', label: 'Davon Inventar und Rücklage', kind: 'money', value: 0, hint: 'Küche, Möbel: ohne Grunderwerbsteuer' },
    { key: 'state', label: 'Bundesland', kind: 'select', options: states, value: 'BW' },
    { key: 'notary', label: 'Notar und Grundbuch', kind: 'percent', value: 2 },
    { key: 'agent', label: 'Makler, eigener Anteil', kind: 'percent', value: 3.57 },
    { key: 'own', label: 'Eigenes Geld', kind: 'money', value: 100_000_00 },
  ],
  run(v) {
    const state = v.text('state') as State
    const base = v.num('price') - v.num('movables')
    const { rate, tax } = transferTax(base, state)
    const notary = percentOf(v.num('price'), v.num('notary'))
    const agent = percentOf(v.num('price'), v.num('agent'))
    const all = tax + notary + agent
    return {
      lines: [
        money('Grunderwerbsteuer', tax, `${pct(rate)} von ${eur(base)}, ${states[state]} seit ${formatDate(data.transferTax.states[state].from)}`, true),
        money('Notar und Grundbuch', notary, `${pct(v.num('notary'))} von ${eur(v.num('price'))}, Schätzwert`),
        money('Makler', agent, `${pct(v.num('agent'))} mit Umsatzsteuer`),
        money('Nebenkosten', all, `${pct(round((all / Math.max(1, v.num('price'))) * 100, 2))} des Kaufpreises`, true),
        money('Gesamtkosten', v.num('price') + all),
        money('Zu finanzieren', Math.max(0, v.num('price') + all - v.num('own')), `${eur(v.num('price') + all)} − ${eur(v.num('own'))}`),
      ],
      notes: ['Steuerfrei sind unter anderem Käufe zwischen Ehegatten und Verwandten in gerader Linie sowie Schenkungen (§ 3 GrEStG).'],
    }
  },
}

const privateSale: Calculator = {
  id: 'spekulation', title: 'Verkauf einer Immobilie im Privatvermögen', group: 'property', law: '§ 23 Abs. 1 Satz 1 Nr. 1, Abs. 3 EStG', words: 'Spekulationsfrist Spekulationssteuer zehn Jahre',
  fields: [
    { key: 'bought', label: 'Kaufvertrag vom', kind: 'date', value: () => addMonths(today(), -96) },
    { key: 'sold', label: 'Verkaufsvertrag vom', kind: 'date', value: today },
    { key: 'use', label: 'Nutzung', kind: 'select', options: { rented: 'vermietet', always: 'immer selbst bewohnt', lately: 'im Verkaufsjahr und den zwei Jahren davor selbst bewohnt', divorce: 'bis zur Trennung selbst bewohnt, Verkauf wegen Scheidung' }, value: 'rented' },
    { key: 'cost', label: 'Kaufpreis mit Nebenkosten', kind: 'money', value: 280_000_00 },
    { key: 'write', label: 'Bisher abgezogene Abschreibung', kind: 'money', value: 34_000_00 },
    { key: 'price', label: 'Verkaufspreis', kind: 'money', value: 390_000_00 },
    { key: 'selling', label: 'Verkaufskosten', kind: 'money', value: 9_000_00 },
    { key: 'rate', label: 'Persönlicher Steuersatz', kind: 'percent', value: 42 },
  ],
  run(v) {
    const [bought, sold] = [v.text('bought'), v.text('sold')]
    if (!isDate(bought) || !isDate(sold) || sold < bought) return { lines: [], notes: ['Der Verkauf muss nach dem Kauf liegen.'] }
    const last = addMonths(bought, data.privateSale.years * 12)
    const free = sold > last || v.text('use') !== 'rented'
    const gain = v.num('price') - v.num('selling') - (v.num('cost') - v.num('write'))
    const taxable = free || gain < data.privateSale.exemption * 100 && gain > 0 ? 0 : gain
    return {
      lines: [
        { label: 'Letzter Tag der Zehnjahresfrist', value: last, kind: 'date', how: `zehn Jahre nach dem Kaufvertrag vom ${formatDate(bought)}` },
        { label: 'Steuerfrei ab Verkauf am', value: addDays(last, 1), kind: 'date', strong: true },
        money('Gewinn', gain, `${eur(v.num('price'))} − ${eur(v.num('selling'))} − (${eur(v.num('cost'))} − ${eur(v.num('write'))})`),
        money('Davon steuerpflichtig', taxable, free ? (sold > last ? 'Frist abgelaufen' : `eigene Wohnzwecke, § 23 Abs. 1 Satz 1 Nr. 1 Satz ${v.text('use') === 'divorce' ? 4 : 3} EStG`) : taxable === 0 && gain > 0 ? 'unter der Freigrenze von 1.000 €' : undefined, true),
        money('Einkommensteuer', percentOf(Math.max(0, taxable), v.num('rate')), `${pct(v.num('rate'))} × ${eur(Math.max(0, taxable))}, ohne Soli und Kirchensteuer`),
      ],
      notes: [...(sold <= last && v.text('use') === 'divorce' ? ['Der Verkauf muss Teil oder Folge einer Scheidungsfolgenvereinbarung oder des Verfahrens vor dem Familiengericht sein. Bis zur räumlichen Trennung muss der Verkäufer immer dort gewohnt haben, oder im Jahr der Trennung und den beiden Jahren davor.'] : []), ...(gain < 0 && !free ? ['Ein Verlust lässt sich nur mit Gewinnen aus privaten Veräußerungsgeschäften verrechnen (§ 23 Abs. 3 Satz 7 EStG).'] : []), 'Bei Erbe oder Schenkung zählt der Kauf des Vorgängers. Mehr als drei Verkäufe in fünf Jahren können gewerblich sein (R 15.7 EStR, H 15.7 EStH).'],
    }
  },
}

export interface BuildingYear {
  year: number
  linear: Cents
  declining: Cents
  /** The declining method switched to straight line. */
  switched: boolean
}
/** § 7 Abs. 4 Satz 1 Nr. 2 against Abs. 5a EStG, with the switch to straight line in the best year. */
export function buildingDepreciation(cost: Cents, from: string, completed: string, years: number): { rate: number; allowed: boolean; rows: BuildingYear[] } {
  const rate = data.depreciation.linear.find((r) => completed >= r.completedFrom)!.rate
  const life = Math.round(100 / rate)
  const months = 13 - month(from)
  const allowed = from >= data.depreciation.declining.from
  let linearRest = cost
  let rest = cost
  let switched = false
  const rows = Array.from({ length: years }, (_, n) => {
    const part = n === 0 ? months / 12 : 1
    const linear = Math.min(linearRest, round((cost * rate * part) / 100))
    linearRest -= linear
    // Straight line on the rest over the years left; useful life in full years from the purchase.
    const straight = round(rest / Math.max(1, life - n + (12 - months) / 12))
    const five = round((rest * data.depreciation.declining.rate * part) / 100)
    if (n > 0 && straight > five) switched = true
    const declining = Math.min(rest, switched ? straight : five)
    rest -= declining
    return { year: year(from) + n, linear, declining, switched }
  })
  return { rate, allowed, rows }
}

const depreciation: Calculator = {
  id: 'gebaeudeafa', title: 'Gebäudeabschreibung: linear oder degressiv', group: 'property', law: '§ 7 Abs. 4 Satz 1 Nr. 2, Abs. 5a EStG', words: 'AfA Wohngebäude Neubau 5 Prozent 3 Prozent',
  fields: [
    { key: 'cost', label: 'Gebäudekosten ohne Grund', kind: 'money', value: 350_000_00 },
    { key: 'from', label: 'Fertigstellung oder Kauf (Besitzübergang)', kind: 'date', value: () => `${year(today()) + 1}-04-01` },
    { key: 'contract', label: 'Baubeginn oder Kaufvertrag', kind: 'date', value: today },
    { key: 'fresh', label: 'Neubau, im Jahr der Fertigstellung gekauft oder selbst gebaut', kind: 'switch', value: true },
    { key: 'built', label: 'Baujahr', kind: 'number', value: 1995, when: (v) => !v.on('fresh') },
    { key: 'years', label: 'Jahre im Vergleich', kind: 'number', value: 15 },
    { key: 'rate', label: 'Persönlicher Steuersatz', kind: 'percent', value: 42 },
    { key: 'interest', label: 'Kalkulationszins', kind: 'percent', value: 3 },
  ],
  run(v) {
    const from = v.text('from')
    const contract = v.text('contract')
    if (!isDate(from)) return { lines: [] }
    const fresh = v.on('fresh')
    const n = Math.min(50, Math.max(1, Math.round(v.num('years'))))
    const d = data.depreciation.declining
    const allowed = fresh && contract >= d.from && contract <= d.to
    const { rate, rows } = buildingDepreciation(v.num('cost'), from, fresh ? from : `${Math.round(v.num('built'))}-12-31`, n)
    const shown = allowed ? rows : rows.map((r) => ({ ...r, declining: 0 }))
    const worth = (key: 'linear' | 'declining') => round(shown.reduce((s, r, i) => s + percentOf(r[key], v.num('rate')) / (1 + v.num('interest') / 100) ** (i + 1), 0))
    const change = rows.find((r) => r.switched)
    return {
      lines: [
        money(`Linear mit ${pct(rate)}: Summe`, sum(shown.map((r) => r.linear)), `${eur(v.num('cost'))} × ${pct(rate)} im Jahr`),
        ...(allowed ? [
          money('Degressiv mit 5 %: Summe', sum(shown.map((r) => r.declining)), '5 % vom Restwert, Wechsel zur linearen AfA im besten Jahr'),
          money('Barwert der Steuerersparnis linear', worth('linear')), money('Barwert der Steuerersparnis degressiv', worth('declining'), undefined, true),
          money('Vorteil degressiv', worth('declining') - worth('linear'), `bei ${pct(v.num('rate'))} Steuersatz und ${pct(v.num('interest'))} Zins`, true),
          ...(change ? [{ label: 'Wechsel zur linearen AfA', value: String(change.year), kind: 'text' as const }] : []),
        ] : [money('Barwert der Steuerersparnis', worth('linear'), undefined, true)]),
      ],
      notes: allowed ? undefined : [`Die degressive AfA gibt es nur für neue Wohngebäude mit Baubeginn oder Kaufvertrag vom ${formatDate(d.from)} bis ${formatDate(d.to)}.`],
      table: { columns: [{ label: 'Jahr', kind: 'text' }, { label: 'Linear', kind: 'money' }, ...(allowed ? [{ label: 'Degressiv', kind: 'money' as const }] : [])], rows: shown.map((r) => [String(r.year), r.linear, ...(allowed ? [r.declining] : [])]) },
    }
  },
}

const repairs: Calculator = {
  id: 'fuenfzehnprozent', title: 'Renovieren nach dem Kauf: 15-%-Grenze', group: 'property', law: '§ 6 Abs. 1 Nr. 1a, § 9 Abs. 5 Satz 2 EStG', words: 'anschaffungsnahe Herstellungskosten Sanierung',
  fields: [
    { key: 'building', label: 'Gebäudeanteil am Kaufpreis', kind: 'money', value: 240_000_00 },
    { key: 'bought', label: 'Besitzübergang', kind: 'date', value: () => addMonths(today(), -14) },
    { key: 'spent', label: 'Bisher ausgegeben, netto', kind: 'money', value: 22_000_00, hint: 'ohne jährlich übliche Reparaturen und Erweiterungen' },
    { key: 'planned', label: 'Noch geplant, netto', kind: 'money', value: 18_000_00 },
  ],
  run(v) {
    const limit = percentOf(v.num('building'), data.repairLimit.percent)
    const all = v.num('spent') + v.num('planned')
    const over = all > limit
    return {
      lines: [
        money('Grenze', limit, `${data.repairLimit.percent} % × ${eur(v.num('building'))}, netto`),
        money('Ausgaben in drei Jahren', all),
        money(over ? 'Über der Grenze' : 'Noch frei', Math.abs(limit - all), undefined, true),
        ...(isDate(v.text('bought')) ? [{ label: 'Drei Jahre enden am', value: addMonths(v.text('bought'), 36), kind: 'date' as const }] : []),
        { label: 'Folge', value: over ? 'alles nur über die Abschreibung' : 'sofort abziehbar', kind: 'text', strong: true },
      ],
      notes: over ? ['Über der Grenze werden alle Ausgaben rückwirkend zu Herstellungskosten. Maßnahmen nach Ablauf der drei Jahre zählen nicht mit.'] : undefined,
    }
  },
}

export interface LossInput {
  capital: Cents
  paidIn: Cents
  drawn: Cents
  /** Share of the result, loss negative, without Sonderbetriebsvermögen. */
  result: Cents
  /** Registered contribution above what was paid (§ 171 Abs. 1 HGB). */
  liability: Cents
  forward: Cents
  /** Losses of this and the ten years before that could be deducted. */
  deductedBefore: Cents
}
/** § 15a EStG for one year of a limited partner. */
export function limitedPartnerLoss(i: LossInput): { deductible: Cents; blocked: Cents; used: Cents; addBack: Cents; forward: Cents; capitalEnd: Cents; taxable: Cents } {
  const before = i.capital + i.paidIn - i.drawn
  const capitalEnd = before + i.result
  if (i.result < 0) {
    const loss = -i.result
    const room = Math.max(0, before) + i.liability
    const deductible = Math.min(loss, room)
    const blocked = loss - deductible
    const lowered = drawnBelowZero(i)
    const addBack = Math.min(lowered, i.deductedBefore)
    return { deductible, blocked, used: 0, addBack, forward: i.forward + blocked + addBack, capitalEnd, taxable: -deductible + addBack }
  }
  const lowered = Math.max(0, drawnBelowZero(i) - i.result)
  const addBack = Math.min(lowered, i.deductedBefore)
  const used = Math.min(i.result, i.forward)
  return { deductible: 0, blocked: 0, used, addBack, forward: i.forward - used + addBack, capitalEnd, taxable: i.result - used + addBack }
}
/** Part of the drawings that made the account negative or more negative, less the liability (§ 15a Abs. 3 Satz 1). */
const drawnBelowZero = (i: LossInput): Cents => {
  const net = Math.max(0, i.drawn - i.paidIn)
  const after = i.capital - net
  return after < 0 ? Math.max(0, Math.min(net, -after) - i.liability) : 0
}

const partnerLoss: Calculator = {
  id: 'kommanditist', title: 'Verlust des Kommanditisten', group: 'company', law: '§ 15a EStG', words: '15a verrechenbarer Verlust negatives Kapitalkonto KG',
  fields: [
    { key: 'capital', label: 'Kapitalkonto am Jahresanfang', kind: 'money', value: 40_000_00 },
    { key: 'paidIn', label: 'Einlagen im Jahr', kind: 'money', value: 0 },
    { key: 'drawn', label: 'Entnahmen im Jahr', kind: 'money', value: 0 },
    { key: 'result', label: 'Anteil am Ergebnis (Verlust mit Minus)', kind: 'money', value: -65_000_00, hint: 'ohne Sonderbetriebsvermögen' },
    { key: 'liability', label: 'Offene Hafteinlage laut Handelsregister', kind: 'money', value: 0 },
    { key: 'forward', label: 'Verrechenbarer Verlust aus Vorjahren', kind: 'money', value: 0 },
    { key: 'before', label: 'Ausgeglichene Verluste der letzten elf Jahre', kind: 'money', value: 0 },
  ],
  run(v) {
    const r = limitedPartnerLoss({ capital: v.num('capital'), paidIn: v.num('paidIn'), drawn: v.num('drawn'), result: v.num('result'), liability: v.num('liability'), forward: v.num('forward'), deductedBefore: v.num('before') })
    return {
      lines: [
        ...(r.deductible || r.blocked ? [money('Sofort ausgleichsfähig', r.deductible, 'bis zum Kapitalkonto und zur offenen Hafteinlage (§ 15a Abs. 1 EStG)', true), money('Nur verrechenbar', r.blocked, 'mit künftigen Gewinnen aus dieser Beteiligung (§ 15a Abs. 2 EStG)')] : []),
        ...(r.used ? [money('Mit altem Verlust verrechnet', r.used, '§ 15a Abs. 2 EStG')] : []),
        ...(r.addBack ? [money('Gewinn aus Einlageminderung', r.addBack, '§ 15a Abs. 3 EStG')] : []),
        money('Anzusetzen in der Steuererklärung', r.taxable, undefined, true),
        money('Verrechenbarer Verlust am Jahresende', r.forward, 'gesondert festzustellen (§ 15a Abs. 4 EStG)'),
        money('Kapitalkonto am Jahresende', r.capitalEnd, `${plain(v.num('capital') / 100)} + Einlagen − Entnahmen + Ergebnis`),
      ],
    }
  },
}
export const propertyCalculators = [purchase, depreciation, privateSale, repairs]
export const partnerLossCalculator = partnerLoss
