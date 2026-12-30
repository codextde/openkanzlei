import { checkEbilanz } from '../../../core/closing/ebilanz/check.ts'
import type { Master } from '../../../core/closing/ebilanz/master.ts'
import { buildPartnerRecord, recordCode, recordTitle } from '../../../core/closing/ebilanz/partner.ts'
import { elsterPayload, writeInstance } from '../../../core/closing/ebilanz/xbrl.ts'
import type { BookKind } from '../../../core/closing/partnerBook.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { type Filing, filings, isFiled, prepareFiling } from '../elster/service.ts'
import { ebilanzPeriod, type EbilanzReport, masterOf, splitStreet, taxonomyVersion, yearChoices } from './ebilanz.ts'
import { isCar } from './eur/partnerParts.ts'
import { hasPartnerBooks, isEmpty, type PartnerBooks, partnerBooks, type PartnerYear } from './partnerBooks.ts'
import type { Shareholder } from './shareholders.ts'
import { requireTaxonomy } from './taxonomy.ts'

/** A special or supplementary balance sheet that goes to the tax office as a record of its own (§ 5b Abs. 1 EStG). */
export interface PartnerRecord {
  shareholder: Shareholder
  kind: BookKind
  name: string
  title: string
  period: string
  book: PartnerYear
  filing: Filing | null
}
const kinds: BookKind[] = ['special', 'supplement']

/** The number of the annex FB keeps the records apart, it stays with the person. */
const periodOf = (fy: FiscalYear, s: Shareholder, kind: BookKind) => `${ebilanzPeriod(fy)}-${kind === 'special' ? 'S' : 'E'}${s.number ?? s.id}`

export function partnerRecords(db: Db, client: Client, fy: FiscalYear, books: PartnerBooks[] = partnerBooks(db, client, fy)): PartnerRecord[] {
  if (!hasPartnerBooks(client) || client.profitMethod !== 'bilanz') return []
  return books.flatMap((b) => kinds.filter((kind) => !isEmpty(b[kind])).map((kind) => {
    const period = periodOf(fy, b.shareholder, kind)
    return { shareholder: b.shareholder, kind, name: b.name, title: recordTitle(kind, fy.name, b.name), period, book: b[kind], filing: filings(db, client.id, { type: 'EBilanz', period })[0] ?? null }
  }))
}
export function partnerRecord(db: Db, client: Client, fy: FiscalYear, shareholderId: number, kind: BookKind): PartnerRecord {
  const found = partnerRecords(db, client, fy).find((r) => r.shareholder.id === shareholderId && r.kind === kind)
  if (!found) throw new AppError('Diese Sonder- oder Ergänzungsbilanz gibt es nicht.')
  return found
}

function recordMaster(joint: Master, client: Client, { shareholder: s, kind, name, filing }: PartnerRecord): Master {
  const [street, houseNo] = splitStreet(s.street)
  const taxNumber = elsterTaxNumber(s.taxNumber, client.state) ?? ''
  const partner = joint.partners.find((p) => p.key === String(s.id).padStart(4, '0'))!
  return {
    // The guide wants the name of the company and of the partner to be the same (B.14.3.1.20).
    ...joint, name, partners: [{ ...partner, name, firstName: null }], legal: { code: 'MU', label: 'Mitunternehmer' }, revision: filing && isFiled(filing.status) ? 'B' : 'E',
    street, houseNo, zip: s.zip ?? '', city: s.city ?? '', taxNumber, taxId: partner.taxId, businessId: null, taxOffice: taxNumber.slice(0, 4), option1a: false,
    partnership: { kind: recordCode[kind], name: joint.name, taxNumber: joint.taxNumber, businessId: joint.businessId, taxOffice: joint.taxOffice, end: joint.end },
  }
}

export function partnerEbilanz(db: Db, client: Client, fy: FiscalYear, record: PartnerRecord, joint = masterOf(db, client, fy)): EbilanzReport {
  const choices = yearChoices(db, fy)
  const taxonomy = requireTaxonomy(db, taxonomyVersion(fy, choices))
  const { book, kind } = record
  const movable = book.goods.filter((g) => g.account === '0300')
  const typed = book.entries.some((e) => e.id !== null && [e.debit, e.credit].includes('0300'))
  const depreciation = book.entries.flatMap((e) => (e.debit === '5000' ? [{ account: e.credit, amount: e.amount }] : e.credit === '5000' ? [{ account: e.debit, amount: -e.amount }] : []))
  const report = buildPartnerRecord({ taxonomy, kind, book, depreciation, carsOnly: movable.length > 0 && !typed && movable.every((g) => isCar(g.name)) })
  const master = recordMaster(joint, client, record)
  return { taxonomy, report, master, choices, standard: 'AO', findings: checkEbilanz(report, master, taxonomy), differences: 0 }
}

/** Hands one record to the filing module; it goes to the tax office of the partnership. */
export function filePartnerEbilanz(db: Db, client: Client, fy: FiscalYear, shareholderId: number, kind: BookKind, userId: number | null): number {
  const record = partnerRecord(db, client, fy, shareholderId, kind)
  const r = partnerEbilanz(db, client, fy, record)
  const errors = r.findings.filter((f) => f.level === 'error')
  if (errors.length) throw new AppError(`Die Prüfung meldet noch ${errors.length === 1 ? 'einen Fehler' : `${errors.length} Fehler`}: ${errors[0]!.text}`)
  const value = (id: string) => formatEuro(r.report.values.get(id) ?? 0)
  return prepareFiling(db, {
    clientId: client.id, type: 'EBilanz', period: record.period, title: `E-Bilanz, ${record.title}`, version: r.taxonomy.version, payload: elsterPayload(writeInstance(r.report, r.master, r.taxonomy), fy.end), corrected: r.master.revision !== 'E', userId,
    summary: [['Bilanzsumme', value('bs.ass')], ['Ergebnis', value('is.netIncome')], ['Gehört zu', client.name], ['Status', r.choices.final ? 'endgültig' : 'vorläufig']],
  })
}
