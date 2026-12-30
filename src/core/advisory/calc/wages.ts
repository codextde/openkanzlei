import { endOfMonth, formatDate, startOfMonth, today, weekday, addDays, diffDays, daysInMonth, month as monthOf, year as yearOf } from '../../dates.ts'
import { type Cents, percentOf, round, sum } from '../../money.ts'
import { attachable } from '../../payroll/attach.ts'
import { kug } from '../../payroll/kug.ts'
import { yearParams } from '../../payroll/params.ts'
import { svBeitraege, svParams, type SvYear } from '../../payroll/sv.ts'
import { computeEst, type EstYear, type State } from '../../tax/est.ts'
import { type Calculator, draft2027, eur, money, pct, plain, states, taxYears } from './types.ts'

const thisYear = () => String(Math.min(2027, Math.max(2025, yearOf(today()))))
const branchNames: Record<string, string> = { kv: 'Krankenversicherung', kvZusatz: 'Zusatzbeitrag', pv: 'Pflegeversicherung', rv: 'Rentenversicherung', alv: 'Arbeitslosenversicherung', u1: 'Umlage U1 (Krankheit)', u2: 'Umlage U2 (Mutterschaft)', insolvenzgeld: 'Insolvenzgeldumlage', pauschsteuer: 'Pauschsteuer' }

const minijob: Calculator = {
  id: 'minijob', title: 'Minijob: Kosten für den Arbeitgeber', group: 'wages', law: '§ 8 SGB IV, § 249b SGB V, § 172 SGB VI, § 40a Abs. 2 EStG', words: '603 633 Geringfügigkeit Aushilfe Pauschalabgaben',
  fields: [
    { key: 'year', label: 'Jahr', kind: 'select', options: taxYears, value: thisYear },
    { key: 'pay', label: 'Verdienst im Monat', kind: 'money', value: 600_00 },
    { key: 'household', label: 'Privathaushalt', kind: 'switch', value: false },
    { key: 'pension', label: 'Rentenversicherungspflichtig', kind: 'switch', value: true, hint: 'aus: auf Antrag befreit' },
    { key: 'levy', label: 'Umlage U1 fällig', kind: 'switch', value: true, hint: 'bis 30 Beschäftigte' },
    { key: 'accident', label: 'Unfallversicherung', kind: 'percent', value: 1.6 },
  ],
  run(v) {
    const year = Number(v.text('year')) as SvYear
    const p = yearParams(year)
    const home = v.on('household')
    const rates = home ? p.minijob.privathaushalt : p.minijob.gewerblich
    const pay = v.num('pay')
    if (pay > p.minijob.grenzeMonat) return { lines: [money('Grenze im Monat', p.minijob.grenzeMonat, undefined, true)], notes: [`Der Verdienst liegt über der Geringfügigkeitsgrenze von ${eur(p.minijob.grenzeMonat)}. Bis ${eur(p.midijob.obergrenze)} gilt der Übergangsbereich.`] }
    const r = svBeitraege({ params: svParams(year), personengruppe: home ? '209' : '109', beitragsgruppe: v.on('pension') ? '6100' : '6500', svTage: 30, laufend: pay, u1: v.on('levy') ? rates.u1 : undefined, u2: rates.u2, pauschsteuer: true, privathaushalt: home, insolvenzgeldumlage: !home })
    const accident = percentOf(pay, v.num('accident'))
    const all = sum(r.zeilen.map((z) => z.arbeitgeber)) + accident
    return {
      lines: [
        money('Verdienst', pay),
        ...r.zeilen.filter((z) => z.arbeitgeber).map((z) => money(branchNames[z.branch]!, z.arbeitgeber, `${pct(round((z.arbeitgeber / Math.max(1, z.basis)) * 100, 2))} von ${eur(z.basis)}`)),
        money('Unfallversicherung', accident, `${pct(v.num('accident'))} von ${eur(pay)}`),
        money('Kosten im Monat', pay + all, `${eur(pay)} + ${eur(all)} Abgaben`, true),
        money('Kosten im Jahr', 12 * (pay + all)),
        money('Auszahlung', pay - r.arbeitnehmer, r.arbeitnehmer ? `${eur(pay)} − ${eur(r.arbeitnehmer)} eigener Rentenbeitrag` : 'ohne Abzug'),
        money('Grenze im Monat', p.minijob.grenzeMonat),
      ],
    }
  },
}

const midijob: Calculator = {
  id: 'midijob', title: 'Midijob: Beiträge im Übergangsbereich', group: 'wages', law: '§ 20 Abs. 2, 2a SGB IV', words: 'Gleitzone 2000',
  fields: [
    { key: 'year', label: 'Jahr', kind: 'select', options: taxYears, value: thisYear },
    { key: 'pay', label: 'Verdienst im Monat', kind: 'money', value: 1_200_00 },
    { key: 'extra', label: 'Zusatzbeitrag der Krankenkasse', kind: 'percent', value: 2.9 },
    { key: 'childless', label: 'Kinderlos (ab 23 Jahren)', kind: 'switch', value: false },
  ],
  run(v) {
    const year = Number(v.text('year')) as SvYear
    const params = svParams(year)
    const pay = v.num('pay')
    const inside = pay > params.geringfuegigkeitsgrenze && pay <= params.midijobObergrenze
    const calc = (zone: boolean) => svBeitraege({ params, personengruppe: '101', beitragsgruppe: '1111', svTage: 30, laufend: pay, zusatzbeitrag: v.num('extra'), kinderlos: v.on('childless'), uebergangsbereich: zone })
    const r = calc(inside)
    const full = calc(false)
    return {
      lines: [
        ...r.zeilen.filter((z) => z.arbeitnehmer || z.arbeitgeber).filter((z) => z.branch !== 'insolvenzgeld').map((z) => ({ label: branchNames[z.branch]!, value: `${eur(z.arbeitnehmer)} / ${eur(z.arbeitgeber)}`, kind: 'text' as const, how: 'Arbeitnehmer / Arbeitgeber' })),
        money('Beitrag Arbeitnehmer', r.arbeitnehmer, inside ? `beitragspflichtig ${eur(r.zeilen.find((z) => z.branch === 'rv')!.basisArbeitnehmer)}` : undefined, true),
        money('Beitrag Arbeitgeber', r.arbeitgeber, inside ? `Gesamtbeitrag aus ${eur(r.zeilen.find((z) => z.branch === 'rv')!.basis)} − Anteil Arbeitnehmer` : undefined, true),
        money('Ersparnis Arbeitnehmer', full.arbeitnehmer - r.arbeitnehmer, `${eur(full.arbeitnehmer)} ohne Übergangsbereich − ${eur(r.arbeitnehmer)}`),
        money('Kosten für den Arbeitgeber', pay + r.arbeitgeber, 'Verdienst + Beitrag Arbeitgeber, ohne Umlagen und Unfallversicherung'),
      ],
      notes: inside ? [`Übergangsbereich ${eur(params.geringfuegigkeitsgrenze + 1)} bis ${eur(params.midijobObergrenze)}, Faktor F ${plain(params.faktorF)}.`] : [`Der Verdienst liegt nicht im Übergangsbereich (${eur(params.geringfuegigkeitsgrenze + 1)} bis ${eur(params.midijobObergrenze)}); gerechnet sind volle Beiträge.`],
    }
  },
}

const redundancy: Calculator = {
  id: 'abfindung', title: 'Abfindung nach Steuern', group: 'wages', law: '§ 34 Abs. 1, 2 Nr. 2 EStG', words: 'Fünftelregelung Entlassung',
  fields: [
    { key: 'year', label: 'Jahr der Zahlung', kind: 'select', options: taxYears, value: thisYear },
    { key: 'payment', label: 'Abfindung', kind: 'money', value: 50_000_00 },
    { key: 'wages', label: 'Übriger Bruttolohn im Jahr', kind: 'money', value: 30_000_00 },
    { key: 'other', label: 'Andere Einkünfte im Jahr', kind: 'money', value: 0 },
    { key: 'insurance', label: 'Abziehbare Vorsorge und Sonderausgaben', kind: 'money', value: 6_000_00 },
    { key: 'joint', label: 'Zusammenveranlagung', kind: 'switch', value: false },
    { key: 'church', label: 'Kirchensteuer', kind: 'switch', value: false },
    { key: 'state', label: 'Bundesland', kind: 'select', options: states, value: 'BW', when: (v) => v.on('church') },
  ],
  run(v) {
    const year = Number(v.text('year')) as EstYear
    const calc = (extraordinary: Cents, extraWages: Cents) => {
      const person = { employment: { wages: v.num('wages') + extraWages, extraordinary }, rental: v.num('other') ? [{ income: v.num('other'), expenses: 0 }] : undefined, church: v.on('church') ? { state: v.text('state') as State, denomination: 'ev' as const } : null }
      const r = computeEst({ year, persons: v.on('joint') ? [person, {}] : [person], deductions: { other: v.num('insurance') } })
      return r.incomeTax + r.soli + r.churchTax
    }
    const payment = v.num('payment')
    const without = calc(0, 0)
    const fifth = calc(payment, 0)
    const normal = calc(0, payment)
    return {
      lines: [
        money('Abfindung', payment),
        money('Steuer im Jahr ohne Abfindung', without),
        money('Steuer im Jahr mit Fünftelregelung', fifth, '5 × (Steuer auf übriges Einkommen + ⅕ der Abfindung − Steuer auf übriges Einkommen)'),
        money('Steuer auf die Abfindung', fifth - without, `${eur(fifth)} − ${eur(without)}`),
        money('Abfindung nach Steuern', payment - (fifth - without), undefined, true),
        money('Vorteil der Fünftelregelung', normal - fifth, `ohne sie wären es ${eur(normal - without)}`),
      ],
      notes: ['Seit 2025 zieht der Arbeitgeber die Lohnsteuer ohne Fünftelregelung ab. Den Vorteil gibt es erst mit der Steuererklärung.', 'Voraussetzung ist die Zusammenballung in einem Jahr. Auf echte Abfindungen fallen keine Sozialbeiträge an.', ...(year === 2027 ? [draft2027] : [])],
    }
  },
}

const sickPay: Calculator = {
  id: 'krankengeld', title: 'Krankengeld', group: 'wages', law: '§§ 47, 48 SGB V', words: 'arbeitsunfähig Lohnfortzahlung',
  fields: [
    { key: 'year', label: 'Jahr', kind: 'select', options: taxYears, value: thisYear },
    { key: 'gross', label: 'Brutto im letzten Monat', kind: 'money', value: 3_600_00 },
    { key: 'net', label: 'Netto im letzten Monat', kind: 'money', value: 2_350_00 },
    { key: 'once', label: 'Einmalzahlungen der letzten zwölf Monate (brutto)', kind: 'money', value: 0 },
    { key: 'childless', label: 'Kinderlos (ab 23 Jahren)', kind: 'switch', value: false },
    { key: 'days', label: 'Kalendertage', kind: 'number', value: 30 },
  ],
  run(v) {
    const p = svParams(Number(v.text('year')) as SvYear)
    const limit = round(p.bbgKvJahr / 360)
    const gross = round(v.num('gross') / 30)
    const net = round(v.num('net') / 30)
    const extra = round(v.num('once') / 360)
    const base = Math.min(gross + extra, limit)
    const seventy = percentOf(base, 70)
    const netWithOnce = gross ? net + round((net / gross) * extra) : net
    const ninety = percentOf(netWithOnce, 90)
    const daily = Math.min(seventy, ninety, net)
    const rate = round((p.rv + p.alv + p.pv) / 2 + (v.on('childless') ? p.pvKinderlos : 0), 2)
    const deduction = percentOf(daily, rate)
    return {
      lines: [
        money('Regelentgelt am Tag', base, `${eur(v.num('gross'))} ÷ 30${extra ? ` + ${eur(v.num('once'))} ÷ 360` : ''}, höchstens ${eur(limit)}`),
        money('70 % vom Brutto', seventy, `70 % × ${eur(base)}`),
        money('90 % vom Netto', ninety, `90 % × ${eur(netWithOnce)}`),
        ...(extra ? [money('Netto am Tag als Obergrenze', net, `${eur(v.num('net'))} ÷ 30`)] : []),
        money('Krankengeld am Tag', daily, 'der niedrigste Wert', true),
        money('Eigene Beiträge am Tag', deduction, `${pct(rate)} für Rente, Arbeitslosigkeit, Pflege`),
        money('Auszahlung am Tag', daily - deduction, undefined, true),
        money(`Auszahlung für ${plain(v.num('days'))} Tage`, round((daily - deduction) * v.num('days'))),
      ],
      notes: ['Der Arbeitgeber zahlt zuerst bis zu sechs Wochen Lohn weiter (§ 3 EFZG). Krankengeld gibt es für dieselbe Krankheit höchstens 78 Wochen in drei Jahren.', 'Krankengeld ist steuerfrei, erhöht aber den Steuersatz (§ 32b EStG).', ...(v.text('year') === '2027' ? ['Endet das Arbeitsverhältnis während der Krankheit, gelten ab 2027 niedrigere Sätze (§ 47 Abs. 2a SGB V); das ist hier nicht gerechnet.'] : [])],
    }
  },
}

const partialMonth: Calculator = {
  id: 'teilmonat', title: 'Gehalt für einen Teilmonat', group: 'wages', law: '§ 611a BGB, § 191 BGB; Methode nach Vertrag oder Übung', words: 'Eintritt Austritt anteilig kurzer Monat',
  fields: [
    { key: 'pay', label: 'Monatsgehalt', kind: 'money', value: 3_600_00 },
    { key: 'from', label: 'Erster Tag', kind: 'date', value: () => addDays(startOfMonth(today()), 14) },
    { key: 'to', label: 'Letzter Tag', kind: 'date', value: () => endOfMonth(today()) },
    { key: 'hours', label: 'Stunden je Woche', kind: 'number', value: 40 },
  ],
  run(v) {
    const from = v.text('from')
    const to = v.text('to')
    const pay = v.num('pay')
    if (!from || !to || to < from || from.slice(0, 7) !== to.slice(0, 7)) return { lines: [], notes: ['Beide Tage müssen im selben Monat liegen.'] }
    const all = daysInMonth(yearOf(from), monthOf(from))
    const days = diffDays(from, to) + 1
    const work = (a: string, b: string) => Array.from({ length: diffDays(a, b) + 1 }, (_, i) => addDays(a, i)).filter((d) => weekday(d) < 6).length
    const workAll = work(startOfMonth(from), endOfMonth(from))
    const workDays = work(from, to)
    const thirty = days === all ? 30 : days
    const hourly = round((pay * 3) / (v.num('hours') * 13))
    return {
      lines: [
        money('Nach Kalendertagen', round((pay * days) / all), `${eur(pay)} × ${days} ÷ ${all}`, true),
        money('Nach Dreißigsteln', round((pay * Math.min(30, thirty)) / 30), `${eur(pay)} × ${Math.min(30, thirty)} ÷ 30`),
        money('Nach Arbeitstagen', round((pay * workDays) / workAll), `${eur(pay)} × ${workDays} ÷ ${workAll} (Montag bis Freitag, Feiertage zählen mit)`),
        money('Stundenlohn', hourly, `${eur(pay)} × 3 ÷ 13 ÷ ${plain(v.num('hours'))}`),
        { label: 'Zeitraum', value: `${formatDate(from)} bis ${formatDate(to)}`, kind: 'text' },
      ],
      notes: ['Steht nichts im Arbeits- oder Tarifvertrag, sind alle drei Wege vertretbar; für alle Beschäftigten gilt derselbe. In der Sozialversicherung zählen Kalendertage.'],
    }
  },
}

const shortTime: Calculator = {
  id: 'kurzarbeit', title: 'Kurzarbeitergeld', group: 'wages', law: '§§ 95 ff., 105, 106, 153 SGB III', words: 'KuG Kurzarbeit',
  fields: [
    { key: 'year', label: 'Jahr', kind: 'select', options: { 2026: '2026', 2027: '2027' }, value: () => String(Math.max(2026, Number(thisYear()))) },
    { key: 'target', label: 'Soll-Entgelt im Monat', kind: 'money', value: 3_600_00 },
    { key: 'actual', label: 'Ist-Entgelt im Monat', kind: 'money', value: 1_800_00 },
    { key: 'cls', label: 'Steuerklasse', kind: 'select', options: { 1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI' }, value: '1' },
    { key: 'child', label: 'Mit Kind (67 %)', kind: 'switch', value: false },
  ],
  run(v) {
    const r = kug(v.num('target'), v.num('actual'), Number(v.text('year')), Number(v.text('cls')), v.on('child'))
    return {
      lines: [money('Kurzarbeitergeld', r.amount, r.how.slice(0, 2).join('; '), true), money('Ausfall brutto', Math.max(0, v.num('target') - v.num('actual'))), money('Fiktives Entgelt für die Beiträge', r.fictive, '80 % des Ausfalls; die Beiträge trägt der Arbeitgeber allein')],
      notes: ['Voraussetzung ist die Anzeige bei der Agentur für Arbeit; ein Drittel der Beschäftigten muss mehr als 10 % Lohn verlieren (§ 96 SGB III).'],
    }
  },
}

const attachment: Calculator = {
  id: 'pfaendung', title: 'Pfändbarer Lohn', group: 'wages', law: '§§ 850c, 850e ZPO', words: 'Pfändungstabelle Freibetrag Gläubiger',
  fields: [
    { key: 'net', label: 'Pfändbares Netto im Monat', kind: 'money', value: 2_600_00, hint: 'nach Steuer und Beiträgen, ohne unpfändbare Teile (§ 850a ZPO)' },
    { key: 'dependants', label: 'Unterhaltspflichten', kind: 'select', options: { 0: 'keine', 1: '1', 2: '2', 3: '3', 4: '4', 5: '5 und mehr' }, value: '0' },
    { key: 'date', label: 'Monat der Zahlung', kind: 'date', value: today },
  ],
  run(v) {
    const amount = attachable(v.num('net'), Number(v.text('dependants')), v.text('date').slice(0, 7))
    return { lines: [money('Pfändbar', amount, undefined, true), money('Dem Schuldner bleiben', v.num('net') - amount, `${eur(v.num('net'))} − ${eur(amount)}`)], notes: ['Die Beträge ändern sich jedes Jahr zum 1. Juli. Für Unterhalt gilt § 850d ZPO.'] }
  },
}

export const wageCalculators = [minijob, midijob, redundancy, sickPay, partialMonth, shortTime, attachment]
