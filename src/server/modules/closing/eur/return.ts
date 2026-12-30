import { year } from '../../../../core/dates.ts'
import { type Cents, formatEuro } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import { assetSchedule } from '../../assets/service.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { type EurReport, eur } from '../../reports/service.ts'
import { assetAnnex } from './aveuer.ts'
import type { FormAnnex } from './form.ts'
import { type EurInput, eurInput } from './input.ts'
import { type OverdrawnInterest, overdrawnInterest } from './interest.ts'
import { mainAnnex } from './main.ts'
import { partnerAnnexes, type PartnerAnnexes } from './partners.ts'
import { interestAnnex } from './sz.ts'

export interface EurFinding {
  /** error: cannot be recorded as handed in; hint: a person has to look at it. */
  level: 'error' | 'hint'
  text: string
  href?: string
}
export interface EurReturn {
  /** Tax year, and the year of the form its lines come from. */
  year: string
  formYear: string
  income: Cents
  expenses: Cents
  profit: Cents
  taxable: Cents
  annexes: FormAnnex[]
  /** Results of the special and supplementary books by partner. */
  partners: PartnerAnnexes['results']
  interest: OverdrawnInterest | null
  input: EurInput
  findings: EurFinding[]
}

/** Lines of the annex EÜR that take their amount from the annex AVEÜR. */
const transfers: [line: string, kz: string[], label: string][] = [
  ['aus.136', ['190'], 'Zeile 22'], ['aus.131', ['324'], 'Zeile 37'], ['aus.130', ['490'], 'Zeile 63'], ['aus.134', ['113', '480'], 'Zeilen 12 und 62'], ['aus.137', ['499'], 'Zeile 82'],
]

/** Differences between register and books, which the tax office would see as well. */
function assetFindings(db: Db, client: Client, fy: FiscalYear, report: EurReport, assets: ReturnType<typeof assetAnnex>): EurFinding[] {
  const list: EurFinding[] = []
  const compare = (id: string, theirs: Cents, place: string) => {
    const line = report.lines.find((l) => l.id === id)
    const ours = line?.amount ?? 0
    if (ours !== theirs) list.push({ level: 'hint', href: '/anlagen/abschreibung', text: `${place} der Anlage AVEÜR: ${formatEuro(theirs)}, gebucht und in der Anlage EÜR: ${formatEuro(ours)}.` })
  }
  for (const [id, kz, label] of transfers) compare(id, kz.reduce((n, k) => n + assets.amount(k), 0), label)
  compare('aus.135', assets.disposals, 'Abgänge')
  if (assetSchedule(db, client.id, fy.id, 'tax').some((r) => r.unregistered)) list.push({ level: 'hint', href: '/anlagen', text: 'Auf Anlagekonten stehen Beträge ohne Karte im Anlagenverzeichnis. Sie fehlen in der Anlage AVEÜR.' })
  return list
}

export function interestFindings(r: OverdrawnInterest, before: boolean): EurFinding[] {
  const list: EurFinding[] = []
  const hint = (text: string, href?: string) => void list.push({ level: 'hint', text, href })
  if (r.open <= 0 && r.people.every((p) => p.result.interest <= 0)) return list
  if (r.partners && !r.people.length) list.push({ level: 'error', href: '/gesellschafter', text: 'Die Gesellschafter fehlen. Überentnahmen werden je Gesellschafter gerechnet.' })
  if (r.loose) hint(`Entnahmen und Einlagen über ${formatEuro(r.loose)} sind keinem Gesellschafter zugeordnet.`, '/gesellschafter')
  if (r.people.some((p) => p.carriedFrom === 'none')) hint(before ? 'Für das Vorjahr ist keine Schuldzinsen-Berechnung gespeichert. Die Über- und Unterentnahmen beginnen deshalb bei null.' : 'Über- und Unterentnahmen aus früheren Jahren sind nicht eingetragen. Gerechnet wird mit null.')
  if (r.people.every((p) => !p.result.withdrawals && !p.result.deposits)) hint('Es sind keine Entnahmen und Einlagen gebucht. Ohne diese Aufzeichnungen sind nur 2.050 € und die Zinsen für Anlagevermögen abziehbar.')
  return list
}

/** Everything the client hands in with cash accounting (§ 60 Abs. 4 EStDV). */
export function eurReturn(db: Db, client: Client, fy: FiscalYear): EurReturn {
  const input = eurInput(db, fy)
  const report = eur(db, client.id, fy)
  const interest = overdrawnInterest(db, client, fy, report)
  const main = mainAnnex(db, client, fy, report, interest, input)
  const assets = assetAnnex(db, client, fy, input.head.electric)
  const forYear = String(year(fy.end))
  const findings: EurFinding[] = []
  const add = (level: EurFinding['level'], text: string, href?: string) => void findings.push({ level, text, href })
  if (!client.taxNumber) add('error', 'Die Steuernummer fehlt in den Stammdaten.', '/stammdaten')
  if (report.formYear !== forYear) add('error', `Der amtliche Vordruck für ${forYear} ist nicht hinterlegt. Die Zeilen sind die von ${report.formYear}.`)
  if (!report.income && !report.expenses) add('error', 'Es sind weder Einnahmen noch Ausgaben gebucht.')
  for (const note of report.notes) if (!note.startsWith('Das Formular')) add('hint', note, '/opos')
  if (report.tenDays.length) add('hint', `${report.tenDays.length === 1 ? 'Eine Zahlung' : `${report.tenDays.length} Zahlungen`} rund um den Jahreswechsel: Bitte prüfen, zu welchem Jahr sie gehören (§ 11 EStG).`, '/euer')
  if (report.withoutLine.length) add('hint', `Ohne Zeile in der Anlage EÜR: ${report.withoutLine.map((a) => `${a.nr} ${a.name}`).join(', ')}.`, '/euer')
  findings.push(...assetFindings(db, client, fy, report, assets))
  if (interest) findings.push(...interestFindings(interest, fy.start > (client.since ?? fy.start)))
  const partners = partnerAnnexes(db, client, fy, forYear, report.formYear, interest)
  findings.push(...partners.findings)
  return {
    year: forYear, formYear: report.formYear, income: report.income, expenses: report.expenses, profit: report.profit, taxable: main.taxable, partners: partners.results, interest, input, findings,
    annexes: [main.annex, assets.annex, ...(interest && !interest.partners ? [interestAnnex(interest, forYear, report.formYear)] : []), ...partners.annexes],
  }
}
