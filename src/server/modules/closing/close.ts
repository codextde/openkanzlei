import { addDays, formatDate, year } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { isChief, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type User } from '../../module.ts'
import { type FiscalYear, fiscalYearAt } from '../clients/index.ts'
import { type Approval, approvalFor, onApprovalAnswered, requestApproval } from '../portal/service.ts'
import { finishDeadline } from '../practice/service.ts'
import { ledgerComparison } from '../taxes/service.ts'
import { openClearing } from './clearing.ts'
import { ebilanzFiling } from './ebilanz.ts'
import { partnerRecords } from './partnerEbilanz.ts'
import { eurFiling } from './eur/filing.ts'
import { isFiled } from '../elster/service.ts'
import { cropDuty, cropsPage } from '../industry/farming/crops.ts'
import { helperOverview } from './helpers/index.ts'
import { carryDifferences, carryForward } from './service.ts'
import { logClosing } from './store.ts'
import { finalVersion, versionName } from './versions.ts'
import { changesSinceVersion, homeless, points, progressOf, statementOf, steps, sizeOf } from './workbench.ts'
import { previousYear } from '../reports/data.ts'

export interface CloseCheck {
  key: string
  label: string
  /** block: the year cannot be closed. hint: a person decides. */
  state: 'ok' | 'block' | 'hint'
  text: string
  /** Page that helps. */
  page?: string
}

/** What has to be right before a year is closed (§ 146 Abs. 4 AO, § 252 Abs. 1 Nr. 1 HGB). */
export function closeChecks(db: Db, client: Client, fy: FiscalYear): CloseCheck[] {
  const list: CloseCheck[] = []
  const add = (key: string, label: string, problem: string | null, ok: string, level: 'block' | 'hint', page?: string) => void list.push({ key, label, state: problem ? level : 'ok', text: problem ?? ok, page: problem ? page : undefined })
  const books = client.profitMethod === 'bilanz'
  const s = statementOf(db, fy)

  const loose = db.one<{ entries: number; batches: number }>('SELECT COUNT(*) AS entries, COUNT(DISTINCT batchId) AS batches FROM entries WHERE clientId = ? AND fiscalYearId = ? AND journalNo IS NULL', [client.id, fy.id])!
  add('batches', 'Alle Stapel festgeschrieben', loose.entries ? `${loose.entries} Buchungen in ${loose.batches} ${loose.batches === 1 ? 'Stapel' : 'Stapeln'} sind noch offen` : null, 'Keine offene Buchung', 'block', 'buchen')
  if (books) add('balance', 'Bilanz geht auf', s.difference ? `Aktiva und Passiva unterscheiden sich um ${formatEuro(Math.abs(s.difference))}` : homeless(db, client, s).length ? `Ohne Position: ${homeless(db, client, s).map((a) => a.nr).join(', ')}` : null, `Bilanzsumme ${formatEuro(s.total.aktiva)}`, 'block', 'bilanz')

  const before = previousYear(db, fy)
  if (before) {
    const off = carryDifferences(db, client.id, before.id)
    add('opening', 'Eröffnung gleich Vorjahr', off.length ? `${off.length} Konten weichen vom Abschluss ${before.name} ab` : null, `Alle Konten wie zum ${formatDate(before.end)}`, 'block', 'abschluss/salden')
  }
  const passing = openClearing(db, client, fy)
  add('clearing', 'Verrechnungskonten ausgeglichen', passing.length ? `Nicht ausgeglichen: ${passing.map((a) => a.text).join(', ')}` : null, 'Geldtransit, durchlaufende Posten und Verrechnungskonten stehen auf null', 'hint', passing.length === 1 ? `konten/${passing[0]!.nr}` : 'susa')
  const paid = ledgerComparison(db, client.id, fy)
  if (paid.length) {
    const unlike = paid.filter((r) => r.difference !== 0)
    const names = { kst: 'Körperschaftsteuer und Soli', gewst: 'Gewerbesteuer', kapest: 'Kapitalertragsteuer' }
    const text = unlike.map((r) => `${names[r.tax]} ${r.year < year(fy.end) ? 'für frühere Jahre' : r.year}: ${formatEuro(r.inTaxAccount)} im Steuerkonto, ${formatEuro(r.inLedger)} gebucht`).join('. ')
    add('taxAccount', 'Steuerkonto gleich Buchhaltung', text || null, 'Alle gezahlten Steuern sind gebucht', books ? 'block' : 'hint', 'steuerkonto')
  }

  const next = fiscalYearAt(db, client.id, addDays(fy.end, 1))
  const off = next && !unopened(db, next) ? carryDifferences(db, client.id, fy.id) : []
  add('carry', 'Salden ins Folgejahr vorgetragen', next ? (off.length ? `${off.length} Konten sind im Folgejahr noch nicht auf dem Stand` : null) : null, !next ? 'Das Folgejahr wird beim Abschließen angelegt' : unopened(db, next) ? 'Die Salden werden beim Abschließen vorgetragen' : `Eröffnung ${next.name} stimmt überein`, 'block', 'abschluss/salden')

  const crops = cropDuty(db, client, fy)
  if (crops) add('crops', 'Anbauverzeichnis geführt', crops.problem, 'Alle Flächen haben ihre Fruchtart (§ 142 AO)', 'hint', cropsPage)

  const open = points(db, fy).filter((p) => p.status === 'open').length
  add('points', 'Offene Punkte geklärt', open ? `${open} ${open === 1 ? 'Punkt ist' : 'Punkte sind'} offen` : null, 'Kein offener Punkt', 'block', 'abschluss')

  const stale = helperOverview(db, client, fy).filter((h) => h.state === 'open' || h.state === 'changed')
  add('helpers', 'Abschlussbuchungen vollständig', stale.length ? stale.map((h) => h.title).join(', ') : null, 'Nichts offen', 'hint', 'abschluss/buchungen')
  const progress = progressOf(steps(db, client, fy, s, books ? sizeOf(db, client, fy, s) : null))
  add('steps', 'Arbeitsschritte erledigt', progress.done < progress.total ? `${progress.total - progress.done} von ${progress.total} Schritten offen` : null, `${progress.total} Schritte erledigt`, 'hint', 'abschluss')
  const version = finalVersion(db, fy, 'accounts')
  const moved = version && books ? (changesSinceVersion(db, fy, s)?.length ?? 0) : 0
  add('version', `${versionName('accounts', client)} erstellt`, !version ? 'Es gibt noch keine endgültige Fassung' : moved ? `Seit der letzten Fassung haben sich ${moved} Konten geändert` : null, `Fassung ${version?.version ?? ''}`, 'hint', 'abschluss/bericht')
  const approval = approvalOf(db, fy)
  add('approval', 'Vom Mandanten freigegeben', approval?.status === 'approved' ? null : approval?.status === 'open' ? 'Der Mandant hat noch nicht geantwortet' : approval?.status === 'rejected' ? `Abgelehnt: ${approval.comment ?? ''}` : 'Noch nicht vorgelegt', `Freigegeben von ${approval?.answeredBy ?? ''}`, 'hint')
  if (books) {
    const filing = ebilanzFiling(db, fy)
    add('ebilanz', 'E-Bilanz übermittelt', filing && isFiled(filing.status) ? null : filing ? 'Vorbereitet, aber noch nicht übermittelt' : 'Noch nicht erstellt', 'Beim Finanzamt', 'hint', 'e-bilanz')
    const own = partnerRecords(db, client, fy)
    const waiting = own.filter((r) => !r.filing || !isFiled(r.filing.status)).map((r) => r.title)
    if (own.length) add('ebilanzPartners', 'Sonder- und Ergänzungsbilanzen übermittelt', waiting.length ? `Es ${waiting.length === 1 ? 'fehlt' : 'fehlen'}: ${waiting.join(', ')}` : null, 'Beim Finanzamt', 'hint', 'e-bilanz')
  } else {
    const filing = eurFiling(db, fy)
    add('eur', 'Anlage EÜR abgegeben', filing && isFiled(filing.status) ? null : 'Noch nicht abgegeben', 'Beim Finanzamt', 'hint', 'anlage-euer')
  }
  return list
}

/** Nothing carried into it yet, neither by us nor by an import: closing the year before does it. */
const unopened = (db: Db, next: FiscalYear): boolean => next.status === 'open' && db.value("SELECT 1 FROM entries WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open' LIMIT 1", [next.clientId, next.id]) === null

export function closeYear(db: Db, client: Client, fy: FiscalYear, userId: number | null): void {
  if (fy.status === 'closed') throw new AppError(`Das Wirtschaftsjahr ${fy.name} ist schon abgeschlossen.`)
  const blocks = closeChecks(db, client, fy).filter((c) => c.state === 'block')
  if (blocks.length) throw new AppError(`Das Jahr lässt sich noch nicht abschließen. ${blocks.map((b) => b.text).join('. ')}.`)
  db.tx(() => {
    const next = fiscalYearAt(db, client.id, addDays(fy.end, 1))
    if (!next || unopened(db, next)) carryForward(db, client.id, fy.id, userId)
    db.update('fiscalYears', fy.id, { status: 'closed' })
    logClosing(db, fy, userId, 'closed')
    writeAudit(db, userId, client.id, 'close', 'fiscalYear', fy.id, { name: fy.name })
    finishDeadline(db, `accounts:${client.id}:${year(fy.end)}`, userId)
  })
}

export function reopenYear(db: Db, client: Client, fy: FiscalYear, user: User, reason: string): void {
  if (!isChief(user)) throw new AppError('Ein abgeschlossenes Jahr darf nur die Kanzleileitung wieder öffnen.', undefined, 403)
  if (fy.status !== 'closed') throw new AppError(`Das Wirtschaftsjahr ${fy.name} ist offen.`)
  const next = fiscalYearAt(db, client.id, addDays(fy.end, 1))
  if (next?.status === 'closed') throw new AppError(`Das Folgejahr ${next.name} ist schon abgeschlossen. Bitte zuerst dieses wieder öffnen.`)
  db.tx(() => {
    db.update('fiscalYears', fy.id, { status: 'open' })
    logClosing(db, fy, user.id, 'reopened', reason)
    writeAudit(db, user.id, client.id, 'reopen', 'fiscalYear', fy.id, { name: fy.name, reason })
  })
}

const approvalKey = (fy: FiscalYear) => `accounts:${fy.id}`
export const approvalOf = (db: Db, fy: FiscalYear): Approval | null => approvalFor(db, approvalKey(fy))

/** Sends the newest finished version to the client for release. */
export function releaseAccounts(db: Db, client: Client, fy: FiscalYear, message: string | null, userId: number | null): number {
  const version = finalVersion(db, fy, 'accounts')
  if (!version) throw new AppError('Bitte zuerst eine endgültige Fassung erstellen.')
  const name = versionName('accounts', client)
  const id = requestApproval(db, {
    clientId: client.id, ref: approvalKey(fy), documentId: version.documentId, title: `${name} ${fy.name}`, userId,
    message: message || `Bitte prüfen Sie ${client.profitMethod === 'bilanz' ? 'den Jahresabschluss' : 'die Gewinnermittlung'} zum ${formatDate(fy.end)} und geben Sie ${client.profitMethod === 'bilanz' ? 'ihn' : 'sie'} frei.`,
  })
  logClosing(db, fy, userId, 'released', `${name}, Fassung ${version.version}`)
  return id
}

onApprovalAnswered((db, approval) => {
  const id = /^accounts:(\d+)$/.exec(approval.ref)?.[1]
  const fy = id ? db.one<FiscalYear>('SELECT * FROM fiscalYears WHERE id = ? AND clientId = ?', [Number(id), approval.clientId]) : null
  if (fy) logClosing(db, fy, null, approval.status === 'approved' ? 'approved' : 'rejected', [approval.answeredBy, approval.comment].filter(Boolean).join(': '))
})

export interface ClosingEvent {
  id: number
  at: string
  userName: string | null
  action: string
  reason: string | null
}
export const closingEvents = (db: Db, fy: FiscalYear): ClosingEvent[] =>
  db.all('SELECT e.id, e.at, e.action, e.reason, u.name AS userName FROM closingEvents e LEFT JOIN users u ON u.id = e.userId WHERE e.fiscalYearId = ? AND e.clientId = ? ORDER BY e.at DESC, e.id DESC LIMIT 100', [fy.id, fy.clientId])
