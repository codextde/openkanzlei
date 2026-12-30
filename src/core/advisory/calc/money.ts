import { addDays, addMonths, diffDays, formatDate, isDate, startOfMonth, today, weekday } from '../../dates.ts'
import { percentOf, round, splitGross, sum } from '../../money.ts'
import { baseRateUntil, defaultInterest, defaultPoints, flatFee } from '../../opos/interest.ts'
import { nextWorkday, isWorkday } from '../../tax/deadlines.ts'
import type { State } from '../../tax/est.ts'
import { assessLoan } from '../financing.ts'
import { type Calculator, eur, money, pct, plain, states } from './types.ts'

const lateInterest: Calculator = {
  id: 'verzugszinsen', title: 'Verzugszinsen', group: 'money', law: '§§ 247, 288 BGB', words: 'Mahnung Zins Basiszinssatz Rechnung überfällig',
  fields: [
    { key: 'amount', label: 'Forderung brutto', kind: 'money', value: 5_000_00 },
    { key: 'from', label: 'Verzug ab', kind: 'date', value: () => addDays(today(), -90), hint: 'erster Tag mit Zinsen' },
    { key: 'to', label: 'Bis einschließlich', kind: 'date', value: today },
    { key: 'consumer', label: 'Verbraucher beteiligt', kind: 'switch', value: false, hint: '5 statt 9 Prozentpunkte' },
    { key: 'fee', label: 'Pauschale von 40 €', kind: 'switch', value: true, hint: 'nur unter Unternehmern (§ 288 Abs. 5 BGB)', when: (v) => !v.on('consumer') },
  ],
  run(v) {
    const [from, to] = [v.text('from'), v.text('to')]
    if (!isDate(from) || !isDate(to) || to < from) return { lines: [], notes: ['Der zweite Tag muss nach dem ersten liegen.'] }
    const points = defaultPoints(v.on('consumer'))
    const r = defaultInterest([{ from, amount: v.num('amount') }], from, to, points)
    const fee = !v.on('consumer') && v.on('fee') ? flatFee : 0
    return {
      lines: [
        money('Verzugszinsen', r.total, `${diffDays(from, to) + 1} Tage, Basiszinssatz + ${points} Prozentpunkte`, true),
        ...(fee ? [money('Pauschale', fee, '§ 288 Abs. 5 BGB')] : []),
        money('Forderung mit Zinsen', v.num('amount') + r.total + fee, `${eur(v.num('amount'))} + ${eur(r.total + fee)}`, true),
      ],
      table: { columns: [{ label: 'Von', kind: 'date' }, { label: 'Bis', kind: 'date' }, { label: 'Tage', kind: 'number' }, { label: 'Zinssatz', kind: 'percent' }, { label: 'Zinsen', kind: 'money' }], rows: r.steps.map((s) => [s.from, s.to, s.days, s.rate, round(s.interest)]) },
      notes: to > baseRateUntil ? [`Der Basiszinssatz ist bis ${formatDate(baseRateUntil)} bekannt, danach rechnet der letzte Satz weiter.`] : undefined,
    }
  },
}

const days: Calculator = {
  id: 'tage', title: 'Tage und Arbeitstage', group: 'money', law: '§§ 187, 188, 193 BGB', words: 'Datum Differenz Werktage Feiertage Zeitraum Wochen',
  fields: [
    { key: 'from', label: 'Von', kind: 'date', value: () => startOfMonth(today()) },
    { key: 'to', label: 'Bis', kind: 'date', value: today },
    { key: 'state', label: 'Bundesland', kind: 'select', options: states, value: 'BW' },
  ],
  run(v) {
    const [from, to] = [v.text('from'), v.text('to')]
    if (!isDate(from) || !isDate(to) || to < from) return { lines: [], notes: ['Der zweite Tag muss nach dem ersten liegen.'] }
    const place = v.text('state') as State
    const between = diffDays(from, to)
    const list = Array.from({ length: Math.min(between, 20_000) + 1 }, (_, i) => addDays(from, i))
    const work = list.filter((d) => isWorkday(d, place)).length
    const weekdays = list.filter((d) => weekday(d) < 6).length
    const [y1, m1, d1] = from.split('-').map(Number) as [number, number, number]
    const [y2, m2, d2] = to.split('-').map(Number) as [number, number, number]
    const banking = (y2 - y1) * 360 + (m2 - m1) * 30 + (Math.min(d2, 30) - Math.min(d1, 30))
    return {
      lines: [
        { label: 'Tage dazwischen', value: between, kind: 'number', how: 'ohne den ersten Tag (§ 187 Abs. 1 BGB)', strong: true },
        { label: 'Tage mit beiden Rändern', value: between + 1, kind: 'number', how: 'erster und letzter Tag zählen (§ 187 Abs. 2 BGB)' },
        { label: 'Wochen und Tage', value: `${Math.floor(between / 7)} Wochen, ${between % 7} Tage`, kind: 'text' },
        { label: 'Arbeitstage', value: work, kind: 'number', how: 'Montag bis Freitag ohne gesetzliche Feiertage, beide Ränder zählen', strong: true },
        { label: 'Feiertage auf Wochentagen', value: weekdays - work, kind: 'number' },
        { label: 'Zinstage 30/360', value: banking, kind: 'number', how: 'jeder Monat zählt 30 Tage' },
      ],
    }
  },
}

const period: Calculator = {
  id: 'frist', title: 'Fristende', group: 'money', law: '§§ 187 bis 193 BGB, § 108 AO, § 222 ZPO', words: 'Frist berechnen Monat Kündigung',
  fields: [
    { key: 'start', label: 'Ereignis am', kind: 'date', value: today, hint: 'dieser Tag zählt nicht mit' },
    { key: 'count', label: 'Dauer', kind: 'number', value: 1 },
    { key: 'unit', label: 'Einheit', kind: 'select', options: { day: 'Tage', week: 'Wochen', month: 'Monate', year: 'Jahre' }, value: 'month' },
    { key: 'state', label: 'Bundesland', kind: 'select', options: states, value: 'BW' },
    { key: 'shift', label: 'Auf den nächsten Werktag verschieben', kind: 'switch', value: true, hint: 'aus für Kündigungsfristen' },
  ],
  run(v) {
    const start = v.text('start')
    if (!isDate(start)) return { lines: [] }
    const n = Math.max(0, Math.floor(v.num('count')))
    const unit = v.text('unit')
    const end = unit === 'day' ? addDays(start, n) : unit === 'week' ? addDays(start, 7 * n) : addMonths(start, unit === 'year' ? 12 * n : n)
    const due = v.on('shift') ? nextWorkday(end, v.text('state') as State) : end
    const names = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']
    return {
      lines: [
        { label: 'Fristbeginn', value: addDays(start, 1), kind: 'date', how: 'der Tag nach dem Ereignis, 0 Uhr' },
        { label: 'Rechnerisches Ende', value: end, kind: 'date', how: names[weekday(end) - 1] },
        { label: 'Fristende', value: due, kind: 'date', how: due === end ? names[weekday(due) - 1] : `${names[weekday(due) - 1]}, verschoben (§ 193 BGB)`, strong: true },
      ],
    }
  },
}

const vat: Calculator = {
  id: 'mehrwertsteuer', title: 'Netto, Brutto, Umsatzsteuer', group: 'money', law: '§ 12 UStG', words: 'MwSt Mehrwertsteuer',
  fields: [
    { key: 'amount', label: 'Betrag', kind: 'money', value: 1_000_00 },
    { key: 'from', label: 'Der Betrag ist', kind: 'select', options: { net: 'netto', gross: 'brutto', tax: 'die Steuer' }, value: 'net' },
    { key: 'rate', label: 'Steuersatz', kind: 'percent', value: 19 },
  ],
  run(v) {
    const amount = v.num('amount')
    const rate = v.num('rate')
    const from = v.text('from')
    const net = from === 'net' ? amount : from === 'gross' ? splitGross(amount, rate).net : rate ? round((amount * 100) / rate) : 0
    const tax = from === 'gross' ? amount - net : from === 'tax' ? amount : percentOf(net, rate)
    return { lines: [money('Netto', net, from === 'gross' ? `${eur(amount)} ÷ ${plain(1 + rate / 100)}` : undefined, from !== 'net'), money('Umsatzsteuer', tax, `${pct(rate)} von ${eur(net)}`), money('Brutto', net + tax, undefined, from !== 'gross')] }
  },
}

const annuity: Calculator = {
  id: 'annuitaet', title: 'Darlehen: Rate und Restschuld', group: 'money', law: '§ 488 BGB, § 16 PAngV', words: 'Annuität Tilgung Kredit Tilgungsplan',
  fields: [
    { key: 'amount', label: 'Darlehen', kind: 'money', value: 250_000_00 },
    { key: 'rate', label: 'Zins im Jahr', kind: 'percent', value: 3.8 },
    { key: 'kind', label: 'Art', kind: 'select', options: { annuity: 'Gleiche Raten', linear: 'Gleiche Tilgung', bullet: 'Endfällig' }, value: 'annuity' },
    { key: 'years', label: 'Laufzeit in Jahren', kind: 'number', value: 20 },
    { key: 'grace', label: 'Tilgungsfreie Monate', kind: 'number', value: 0 },
    { key: 'fixed', label: 'Zinsbindung in Jahren', kind: 'number', value: 10 },
  ],
  run(v) {
    const months = Math.min(600, Math.max(1, Math.round(v.num('years') * 12)))
    const r = assessLoan({ id: '', name: '', amount: v.num('amount'), rate: v.num('rate'), kind: v.text('kind') as 'annuity', months, grace: Math.min(months - 1, Math.round(v.num('grace'))), payout: 100, fees: 0, grant: 0, fixed: Math.min(months, Math.round(v.num('fixed') * 12)) })
    return {
      lines: [
        money(v.text('kind') === 'annuity' ? 'Rate im Monat' : 'Erste Rate', r.payment, v.text('kind') === 'annuity' ? 'Darlehen × i ÷ (1 − (1 + i)^−n), i = Jahreszins ÷ 12' : undefined, true),
        ...(r.offer.grace ? [money('Rate in der tilgungsfreien Zeit', r.gracePayment)] : []),
        money('Zinsen insgesamt', r.interest),
        ...(r.restAfterFixed ? [money(`Restschuld nach ${plain(v.num('fixed'))} Jahren`, r.restAfterFixed, undefined, true)] : []),
        { label: 'Effektivzins', value: r.effective ?? 0, kind: 'percent', how: 'monatliche Zahlung, jährliche Verzinsung' },
      ],
      table: {
        columns: [{ label: 'Jahr', kind: 'number' }, { label: 'Zinsen', kind: 'money' }, { label: 'Tilgung', kind: 'money' }, { label: 'Restschuld', kind: 'money' }],
        rows: Array.from({ length: Math.ceil(months / 12) }, (_, y) => {
          const part = r.schedule.slice(y * 12, y * 12 + 12)
          return [y + 1, sum(part.map((s) => s.interest)), sum(part.map((s) => s.repayment)), part.at(-1)!.rest]
        }),
      },
    }
  },
}

const saving: Calculator = {
  id: 'sparplan', title: 'Kapital und Sparrate', group: 'money', law: 'Zinseszins, monatliche Einzahlung', words: 'Zinseszins Sparen Endkapital Inflation',
  fields: [
    { key: 'start', label: 'Anfangskapital', kind: 'money', value: 10_000_00 },
    { key: 'monthly', label: 'Sparrate im Monat', kind: 'money', value: 300_00 },
    { key: 'rate', label: 'Rendite im Jahr', kind: 'percent', value: 4 },
    { key: 'years', label: 'Jahre', kind: 'number', value: 20 },
    { key: 'inflation', label: 'Inflation', kind: 'percent', value: 2 },
  ],
  run(v) {
    const months = Math.min(1200, Math.max(0, Math.round(v.num('years') * 12)))
    const q = (1 + v.num('rate') / 100) ** (1 / 12)
    const end = round(v.num('start') * q ** months + v.num('monthly') * (q === 1 ? months : (q ** months - 1) / (q - 1)))
    const paid = v.num('start') + v.num('monthly') * months
    return { lines: [money('Endkapital', end, `Anfangskapital × q^n + Sparrate × (q^n − 1) ÷ (q − 1), n = ${months} Monate`, true), money('Eingezahlt', paid), money('Zinsen und Erträge', end - paid, 'vor Steuern'), money('Kaufkraft heute', round(end / (1 + v.num('inflation') / 100) ** (months / 12)), `bei ${pct(v.num('inflation'))} Inflation`)] }
  },
}

export const moneyCalculators = [lateInterest, days, period, vat, annuity, saving]
