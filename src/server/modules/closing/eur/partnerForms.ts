import { type Cents, sum } from '../../../../core/money.ts'
import type { Client } from '../../../module.ts'
import type { Shareholder } from '../shareholders.ts'
import { electricLabel, groupSections } from './aveuer.ts'
import { type FormRow, type FormSection, forms, type RawValue, rowOf } from './form.ts'
import { debtInterestNr, depreciationNr, isCar, type Move, namesOf, type Part } from './partnerParts.ts'

/** Whose annex it is. */
export interface Who {
  client: Client
  businessId: string
  shareholder: Shareholder
  name: string
}
const fact = (id: string, line: number, kz: string | null, label: string, text: string | null): FormRow => ({ id: `head.${id}`, line, kz, label, amount: null, text: text ?? '' })
/** The annex SE begins with the number of the partner, the others with the name of the partnership. */
export function headSection({ client, businessId, shareholder, name }: Who, number: number, more: FormRow[] = []): FormSection {
  const at = number === 1 ? 2 : 1
  return {
    title: 'Allgemeine Angaben',
    rows: [
      fact('number', number, null, 'Nummer des Beteiligten (lt. Zeile 3 der Anlage FB)', shareholder.number === null ? null : String(shareholder.number)), fact('firm', at, null, 'Name der Gesellschaft', client.name), fact('firmTax', at + 1, null, 'Steuernummer der Gesellschaft', client.taxNumber), fact('firmId', at + 2, null, 'Wirtschafts-Identifikationsnummer', businessId),
      fact('name', 5, '010', 'Name des Beteiligten', name), fact('tax', 6, '012', 'Steuernummer des Beteiligten', shareholder.taxNumber), fact('id', 6, '014', 'Identifikationsnummer', shareholder.taxId), ...more,
    ].sort((a, b) => a.line! - b.line!),
  }
}

const incomeKz: Record<string, string> = { '4000': '200', '4100': '204', '4200': '202', '4300': '206', '4700': '106', '4800': '140', '4810': '141' }
/** Refused costs of the ways to the business: the form shows the costs and the allowance that stays. */
export const commuteNr = '5600'
const vat: Record<string, string> = { '5800': '185', '5810': '186' }
const others = '183'
const disposal = '135'

/** Kennzahl of the annex SE; costs without a line of their own go to the other costs. */
function kzOf(m: Move, hasCar: boolean): string {
  if (m.side === 'income') return incomeKz[m.nr]!
  if (vat[m.nr]) return vat[m.nr]!
  if (m.nr === depreciationNr) return { '0200': '136', '0300': '130' }[m.other] ?? others
  // The form parts travel and insurance further than the accounts do. The text decides and stands beside the amount.
  const byCar = Boolean(m.carId) || isCar(m.text) || /\bkm\b|kilometer/i.test(m.text)
  if (m.nr === '5300') return byCar && !hasCar ? '147' : '146'
  if (m.nr === '5200' || (m.nr === '5400' && /gebäude|grundstück/i.test(m.text))) return '151'
  if (m.nr === '5400') return byCar && hasCar ? '145' : '223'
  return m.other < '0500' ? disposal : others
}

/** Special income and costs as in the annex SE. `open`: interest that § 4 Abs. 4a EStG can refuse, `added`: what it does refuse. `commute`: costs of the ways to the business. */
export function specialSections(who: Who, moves: Move[], parts: Part[], interest: { open: Cents; added: Cents }, commute: Cents, year: string, formYear: string): FormSection[] {
  const hasCar = parts.some((p) => p.account === '0300' && isCar(p.name))
  const amounts = new Map<string, Cents>()
  const names = new Map<string, { name: string }[]>()
  const put = (kz: string, amount: Cents) => void amounts.set(kz, (amounts.get(kz) ?? 0) + amount)
  for (const m of moves) {
    if (m.nr === debtInterestNr || m.nr === commuteNr) continue
    const kz = kzOf(m, hasCar)
    put(kz, m.amount)
    if (m.nr !== depreciationNr) names.set(kz, [...(names.get(kz) ?? []), { name: m.text }])
  }
  const debt = sum(moves.filter((m) => m.nr === debtInterestNr).map((m) => m.amount))
  const open = Math.min(debt, interest.open)
  put('234', open)
  put('232', debt - open)
  // An asset leaves at its book value: income and cost of the same amount.
  const gone = parts.filter((p) => p.left)
  const neutral = sum(gone.map((p) => p.left)) - (amounts.get(disposal) ?? 0)
  put('102', neutral)
  put(disposal, neutral)
  if (gone.length) names.set('102', gone)

  const refused = -sum(moves.filter((m) => m.nr === commuteNr).map((m) => m.amount)) || 0
  put('142', commute)
  put('176', commute - refused)
  const [income, costs] = forms.se.slice(0, 2).map((s) => sum(s.rows.map((r) => (r.kz && r.kind !== 'sum' ? (r.sign === '−' ? -1 : 1) * (amounts.get(r.kz) ?? 0) : 0)))) as [Cents, Cents]
  const result = income - costs
  const sums: Record<string, Cents> = { 'se.159': income, 'se.199': costs, 'se.income': income, 'se.costs': costs, 'se.290': result, 'se.293': result, 'se.271': interest.added, 'se.219': result + interest.added, 'se.transfer': result + interest.added }
  const land = parts.some((p) => p.left && p.account < '0300')
  return [
    headSection(who, 1, [fact('land', 7, '120', 'Grundstücke entnommen oder veräußert', land ? 'Ja' : 'Nein')]),
    ...forms.se.map((s, i) => ({
      title: s.title,
      rows: s.rows.filter((r) => r.line[formYear]).map((r) => rowOf(r, year, formYear, sums[r.id] ?? (i < 2 && r.kz ? (amounts.get(r.kz) ?? 0) : 0), i < 2 && r.kz && names.has(r.kz) ? { note: namesOf(names.get(r.kz)!) } : {})),
    })),
  ]
}

const groupOf = (p: Part): string => ({ '0100': 'land', '0200': 'building', '0400': 'shares' })[p.account] ?? (isCar(p.name) ? 'car' : 'other')
const fields: Record<string, keyof Part> = { cost: 'cost', opening: 'opening', additions: 'added', written: 'written', disposals: 'left', closing: 'closing' }

/** Line 50 of the annex AVSE; empty while a car has no drive. */
export function electricAnswer(parts: Part[]): string {
  const cars = parts.filter((p) => groupOf(p) === 'car')
  if (cars.some((p) => p.drive && p.drive !== 'normal')) return 'Ja'
  return cars.length && cars.every((p) => p.drive) ? 'Nein' : ''
}

/** The partner's own assets as in the annex AVSE. */
export function assetSections(who: Who, parts: Part[], year: string): FormSection[] {
  const groups = [...forms.aveuer.map((g) => ({ ...g, rows: g.rows.map((r, i) => ({ ...r, line: forms.avse.first[g.id]! + i })) })), forms.avse.current]
  const sections = groupSections(groups, 'avse', year, (group, field) => (fields[field] ? sum(parts.filter((p) => groupOf(p) === group).map((p) => p[fields[field]!] as Cents)) : 0))
  groups.forEach((g, i) => {
    const first = sections[i]!.rows.find((r) => r.amount && r.kind !== 'sum')
    if (first) first.note = namesOf(parts.filter((p) => groupOf(p) === g.id))
    if (g.id === 'car') sections[i]!.rows.push({ id: 'avse.407', line: 50, kz: '407', label: electricLabel, amount: null, text: electricAnswer(parts) })
  })
  return [headSection(who, 4), ...sections]
}

const valueOf = (p: Part): string => ({ '0100': 'intangible', '0200': 'land', '0300': 'building', '0500': 'current', '0600': 'other' })[p.account] ?? (isCar(p.name) ? 'car' : 'movable')
/** A lower value counts with the other sign on its own side of the form. */
const isLess = (p: Part): boolean => (p.opening + p.added || p.written) < 0

/** Added and lower values as in the annex ER: start, neutral change and change of the profit. */
export function supplementSections(who: Who, parts: Part[]): FormSection[] {
  const columns = ['zu Beginn', 'gewinnneutrale Zu- und Abgänge', 'gewinnwirksame Änderung']
  const side = (title: string, key: 'more' | 'less', total: { line: number; kz: string }): { section: FormSection; change: Cents } => {
    const sign = key === 'less' ? -1 : 1
    const own = parts.filter((p) => isLess(p) === (key === 'less'))
    const rowsOf = (raw: RawValue): FormRow[] => {
      const list = own.filter((p) => valueOf(p) === raw.id)
      const values = [sum(list.map((p) => p.opening)), sum(list.map((p) => p.added)), -sum(list.map((p) => p.written + p.left))].map((n) => sign * n || 0)
      const first = values.findIndex(Boolean)
      return columns.flatMap((column, i) => {
        const kz = raw[key]!.kz[i]
        return kz ? [{ id: `er.${kz}`, line: raw[key]!.line, kz, label: `${raw.label}, ${column}`, amount: values[i]!, ...(i === first ? { note: namesOf(list) } : {}) }] : []
      })
    }
    const change = -sign * sum(own.map((p) => p.written + p.left)) || 0
    return { change, section: { title, rows: [...forms.er.filter((r) => r[key]).flatMap(rowsOf), { id: `er.${total.kz}`, line: total.line, kz: total.kz, label: 'Gesamtsumme', sign: '=', kind: 'sum', amount: change }] } }
  }
  const [more, less] = [side('Mehrbeträge', 'more', { line: 21, kz: '810' }), side('Minderbeträge', 'less', { line: 35, kz: '820' })]
  const row = (line: number, kz: string | null, label: string, amount: Cents, extra: Partial<FormRow> = {}): FormRow => ({ id: `er.${kz ?? line}`, line, kz, label, amount, ...extra })
  const free = 'Bereits berücksichtigte Beträge, für die Steuerbefreiungen nach InvStG gelten'
  const partly = 'Bereits berücksichtigte Beträge, für die das Teileinkünfteverfahren bzw. § 8b KStG gilt'
  return [
    headSection(who, 4), more.section, less.section,
    { title: 'Gewinn der Ergänzungsrechnung', rows: [
      row(36, null, 'Gewinnauswirkung aller Erhöhungen und Minderungen der Mehrbeträge', more.change), row(37, null, 'Gewinnauswirkung aller Erhöhungen und Minderungen der Minderbeträge', less.change, { sign: '−' }),
      row(38, '830', 'Gewinnauswirkung aller Erhöhungen und Minderungen der Mehr- und Minderbeträge', more.change - less.change, { sign: '=', kind: 'sum' }),
      row(39, '863', `${free}, Gesamtbetrag`, 0), row(39, '864', `${free}, Korrekturbetrag`, 0), row(40, '861', `${partly}, Gesamtbetrag`, 0), row(40, '862', `${partly}, Korrekturbetrag`, 0),
      row(41, '889', 'Steuerpflichtiger Gewinn/Verlust der Ergänzungsrechnung', more.change - less.change, { sign: '=', kind: 'sum' }),
    ] },
  ]
}
