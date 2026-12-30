import { bookedCorrections, capitalKind } from '../../../core/closing/ebilanz/corrections.ts'
import { checkEbilanz, type Finding } from '../../../core/closing/ebilanz/check.ts'
import { legalCodes, type IncomeKind, incomeKindOf, type Master, profitKinds, type Revision } from '../../../core/closing/ebilanz/master.ts'
import { type BookedAccount, buildEbilanz, type Ebilanz, type Matter, type PartnerLine, type Standard, standards } from '../../../core/closing/ebilanz/model.ts'
import { type TaxForm, type Taxonomy, type TaxonomyVersion, versionFor } from '../../../core/closing/ebilanz/taxonomy.ts'
import { elsterPayload, writeInstance } from '../../../core/closing/ebilanz/xbrl.ts'
import type { BookKind } from '../../../core/closing/partnerBook.ts'
import { today } from '../../../core/dates.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import type { StatementNode } from '../../../core/reports/statements.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, type FiscalYear, saveClientSetting } from '../clients/index.ts'
import { loadDeductions } from '../assets/deductions.ts'
import { type Filing, filings, prepareFiling } from '../elster/service.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { accountOf, legalGroup, previousYear } from '../reports/data.ts'
import { type HgbStatement, hgbStatement } from '../reports/service.ts'
import { kindLabel, ownIncome, saveIncome } from '../taxes/incomeKind.ts'
import { capitalDevelopment, capitalLines, type CapitalRow } from './capital.ts'
import { isEmpty, partnerBooks } from './partnerBooks.ts'
import { fullName, shareholders } from './shareholders.ts'
import { closingData, saveClosingData } from './store.ts'
import { requireTaxonomy } from './taxonomy.ts'

/** Kept with the client: does not change from year to year. */
export interface MasterExtras {
  business: string
  /** As the tax returns have it; a choice made here counts there too. */
  income: IncomeKind
  houseNo: string
  businessId: string
  option1a: boolean
}
/** Kept with the year. */
export interface YearChoices {
  /** null: one balance sheet for both, with the reconciliation as soon as the books differ. */
  standard: Standard | null
  final: boolean
  revision: Revision
  /** Additions and deductions outside the balance sheet the books do not show. */
  corrections: { element: string; amount: Cents }[]
  /** null: the version that fits the fiscal year and the day of sending. */
  version: TaxonomyVersion | null
}

export const taxForm = (client: Pick<Client, 'legalForm'>): TaxForm => ({ kapges: 'KSt', persges: 'PG', einzel: 'EU' } as const)[legalGroup(client)]

export const splitStreet = (street: string | null): [string, string] => {
  const [, name = street ?? '', no = ''] = /^(.*?)\s+(\d+\s*[a-zA-Z]?(?:\s*[-/]\s*\d+\s*[a-zA-Z]?)?)$/.exec(street?.trim() ?? '') ?? []
  return [name, no]
}
/** The kind of income needs the database, because the pack and the books decide about it too. */
export function masterExtras(client: Client): Omit<MasterExtras, 'income'>
export function masterExtras(client: Client, db: Db): MasterExtras
export function masterExtras(client: Client, db?: Db) {
  const extras = clientSetting(client, 'ebilanz', { business: client.industry ?? '', houseNo: '', businessId: '', option1a: false })
  return db ? { ...extras, income: incomeKindOf(ownIncome(db, client)?.kind) ?? 'trade' } : extras
}
export function saveMasterExtras(db: Db, client: Client, { income, ...extras }: MasterExtras): void {
  db.tx(() => {
    // What nobody changed is no choice.
    if (income !== masterExtras(client, db).income) saveIncome(db, client, { kind: profitKinds[income] })
    saveClientSetting(db, client.id, 'ebilanz', extras)
  })
}

export const yearChoices = (db: Db, fy: FiscalYear): YearChoices => closingData<YearChoices>(db, fy, 'ebilanz', { standard: null, final: false, revision: 'E', corrections: [], version: null })
export const saveYearChoices = (db: Db, fy: FiscalYear, choices: YearChoices) => saveClosingData(db, fy, 'ebilanz', choices)

export const taxonomyVersion = (fy: FiscalYear, choices: YearChoices, on = today()): TaxonomyVersion => choices.version ?? versionFor(fy.start, on)

export function masterOf(db: Db, client: Client, fy: FiscalYear, choices = yearChoices(db, fy)): Master {
  const extras = masterExtras(client, db)
  const [street, houseNo] = splitStreet(client.street)
  const before = previousYear(db, fy)
  const own = new Map(partnerBooks(db, client, fy).map((b) => [b.shareholder.id, b]))
  const has = (id: number, kind: BookKind) => own.has(id) && !isEmpty(own.get(id)![kind])
  return {
    final: choices.final, revision: choices.revision, created: today(), start: fy.start, end: fy.end, previous: before && { start: before.start, end: before.end },
    name: client.name, legal: legalCodes[client.legalForm] ?? { code: 'EUN', label: 'Einzelunternehmen' },
    street, houseNo: extras.houseNo || houseNo, zip: client.zip ?? '', city: client.city ?? '',
    taxNumber: elsterTaxNumber(client.taxNumber, client.state, client.taxOffice) ?? '', taxId: client.taxId, businessId: extras.businessId || null,
    taxOffice: client.taxOffice ?? elsterTaxNumber(client.taxNumber, client.state, client.taxOffice)?.slice(0, 4) ?? '',
    business: extras.business, income: extras.option1a ? 'trade' : extras.income, option1a: extras.option1a,
    // Somebody without a share is on file as a manager or a member of the board.
    partners: shareholders(db, client.id, fy.end).filter((s) => s.numerator > 0 || legalGroup(client) !== 'kapges').map((s) => ({
      key: String(s.id).padStart(4, '0'), number: s.number, name: s.person === 'natural' ? s.name : fullName(s), firstName: s.person === 'natural' ? s.firstName : null, person: s.person,
      liability: s.role === 'limited' ? 'limited' : s.role === 'shareholder' ? 'none' : 'unlimited',
      taxNumber: elsterTaxNumber(s.taxNumber, client.state) ?? null, taxId: s.taxId?.replace(/\s/g, '') || null, businessId: null, numerator: s.numerator, denominator: s.denominator, specialBalance: has(s.id, 'special'), supplementaryBalance: has(s.id, 'supplement'),
    })),
  }
}

/** Every account with the position it stands in; customers and suppliers stay one line. */
export function placedAccounts(chart: Chart, s: Pick<HgbStatement, 'aktiva' | 'passiva' | 'guv'>): BookedAccount[] {
  const out: BookedAccount[] = []
  const walk = (nodes: StatementNode[], factor: (n: StatementNode) => 1 | -1) => {
    for (const node of nodes) {
      for (const line of node.accounts) {
        if (!line.amount) continue
        const { kind, auto } = accountOf(chart, line.nr)
        out.push({ nr: line.nr, name: line.name, kind, auto, hgb: node.id === 'passiva.A.BG' ? 'passiva.A.IV' : node.id, amount: factor(node) * line.amount })
      }
      walk(node.children, factor)
    }
  }
  walk(s.aktiva, () => 1)
  walk(s.passiva, () => -1)
  walk(s.guv, (n) => (n.sign === -1 ? 1 : -1))
  return out
}

/** Entries that count only for the commercial or only for the tax balance sheet, one matter per balance sheet account. */
export function bookDifferences(db: Db, client: Client, fy: FiscalYear): Matter[] {
  const chart = getChart(db, client)
  const group = legalGroup(client)
  const rows = db.all<{ entryId: number; account: string; amount: Cents; phase: string }>(
    "SELECT entryId, account, phase, SUM(CASE book WHEN 'tax' THEN debit - credit ELSE credit - debit END) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? AND book IN ('hgb','tax') GROUP BY entryId, account", [client.id, fy.id])
  const placed = rows.flatMap((r) => {
    const { nr, name, kind, auto, hgb, hgbLegal } = accountOf(chart, r.account)
    const home = hgbLegal?.[group] ?? hgb
    return home ? [{ ...r, line: { nr, name, kind, auto, hgb: home, amount: r.amount } }] : []
  })
  const isBalance = (hgb: string) => !hgb.startsWith('guv.') && !hgb.startsWith('passiva.A.')
  const titleOf = new Map<number, string>()
  for (const p of placed) if (isBalance(p.line.hgb)) titleOf.set(p.entryId, p.line.name)
  const matters = new Map<string, Matter>()
  for (const p of placed) {
    const title = titleOf.get(p.entryId) ?? 'Umgliederung'
    const matter = matters.get(title) ?? { title, current: [], previous: [] }
    const list = p.phase === 'open' ? matter.previous : matter.current
    const known = list.find((l) => l.nr === p.line.nr)
    if (known) known.amount += p.amount
    else list.push(p.line)
    matters.set(title, matter)
  }
  // The counter value in the capital alone is no difference of its own.
  return [...matters.values()].filter((m) => [...m.current, ...m.previous].some((l) => l.amount !== 0 && !l.hgb.startsWith('passiva.A.')))
}

function partnerLines(rows: CapitalRow[]): PartnerLine[] {
  return rows.flatMap(({ shareholder: s, lines, share }) => {
    if (!s) return []
    const liability = s.role === 'limited' ? 'limited' : 'unlimited'
    const key = String(s.id).padStart(4, '0')
    const byKind = new Map<PartnerLine['kind'], PartnerLine>()
    for (const l of lines) {
      const kind = capitalKind(l.name, liability)
      const line = byKind.get(kind) ?? { key, liability, kind, opening: 0, deposits: 0, withdrawals: 0, transfers: 0, share: 0 }
      byKind.set(kind, { ...line, opening: line.opening + l.opening, deposits: line.deposits + l.deposits, withdrawals: line.withdrawals + l.withdrawals, transfers: line.transfers + l.transfers })
    }
    return [...byKind.values(), { key, liability, kind: 'netIncomeLoss' as const, opening: 0, deposits: 0, withdrawals: 0, transfers: 0, share: share.total }]
  })
}

/** Investment deductions of the asset module (§ 7g EStG): formed, added back when used, taken back. */
function deductionCorrections(db: Db, fy: FiscalYear): [string, Cents][] {
  const group = { form: 'fpl.deductions.InvestmentDeductionEStG7g.currYear', back: 'fpl.additions.releaseInvestmentDeductionEStG7g_2' }
  return loadDeductions(db, fy.clientId).flatMap((d): [string, Cents][] => {
    const age = Number(fy.end.slice(0, 4)) - Number(d.yearName.slice(0, 4))
    const used = sum(d.uses.filter((u) => u.kind === 'use' && u.fiscalYearId === fy.id).map((u) => u.amount))
    return [...(d.fiscalYearId === fy.id ? [[group.form, d.amount] as [string, Cents]] : []), ...(used ? [[`${group.back}.reversal${age <= 1 ? '' : Math.min(age, 6)}PrevYear`, used] as [string, Cents]] : [])]
  })
}

export const exceptionsOf = (db: Db, clientId: number): Record<string, string> =>
  Object.fromEntries(db.all<{ account: string; element: string }>('SELECT account, element FROM taxonomyMappings WHERE clientId = ?', [clientId]).map((r) => [r.account, r.element]))

export interface EbilanzReport {
  taxonomy: Taxonomy
  report: Ebilanz
  master: Master
  choices: YearChoices
  standard: Standard
  findings: Finding[]
  differences: number
}

export function ebilanzOf(db: Db, client: Client, fy: FiscalYear, given?: Taxonomy): EbilanzReport {
  if (client.legalForm === 'kommune') throw new AppError('Eine Gemeinde gibt keine E-Bilanz für sich ab, nur für ihre Betriebe gewerblicher Art.')
  const taxonomy = given ?? requireTaxonomy(db, taxonomyVersion(fy, yearChoices(db, fy)))
  const choices = yearChoices(db, fy)
  const chart = getChart(db, client)
  const form = taxForm(client)
  const matters = bookDifferences(db, client, fy)
  const standard = choices.standard ?? (matters.length ? 'HGBM' : 'HAOE')
  const book = standard === 'AO' ? 'tax' : 'hgb'
  const statement = hgbStatement(db, client.id, fy, { size: 'gross', book })
  const accounts = placedAccounts(chart, statement)
  const balanceProfit = accounts.some((a) => a.hgb.startsWith('guv.verwendung'))
  const lines = capitalLines(db, client, fy, book)
  const of = (field: 'opening' | 'deposits' | 'withdrawals') => sum(lines.map((l) => l[field]))
  const taxMatters = standard === 'HGBM' ? matters : []
  const taxResult = statement.profit - sum(taxMatters.flatMap((m) => m.current.filter((l) => l.hgb.startsWith('guv.')).map((l) => l.amount)))
  let capital = { previous: of('opening'), adjustment: 0, withdrawals: of('withdrawals'), contributions: of('deposits') }
  if (form === 'KSt') {
    const paidIn = sum(lines.filter((l) => /^passiva\.A\.(I|II)$/.test(accountOf(chart, l.nr).hgb ?? '')).map((l) => l.deposits - l.withdrawals + l.transfers))
    const equity = -sum(accounts.filter((a) => a.hgb.startsWith('passiva.A.') || a.hgb.startsWith('guv.')).map((a) => a.amount))
    const rest = equity - capital.previous - statement.profit
    capital = { ...capital, contributions: Math.max(0, paidIn), withdrawals: Math.max(0, paidIn) - rest || 0 }
  }
  const nonDeductible = accounts.map((a) => ({ ...a, nonDeductible: (accountOf(chart, a.nr) as { nonDeductible?: number }).nonDeductible }))
  const corrections = bookedCorrections(nonDeductible)
  for (const [id, amount] of deductionCorrections(db, fy)) corrections[id] = (corrections[id] ?? 0) + amount
  for (const c of choices.corrections) corrections[c.element] = (corrections[c.element] ?? 0) + c.amount
  const report = buildEbilanz({
    taxonomy, form, standard, accounts, exceptions: exceptionsOf(db, client.id), balanceProfit, capital, corrections, matters: taxMatters,
    partners: form === 'PG' ? partnerLines(capitalDevelopment(db, client, fy, statement.profit, book)) : [],
  })
  const master = masterOf(db, client, fy, choices)
  const findings = checkEbilanz(report, master, taxonomy)
  if (standard === 'HAOE' && matters.length) {
    findings.unshift({ level: 'error', field: 'standard', text: `Es gibt Buchungen, die nur in der Handels- oder nur in der Steuerbilanz gelten (${matters.map((m) => m.title).join(', ')}). Bitte „${standards.HGBM}“ oder „${standards.AO}“ wählen.` })
  }
  if (standard === 'HGBM' && taxMatters.length === 0) findings.push({ level: 'hint', text: 'Handels- und Steuerbilanz stimmen überein. Dann genügt die Einheitsbilanz.' })
  const apart = master.partners.filter((p) => p.specialBalance || p.supplementaryBalance).map((p) => [p.firstName, p.name].filter(Boolean).join(' '))
  if (apart.length) findings.push({ level: 'hint', text: `Sonder- und Ergänzungsbilanzen (${apart.join(', ')}) gehen als eigene Datensätze an das Finanzamt (§ 5b Abs. 1 EStG). Sie stehen unter „Sonderbilanzen“; der Datensatz der Gesamthandsbilanz enthält sie nicht.` })
  if (statement.opening === 'none' && previousYear(db, fy)) findings.unshift({ level: 'error', text: 'Die Eröffnungsbilanz ist nicht gebucht. Bitte zuerst die Salden vortragen.' })
  const own = form === 'KSt' || master.option1a ? null : ownIncome(db, client)
  if (own && !incomeKindOf(own.kind)) findings.unshift({ level: 'error', field: 'income', text: `Die Einkünfte sind ${kindLabel(own.kind)}. Dafür zählt der Überschuss, eine E-Bilanz gibt es nur für Gewinne (§ 5b EStG). Stimmt das nicht, legen Sie die Einkunftsart unter „Steuern“ fest.` })
  if (form !== 'KSt' && taxResult !== (report.values.get('fpl.netIncome') ?? 0)) findings.unshift({ level: 'error', text: 'Das Ergebnis der steuerlichen Gewinnermittlung weicht vom Jahresergebnis ab.' })
  return { taxonomy, report, master, choices, standard, findings, differences: matters.length }
}

export const instanceOf = (r: EbilanzReport) => writeInstance(r.report, r.master, r.taxonomy)

export const ebilanzPeriod = (fy: FiscalYear) => fy.end.slice(0, 4)
export const ebilanzFiling = (db: Db, fy: FiscalYear): Filing | null => filings(db, fy.clientId, { type: 'EBilanz', period: ebilanzPeriod(fy) })[0] ?? null

/** Hands the report to the filing module, where it is approved and sent. */
export function fileEbilanz(db: Db, client: Client, fy: FiscalYear, userId: number | null): number {
  const r = ebilanzOf(db, client, fy)
  const value = (id: string) => formatEuro(r.report.values.get(id) ?? 0)
  return prepareFiling(db, {
    clientId: client.id, type: 'EBilanz', period: ebilanzPeriod(fy), title: `E-Bilanz ${fy.name}`, version: r.taxonomy.version, payload: elsterPayload(instanceOf(r), fy.end), corrected: r.choices.revision !== 'E', userId,
    summary: [['Bilanzsumme', value('bs.ass')], ['Jahresergebnis', value('is.netIncome')], ...(r.report.form === 'KSt' ? [] : [['Steuerlicher Gewinn', value('fpl')] as [string, string]]), ['Bilanzart', standards[r.standard]], ['Status', r.choices.final ? 'endgültig' : 'vorläufig']],
  })
}
