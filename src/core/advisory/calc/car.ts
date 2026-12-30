import params from '../../../data/lohn/params.json'
import { today, year as yearOf } from '../../dates.ts'
import { type Cents, percentOf, round } from '../../money.ts'
import { commutingAllowance, estParams } from '../../tax/est.ts'
import { type Calculator, draft2027, eur, money, pct, plain, taxYears } from './types.ts'

const kfz = params.jahre['2027'].kfz
/** § 6 Abs. 1 Nr. 4 EStG: part of the list price that counts. */
export function listPriceShare(drive: string, price: Cents, bought: string): { share: number; reason: string } {
  if (drive === 'electric') {
    const rule = kfz.elektro.find((r) => bought >= r.angeschafftAb && bought <= r.angeschafftBis)
    if (rule && price <= rule.listenpreisMax) return { share: 0.25, reason: `ein Viertel, Listenpreis bis ${eur(rule.listenpreisMax)}` }
    return bought >= '2019-01-01' && bought <= '2030-12-31' ? { share: 0.5, reason: 'die Hälfte, der Listenpreis liegt über der Grenze für das Viertel' } : { share: 1, reason: 'voller Listenpreis' }
  }
  if (drive === 'hybrid') return kfz.halbeBemessung.some((r) => bought >= r.angeschafftAb && bought <= r.angeschafftBis) ? { share: 0.5, reason: 'die Hälfte für begünstigte Plug-in-Hybride' } : { share: 1, reason: 'voller Listenpreis' }
  return { share: 1, reason: 'voller Listenpreis' }
}

const companyCar: Calculator = {
  id: 'firmenwagen', title: 'Firmenwagen: 1 % oder Fahrtenbuch', group: 'car', law: '§ 6 Abs. 1 Nr. 4, § 8 Abs. 2 EStG', words: 'Dienstwagen E-Auto geldwerter Vorteil Elektro',
  fields: [
    { key: 'user', label: 'Fahrer', kind: 'select', options: { employee: 'Arbeitnehmer', owner: 'Unternehmer' }, value: 'employee' },
    { key: 'price', label: 'Bruttolistenpreis', kind: 'money', value: 48_500_00, hint: 'bei der Erstzulassung, mit Sonderausstattung' },
    { key: 'drive', label: 'Antrieb', kind: 'select', options: { fuel: 'Verbrenner', electric: 'Elektro oder Brennstoffzelle', hybrid: 'Plug-in-Hybrid, begünstigt' }, value: 'electric' },
    { key: 'bought', label: 'Angeschafft oder überlassen am', kind: 'date', value: today, when: (v) => v.text('drive') !== 'fuel' },
    { key: 'km', label: 'Entfernung zur Arbeit in km', kind: 'number', value: 18 },
    { key: 'days', label: 'Fahrten zur Arbeit im Monat', kind: 'number', value: 15, hint: '15 und mehr: 0,03 % im Monat; weniger: 0,002 % je Fahrt' },
    { key: 'costs', label: 'Kosten im Jahr ohne Abschreibung', kind: 'money', value: 4_200_00 },
    { key: 'write', label: 'Abschreibung oder Leasing im Jahr', kind: 'money', value: 8_000_00 },
    { key: 'total', label: 'Gefahrene km im Jahr', kind: 'number', value: 24_000 },
    { key: 'private', label: 'Davon privat (ohne Arbeitsweg)', kind: 'number', value: 6_000 },
    { key: 'rate', label: 'Persönlicher Steuersatz', kind: 'percent', value: 42 },
  ],
  run(v) {
    const { share, reason } = listPriceShare(v.text('drive'), v.num('price'), v.text('bought') || today())
    const base = Math.floor((v.num('price') * share) / 100_00) * 100_00
    const owner = v.text('user') === 'owner'
    const km = Math.floor(v.num('km'))
    const trips = v.num('days')
    const own = percentOf(base, 1)
    const perTrip = trips < 15 && !owner
    const commute = perTrip ? round((base * 0.002 * km * trips) / 100) : round((base * 0.03 * km) / 100)
    const year = Math.min(2027, Math.max(2025, yearOf(today())))
    const allowance = commutingAllowance({ days: trips * 12, km, byCar: true }, year)
    const costs = v.num('costs') + v.num('write')
    // For the owner the commute only counts above the Entfernungspauschale, and never more than the cost (Kostendeckelung).
    const flat = owner ? Math.min(12 * own + 12 * commute, costs) - Math.min(allowance, 12 * commute) : 12 * (own + commute)
    const bookCosts = v.num('costs') + round(v.num('write') * share)
    const commuteKm = 2 * km * trips * 12
    const total = Math.max(1, v.num('total'))
    const logbook = round((bookCosts * (v.num('private') + commuteKm)) / total) - (owner ? Math.min(allowance, round((bookCosts * commuteKm) / total)) : 0)
    const tax = (amount: Cents) => percentOf(amount, v.num('rate'))
    const flatLabel = owner ? 'Entnahme und nicht abziehbar im Jahr' : 'Geldwerter Vorteil im Jahr'
    return {
      lines: [
        money('Bemessung', base, `${eur(v.num('price'))} × ${plain(share)}, auf volle 100 € abgerundet: ${reason}`),
        money('Privatfahrten im Monat', own, `1 % × ${eur(base)}`),
        money('Arbeitsweg im Monat', commute, perTrip ? `0,002 % × ${eur(base)} × ${km} km × ${trips} Fahrten` : `0,03 % × ${eur(base)} × ${km} km`),
        money(`1-%-Regel: ${flatLabel}`, flat, owner ? `12 × ${eur(own + commute)}, höchstens Kosten von ${eur(costs)}, ohne Entfernungspauschale von ${eur(Math.min(allowance, 12 * commute))}` : `12 × ${eur(own + commute)}`, true),
        money(`Fahrtenbuch: ${flatLabel}`, logbook, `${eur(bookCosts)} × (${plain(v.num('private'))} + ${plain(commuteKm)}) km ÷ ${plain(total)} km${owner ? ` − Entfernungspauschale` : ''}`, true),
        money('Steuer im Jahr mit 1 %', tax(flat), pct(v.num('rate'))),
        money('Steuer im Jahr mit Fahrtenbuch', tax(logbook), pct(v.num('rate'))),
        { label: 'Günstiger', value: flat <= logbook ? '1-%-Regel' : 'Fahrtenbuch', kind: 'text', strong: true },
      ],
      notes: [...(share < 1 && v.num('write') ? ['Beim Fahrtenbuch zählt auch die Abschreibung oder Leasingrate nur mit diesem Anteil.'] : []), ...(owner ? ['Die 1-%-Regel setzt mehr als 50 % betriebliche Nutzung voraus. Umsatzsteuer auf die Privatnutzung ist nicht enthalten.'] : ['Sozialbeiträge auf den geldwerten Vorteil kommen unterhalb der Beitragsbemessungsgrenzen dazu.'])],
    }
  },
}

const commute: Calculator = {
  id: 'pendler', title: 'Entfernungspauschale', group: 'car', law: '§ 9 Abs. 1 Satz 3 Nr. 4, Abs. 2 EStG', words: 'Pendlerpauschale Arbeitsweg Kilometer',
  fields: [
    { key: 'year', label: 'Jahr', kind: 'select', options: taxYears, value: () => String(Math.min(2027, yearOf(today()))) },
    { key: 'km', label: 'Entfernung in km (einfach)', kind: 'number', value: 24 },
    { key: 'days', label: 'Tage im Büro', kind: 'number', value: 150 },
    { key: 'home', label: 'Tage im Homeoffice', kind: 'number', value: 70 },
    { key: 'car', label: 'Mit dem Auto', kind: 'switch', value: true, hint: 'sonst gilt der Höchstbetrag' },
    { key: 'ticket', label: 'Bus und Bahn im Jahr', kind: 'money', value: 0 },
    { key: 'other', label: 'Übrige Werbungskosten', kind: 'money', value: 0 },
    { key: 'rate', label: 'Persönlicher Steuersatz', kind: 'percent', value: 35 },
  ],
  run(v) {
    const year = Number(v.text('year'))
    const p = estParams(year)
    const km = Math.floor(v.num('km'))
    const amount = commutingAllowance({ days: v.num('days'), km, byCar: v.on('car'), publicTransport: v.num('ticket') }, year)
    const home = Math.min(v.num('home') * p.homeOffice.perDay, p.homeOffice.max)
    const all = amount + home + v.num('other')
    const above = Math.max(0, all - p.employeeLumpSum)
    const { firstKm, fromKm21 } = p.commuting
    return {
      lines: [
        money('Entfernungspauschale', amount, firstKm === fromKm21 ? `${plain(v.num('days'))} Tage × ${km} km × ${eur(firstKm)}` : `${plain(v.num('days'))} Tage × (${Math.min(20, km)} km × ${eur(firstKm)} + ${Math.max(0, km - 20)} km × ${eur(fromKm21)})`, true),
        money('Homeoffice-Pauschale', home, `${plain(v.num('home'))} Tage × ${eur(p.homeOffice.perDay)}, höchstens ${eur(p.homeOffice.max)}`),
        money('Werbungskosten', all),
        money('Über dem Arbeitnehmer-Pauschbetrag', above, `${eur(all)} − ${eur(p.employeeLumpSum)}`),
        money('Steuerersparnis', percentOf(above, v.num('rate')), `${pct(v.num('rate'))} × ${eur(above)}`, true),
      ],
      notes: [...(v.on('car') ? [] : [`Ohne Auto sind höchstens ${eur(p.commuting.capWithoutCar)} im Jahr abziehbar, höhere Ticketkosten zählen voll.`]), ...(year === 2027 ? [draft2027] : [])],
    }
  },
}
export const carCalculators = [companyCar, commute]
