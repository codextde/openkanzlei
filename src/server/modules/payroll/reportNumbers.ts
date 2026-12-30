import { accountOf } from '../../../core/payroll/fundRecord.ts'
import { AppError, type Client, type ClientCtx } from '../../module.ts'
import { type PayrollSettings, payrollSettings, svFileSettings } from './settings.ts'

/** Every number of a client that can stand in a report. The certificate of the firm speaks for them and answers go by them, so each one belongs to one client only. */
const kinds = { companyNumber: 'employer', sites: 'employer', payerNumber: 'employer', payerBefore: 'employer', account: 'fund', accident: 'accident' } as const
type Field = keyof typeof kinds
export type ReportNumbers = Record<Field, string[]>
const fields = Object.keys(kinds) as Field[]
const list = (numbers: string[]) => [...new Set(numbers.filter(Boolean))].sort()

/** `accident`: the Unternehmensnummer beside those in the settings. */
export const reportNumbers = (client: Client, s: PayrollSettings = payrollSettings(client), accident = svFileSettings(client).accident.firm): ReportNumbers => ({
  companyNumber: list([s.companyNumber]), sites: list(s.sites.map((x) => x.number)), payerNumber: list([s.payerNumber]), payerBefore: list((s.payerBefore ?? []).map((p) => p.number)),
  account: list([accountOf(s.construction.account)]), accident: list([accident, ...(s.bg.others ?? []).map((a) => a.firm)]),
})
/** Betriebsnummern and Zahlstellennummern. */
export const employerNumbers = (client: Client): string[] => { const n = reportNumbers(client); return [...n.companyNumber, ...n.sites, ...n.payerNumber, ...n.payerBefore] }

/** What changed, for the log. */
export function changedNumbers(before: ReportNumbers, after: ReportNumbers): Record<string, { before: string | string[]; after: string | string[] }> | undefined {
  const plain = (f: Field, n: ReportNumbers) => (f === 'companyNumber' || f === 'payerNumber' ? (n[f][0] ?? '') : n[f])
  const changed = fields.filter((f) => before[f].join() !== after[f].join())
  return changed.length ? Object.fromEntries(changed.map((f) => [f, { before: plain(f, before), after: plain(f, after) }])) : undefined
}

/** None of the numbers is another client's; those of `before` were there already. */
export function mustBeFree(c: Pick<ClientCtx, 'db' | 'clientId' | 'can'>, numbers: ReportNumbers, before?: ReportNumbers): void {
  const has = (list: ReportNumbers, { field, number }: { field: Field; number: string }) => fields.some((f) => kinds[f] === kinds[field] && list[f].includes(number))
  const fresh = fields.flatMap((field) => numbers[field].map((number) => ({ field, number }))).filter((n) => !before || !has(before, n))
  if (!fresh.length) return
  for (const other of c.db.all<Client>('SELECT * FROM clients WHERE id <> ?', [c.clientId])) {
    const theirs = reportNumbers(other)
    const hit = fresh.find((n) => has(theirs, n))
    if (hit) throw new AppError(c.can('lohn:read', other.id) ? `Die Nummer ${hit.number} hat schon der Mandant ${other.number}, ${other.name}.` : `Die Nummer ${hit.number} ist hier schon vergeben. Bitte bei der Kanzlei melden.`, hit.field)
  }
}

/** Where a record names the employer it is about. */
const employerFields = new Set(['bbnrvu', 'bbnr-vu', 'bbnrlb', 'habbnr', 'Betriebsnummer_Verursacher', 'Betriebsnummer_Beschaeftigungsbetrieb', 'Hauptbetriebsnummer', 'Bbnr_Vu', 'Bbnrvu', '@bbnr'])
/** An employer in the record that is not this client; null when all are. */
export function strangeEmployer(record: unknown, own: Set<string>): string | null {
  if (record === null || typeof record !== 'object') return null
  for (const [key, value] of Object.entries(record)) {
    const found = typeof value === 'string' ? (employerFields.has(key) && value && !own.has(value) ? value : null) : strangeEmployer(value, own)
    if (found) return found
  }
  return null
}
