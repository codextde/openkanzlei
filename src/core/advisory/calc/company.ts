import { addMonths, today, year as yearOf } from '../../dates.ts'
import { type Cents, round } from '../../money.ts'
import { computeEst, type EstYear, type State } from '../../tax/est.ts'
import { computeGewst } from '../../tax/gewst.ts'
import { computeKst } from '../../tax/kst.ts'
import { capitalValue, lifeExpectancy, ageAt, beforeTables } from '../capital.ts'
import { partnerLossCalculator } from './property.ts'
import { type Calculator, draft2027, eur, money, pct, plain, states, taxYears } from './types.ts'

const salaryOrDividend: Calculator = {
  id: 'gehalt-ausschuettung', title: 'GmbH: Gehalt oder Ausschüttung', group: 'company', law: '§ 23 KStG, §§ 7, 11 GewStG, § 32d EStG', words: 'Geschäftsführer Dividende Gesellschafter',
  fields: [
    { key: 'year', label: 'Jahr', kind: 'select', options: taxYears, value: () => String(Math.min(2027, yearOf(today()))) },
    { key: 'amount', label: 'Betrag aus der GmbH vor Steuern', kind: 'money', value: 50_000_00 },
    { key: 'income', label: 'Übriges zu versteuerndes Einkommen', kind: 'money', value: 60_000_00 },
    { key: 'multiplier', label: 'Hebesatz der Gemeinde', kind: 'number', value: 400 },
    { key: 'joint', label: 'Zusammenveranlagung', kind: 'switch', value: false },
    { key: 'church', label: 'Kirchensteuer', kind: 'switch', value: false },
    { key: 'state', label: 'Bundesland', kind: 'select', options: states, value: 'BW', when: (v) => v.on('church') },
  ],
  run(v) {
    const year = Number(v.text('year')) as EstYear
    const amount = v.num('amount')
    const tax = (extra: Cents, dividend: Cents) => {
      const person = { church: v.on('church') ? { state: v.text('state') as State, denomination: 'ev' as const } : null, rental: [{ income: v.num('income') + extra, expenses: 0 }], capital: dividend ? { other: dividend } : undefined }
      const r = computeEst({ year, persons: v.on('joint') ? [person, {}] : [person] })
      return r.incomeTax + r.soli + r.churchTax
    }
    const base = tax(0, 0)
    const salaryTax = tax(amount, 0) - base
    const trade = computeGewst({ year, legalForm: 'corporation', profit: amount, municipalities: [{ name: '', multiplier: v.num('multiplier') }] }).tax
    const kst = computeKst({ year, profit: amount })
    const company = trade + kst.corporateTax + kst.soli
    const dividend = amount - company
    const dividendTax = tax(0, dividend) - base
    const all = company + dividendTax
    return {
      lines: [
        money('Als Gehalt: Steuer', salaryTax, `${pct(round((salaryTax / Math.max(1, amount)) * 100, 1))} von ${eur(amount)}`),
        money('Als Gehalt: bleibt', amount - salaryTax, undefined, true),
        money('Als Ausschüttung: Steuern der GmbH', company, `Gewerbesteuer ${eur(trade)}, Körperschaftsteuer ${eur(kst.corporateTax)}, Soli ${eur(kst.soli)}`),
        money('Als Ausschüttung: Steuer des Gesellschafters', dividendTax, `Abgeltungsteuer oder Tarif auf ${eur(dividend)}, was günstiger ist`),
        money('Als Ausschüttung: bleibt', amount - all, undefined, true),
        { label: 'Günstiger', value: salaryTax <= all ? `Gehalt, um ${eur(all - salaryTax)}` : `Ausschüttung, um ${eur(salaryTax - all)}`, kind: 'text', strong: true },
      ],
      notes: ['Ohne Sozialversicherung: Sie gilt nur für Geschäftsführer ohne beherrschenden Einfluss. Das Gehalt muss angemessen und vorher vereinbart sein (§ 8 Abs. 3 Satz 2 KStG).', ...(year === 2027 ? [draft2027] : [])],
    }
  },
}

const usufruct: Calculator = {
  id: 'kapitalwert', title: 'Nießbrauch, Wohnrecht, Rente: Kapitalwert', group: 'company', law: '§§ 13, 14, 16 BewG', words: 'Nießbrauch Leibrente Sterbetafel Vervielfältiger lebenslang',
  fields: [
    { key: 'yearly', label: 'Jahreswert', kind: 'money', value: 14_400_00, hint: 'bei Nießbrauch der Reinertrag' },
    { key: 'asset', label: 'Steuerwert des Gegenstands', kind: 'money', value: 480_000_00, hint: 'leer lassen bei Renten' },
    { key: 'until', label: 'Dauer', kind: 'select', options: { life: 'auf Lebenszeit', years: 'feste Jahre', forever: 'immerwährend' }, value: 'life' },
    { key: 'birth', label: 'Geboren am', kind: 'date', value: () => addMonths(today(), -65 * 12), when: (v) => v.text('until') !== 'forever' },
    { key: 'sex', label: 'Berechtigt ist', kind: 'select', options: { f: 'eine Frau', m: 'ein Mann' }, value: 'f', when: (v) => v.text('until') !== 'forever' },
    { key: 'years', label: 'Jahre', kind: 'number', value: 10, when: (v) => v.text('until') === 'years' },
    { key: 'date', label: 'Stichtag', kind: 'date', value: today },
  ],
  run(v) {
    const date = v.text('date') || today()
    const until = v.text('until') as 'life' | 'years' | 'forever'
    const r = capitalValue({ yearly: v.num('yearly'), until, years: Math.round(v.num('years')), birthDate: v.text('birth') || undefined, sex: v.text('sex') as 'f' }, date, v.num('asset') || undefined)
    const age = v.text('birth') ? ageAt(v.text('birth'), date) : 0
    return {
      lines: [
        money('Anzusetzender Jahreswert', r.yearly, r.capped ? `höchstens ${eur(v.num('asset'))} ÷ 18,6 (§ 16 BewG)` : undefined),
        { label: 'Vervielfältiger', value: r.factor, kind: 'number', how: r.source },
        money('Kapitalwert', r.value, `${eur(r.yearly)} × ${plain(r.factor)}`, true),
        ...(v.num('asset') ? [money('Wert nach Abzug', v.num('asset') - r.value, `${eur(v.num('asset'))} − ${eur(r.value)}`)] : []),
        ...(until === 'life' && v.text('birth') ? [{ label: 'Alter und Lebenserwartung', value: `${age} Jahre, noch ${plain(lifeExpectancy(age, v.text('sex') as 'f', date))} Jahre`, kind: 'text' as const }] : []),
      ],
      notes: beforeTables(date) ? ['Hinterlegt sind die Tabellen ab 2026. Für frühere Stichtage gilt das BMF-Schreiben des jeweiligen Jahres.'] : ['Stirbt die berechtigte Person früh, wird die Steuer nach der wirklichen Dauer berichtigt (§ 14 Abs. 2 BewG).'],
    }
  },
}
export const companyCalculators = [salaryOrDividend, usufruct, partnerLossCalculator]
