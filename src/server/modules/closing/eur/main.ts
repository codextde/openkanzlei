import { incomeKinds } from '../../../../core/closing/ebilanz/master.ts'
import { formatDate, year } from '../../../../core/dates.ts'
import { type Cents, sum } from '../../../../core/money.ts'
import type { EurLine } from '../../../../core/reports/eur.ts'
import eurForm from '../../../../data/eur.json' with { type: 'json' }
import type { Db } from '../../../db.ts'
import { type Client, legalForms } from '../../../module.ts'
import { type Deduction, loadDeductions, offBalance } from '../../assets/deductions.ts'
import { type FiscalYear, fiscalYears } from '../../clients/index.ts'
import { legalGroup } from '../../reports/data.ts'
import type { EurReport } from '../../reports/service.ts'
import { masterExtras } from '../ebilanz.ts'
import { type FormAnnex, type FormRow, type FormSection, forms, rowOf } from './form.ts'
import type { EurInput } from './input.ts'
import type { OverdrawnInterest } from './interest.ts'

interface RawLine {
  id: string
  kz: string | null
  line: Record<string, number | null>
  label: string
  type: string
  sign?: number
}
const rawLines = (eurForm as unknown as RawLine[]).filter((l) => l.type !== 'none')

const owners = { a: 'Steuerpflichtige Person, Ehemann, Person A oder Gesellschaft', b: 'Ehefrau, Person B', both: 'Beide Ehegatten oder Lebenspartner' }
const endings = { no: '', sold: 'Veräußerung oder Aufgabe', given: 'Unentgeltliche Übertragung' }

/** Investment deductions formed this year, and used ones by the year they come from (§ 7g EStG). */
function deductionsOf(db: Db, client: Client, fy: FiscalYear): { formed: Cents; used: (back: number) => Cents } {
  const list = loadDeductions(db, client.id)
  const ends = new Map(fiscalYears(db, client.id).map((y) => [y.id, year(y.end)]))
  const usedOf = (d: Deduction, kind: 'use' | 'dissolve') => sum(d.uses.filter((u) => u.kind === kind && u.fiscalYearId === fy.id).map((u) => u.amount))
  return {
    formed: sum(list.filter((d) => d.fiscalYearId === fy.id).map((d) => d.amount - usedOf(d, 'dissolve'))),
    used: (back) => sum(list.filter((d) => ends.get(d.fiscalYearId) === year(fy.end) - back).map((d) => usedOf(d, 'use'))),
  }
}

/** Interest the firm marked as spent on fixed assets moves up one line; the total stays. */
function movedInterest(lines: EurLine[], interest: OverdrawnInterest | null): Map<string, Cents> {
  const amount = (id: string) => lines.find((l) => l.id === id)?.amount ?? 0
  const fixed = interest ? sum(interest.accounts.map((a) => a.fixed)) : amount('aus.232')
  return new Map([['aus.232', fixed], ['aus.234', amount('aus.232') + amount('aus.234') - fixed]])
}

/** The annex EÜR, line by line as on the official form. */
export function mainAnnex(db: Db, client: Client, fy: FiscalYear, report: EurReport, interest: OverdrawnInterest | null, input: EurInput): { annex: FormAnnex; taxable: Cents } {
  const { formYear } = report
  const forYear = String(year(fy.end))
  const legal = legalGroup(client)
  const own = (id: string) => input.amounts[id] ?? 0
  const row = (raw: Parameters<typeof rowOf>[0], amount: Cents | null, more: Partial<FormRow> = {}) => rowOf(raw, forYear, formYear, amount, more)
  const moved = movedInterest(report.lines, interest)
  const byId = new Map(report.lines.map((l) => [l.id, l]))
  const linesOf = (type: string): FormRow[] => rawLines.filter((l) => l.type === type).flatMap((l) => {
    const found = byId.get(l.id)
    const part = forms.euer.parts.find((p) => p.under === l.id)
    const filled: FormRow = { id: l.id, line: l.line[formYear] ?? null, kz: l.kz, label: l.label, sign: l.sign === -1 ? '−' : undefined, amount: moved.get(l.id) ?? found?.amount ?? 0, accounts: found?.accounts }
    return [filled, ...(part ? [row(part, own(part.id))] : [])]
  })
  const [income, expenses] = forms.euer.sums.map((raw, i) => row(raw, i ? report.expenses : report.income)) as [FormRow, FormRow]

  const extras = masterExtras(client, db)
  const calendar = fy.start.slice(5) === '01-01' && fy.end.slice(5) === '12-31'
  const fact = (line: number, kz: string | null, label: string, text: string | null): FormRow => ({ id: `a.${line}`, line, kz, label, amount: null, text: text ?? '' })
  const general: FormRow[] = [
    fact(1, null, 'Name', client.name), fact(3, null, 'Steuernummer', client.taxNumber), ...(calendar ? [] : [fact(4, '131/132', 'Abweichendes Wirtschaftsjahr', `${formatDate(fy.start)} bis ${formatDate(fy.end)}`)]),
    fact(5, '101', 'Wirtschafts-Identifikationsnummer', extras.businessId), fact(6, '100', 'Art des Betriebs', extras.business), fact(7, null, 'Rechtsform des Betriebs', legalForms[client.legalForm]), fact(8, '103', 'Einkunftsart', incomeKinds[extras.income]),
    fact(9, '104', 'Betriebsinhaber', owners[input.head.owner]), fact(10, '111', 'Betrieb im Wirtschaftsjahr beendet', endings[input.head.ended]), fact(11, '120', 'Grundstücke entnommen oder veräußert', input.head.land ? 'Ja' : 'Nein'),
  ]
  const sections: FormSection[] = [
    { title: 'Allgemeine Angaben zum Betrieb', rows: general },
    { title: '1. Betriebseinnahmen', rows: [...linesOf('income'), income] },
    { title: '2. Betriebsausgaben', rows: [...linesOf('expense'), expenses] },
  ]

  const deductions = deductionsOf(db, client, fy)
  const surcharge = input.amounts['g.123'] ?? sum(offBalance(db, client.id, fy.id).filter((r) => r.label.startsWith('Gewinnzuschlag')).map((r) => r.amount))
  const added = interest?.joint ?? 0
  const corrected = report.profit - own('g.240') - own('g.241') - own('g.242') + own('g.243') + own('g.244') + own('g.245') + deductions.used(3) + deductions.used(2) + deductions.used(1) + surcharge - deductions.formed + own('g.250') + own('g.255')
  const before = corrected + own('g.264') + own('g.262')
  const computed: Record<string, Cents> = {
    'g.income': report.income, 'g.expenses': report.expenses, 'g.180': deductions.used(3), 'g.181': deductions.used(2), 'g.182': deductions.used(1), 'g.123': surcharge, 'g.187': deductions.formed,
    'g.290': corrected, 'g.293': before, 'g.271': added, 'g.219': before + added, 'g.partners': corrected + added,
  }
  // Corporations go on in the annex GK (BMF letter on the form).
  if (legal !== 'kapges') sections.push({ title: '3. Ermittlung des Gewinns', rows: forms.euer.result.filter((r) => r.id !== 'g.partners' || legal === 'persges').map((r) => row(r, computed[r.id] ?? own(r.id))) })

  const [released, formed] = ['ein.ruecklagen', 'aus.ruecklagen'].map((id) => byId.get(id)?.amount ?? 0) as [Cents, Cents]
  const reserves: Record<string, Cents> = { 'r.187': formed - own('r.170') - own('r.191'), 'r.190': formed, 'r.120': released - own('r.125'), 'r.124': released }
  sections.push({ title: '4. Rücklagen, stille Reserven und Ausgleichsposten', rows: forms.euer.reserves.map((r) => row(r, reserves[r.id] ?? own(r.id))) })
  if (legal === 'einzel') {
    const drawn = interest?.people[0]?.result
    sections.push({ title: '5. Zusätzliche Angaben bei Einzelunternehmen', rows: linesOf('info').map((r) => ({ ...r, amount: (r.id === 'priv.122' ? drawn?.withdrawals : drawn?.deposits) ?? r.amount })) })
  }
  return { annex: { id: 'euer', title: 'Anlage EÜR', sections }, taxable: before + added }
}
