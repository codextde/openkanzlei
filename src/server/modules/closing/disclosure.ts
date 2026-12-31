import type { Content } from 'pdfmake/interfaces'
import { equityInOneRow, lateFine, mustDisclose, publicationDocuments, type PublicationWay, publicityDocuments, shortenMedium, undisclosed, withheldNote } from '../../../core/closing/disclosure.ts'
import { entityOf, sizeName } from '../../../core/closing/entity.ts'
import { publicationFee, type SizeClass } from '../../../core/closing/size.ts'
import { addDays, formatDate, today, year } from '../../../core/dates.ts'
import { type Cents, formatCents } from '../../../core/money.ts'
import { flatten, type StatementNode } from '../../../core/reports/statements.ts'
import { publication } from '../../../core/tax/deadlines.ts'
import { el, xml, type XmlNode } from '../../../core/xml.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { Failures } from '../../jobs.ts'
import { AppError, type Client, legalForms } from '../../module.ts'
import { renderPdf } from '../../pdf.ts'
import { type FiscalYear, fiscalYears } from '../clients/index.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import type { HgbStatement } from '../reports/service.ts'
import { longDate, noteContent, signature, statementTable } from './document.ts'
import { type NoteDocument, noteDocument } from './notes.ts'
import { publicityDuty, publicityState, publicityView } from './publicity.ts'
import { reportSettings } from './reportParts.ts'
import { sizeInput, type SizeView } from './size.ts'
import { logClosing } from './store.ts'
import { courtName } from './values.ts'
import { closingStatement, type YearNames, yearNames } from './statement.ts'
import { sizeOf, statementOf } from './workbench.ts'

export interface Publication {
  way: PublicationWay
  approvedOn: string | null
  sentOn: string | null
  orderNumber: string | null
  publishedOn: string | null
  proofId: number | null
  note: string | null
}
export const publicationOf = (db: Db, fy: FiscalYear): Publication | null => db.one<Publication>('SELECT way, approvedOn, sentOn, orderNumber, publishedOn, proofId, note FROM closingPublications WHERE fiscalYearId = ? AND clientId = ?', [fy.id, fy.clientId])

const deadlineRef = (fy: FiscalYear) => `publication:${fy.clientId}:${year(fy.end)}`
const requireDuty = (db: Db, client: Client, fy: FiscalYear): void => {
  if (!mustDisclose(client.legalForm) && !publicityDuty(db, client, fy)) throw new AppError('Dieser Mandant muss seinen Abschluss nicht offenlegen.')
}

export function savePublication(db: Db, client: Client, fy: FiscalYear, input: Publication, userId: number | null): void {
  requireDuty(db, client, fy)
  const size = sizeOf(db, client, fy)?.size
  if (input.way === 'deposit' && size !== 'kleinst') throw new AppError('Hinterlegen darf nur, wer zur Klasse Kleinst gehört (§ 326 Abs. 2 HGB).', 'way')
  if (input.approvedOn && input.approvedOn <= fy.end) throw new AppError('Festgestellt wird der Abschluss erst nach dem Stichtag.', 'approvedOn')
  if (input.proofId && !db.value('SELECT id FROM documents WHERE id = ? AND clientId = ?', [input.proofId, client.id])) throw new AppError('Diesen Nachweis gibt es nicht.', 'proofId')
  const before = publicationOf(db, fy)
  db.tx(() => {
    db.run('DELETE FROM closingPublications WHERE fiscalYearId = ?', [fy.id])
    db.insert('closingPublications', { ...input, clientId: client.id, fiscalYearId: fy.id })
    if (input.publishedOn && !before?.publishedOn) logClosing(db, fy, userId, input.way === 'deposit' ? 'deposited' : 'published', input.orderNumber)
    if (input.publishedOn) finishDeadline(db, deadlineRef(fy), userId)
  })
}

/** Enters the day into the deadline book of the firm. */
export function publicationDeadline(db: Db, client: Client, fy: FiscalYear): string | null {
  const publicity = publicityDuty(db, client, fy)
  if ((!mustDisclose(client.legalForm) && !publicity) || client.profitMethod !== 'bilanz') return null
  const { due, label } = publication(fy.end, publicity ? publicity.listed : sizeInput(db, fy).listed)
  setDeadline(db, { clientId: client.id, kind: 'publication', title: `${label} ${fy.name}`, due, ref: deadlineRef(fy) })
  return due
}

/** Drawing up and disclosing under the Publizitätsgesetz; nothing in the master data hints at either (§ 5 Abs. 1, § 9 Abs. 1 PublG). */
export function publicityDeadlines(db: Db, client: Client, fy: FiscalYear): void {
  const { due = null } = publicityView(db, client, fy) ?? {}
  if (!due) return
  if (fy.status === 'open') setDeadline(db, { clientId: client.id, kind: 'accounts', title: `Jahresabschluss zum ${formatDate(fy.end)} aufstellen`, due, ref: `accounts:${client.id}:${year(fy.end)}` })
  if (!publicationOf(db, fy)?.publishedOn) publicationDeadline(db, client, fy)
}
/** Every day for the year that ended last: the third large date in a row passes without anybody pressing a button. */
export function findPublicityDuties(db: Db): void {
  const failed = new Failures('Fristen der Rechnungslegung nach dem PublG')
  for (const id of db.all<{ id: number }>("SELECT id FROM clients WHERE archived = 0 AND profitMethod = 'bilanz'").map((r) => r.id)) {
    try {
      const client = getClient(db, id)
      const last = fiscalYears(db, id).find((y) => y.end < today())
      if (last && last.end > addDays(today(), -366) && publicityDuty(db, client, last)) publicityDeadlines(db, client, last)
    } catch (error) {
      failed.add(id, error)
    }
  }
  failed.report(db)
}

export interface Disclosed {
  size: SizeClass
  statement: HgbStatement
  aktiva: StatementNode[]
  passiva: StatementNode[]
  guv: StatementNode[] | null
  /** Stands in for the income statement (§ 5 Abs. 5 Satz 3 PublG). */
  annex: NoteDocument | null
  notes: NoteDocument | null
  management: NoteDocument | null
}
/** The accounts with every relief the size class gives (§§ 326, 327 HGB). */
export function disclosed(db: Db, client: Client, fy: FiscalYear): Disclosed {
  requireDuty(db, client, fy)
  const full = statementOf(db, fy)
  const view = sizeOf(db, client, fy, full)
  const size = view?.size ?? 'gross'
  const { publicity } = reportSettings(db, fy)
  const { method, gross } = reportSettings(db, fy)
  const statement = closingStatement(db, client, fy, { size, method, grossResult: gross })
  const cut = (nodes: StatementNode[]) => (size === 'mittel' ? shortenMedium(nodes) : nodes)
  const text = (kind: 'anhang' | 'anlage' | 'unterBilanz' | 'lage'): NoteDocument => {
    const doc = noteDocument(db, client, fy, full, view, kind)
    return { ...doc, sections: doc.sections.map((s) => ({ ...s, items: s.items.filter((i) => i.included && !withheldNote(size, i)) })).filter((s) => s.items.length) }
  }
  if (publicity) {
    const merchant = entityOf(client).law === 'merchant'
    const wide = !merchant || publicity.listed
    const short = merchant && publicity.shortIncome
    const one = merchant && publicity.oneEquity && client.legalForm !== 'einzelunternehmen' ? equityInOneRow(statement.aktiva, statement.passiva) : null
    const { total } = statement
    return {
      size, statement: one ? { ...statement, total: { aktiva: total.aktiva - one.less.amount, passiva: total.passiva - one.less.amount, previousAktiva: total.previousAktiva - one.less.previous, previousPassiva: total.previousPassiva - one.less.previous } } : statement, aktiva: one?.aktiva ?? statement.aktiva, passiva: one?.passiva ?? statement.passiva,
      guv: short ? null : statement.guv, annex: short ? text('anlage') : null, notes: wide ? text('anhang') : null, management: wide ? text('lage') : null,
    }
  }
  const big = size === 'mittel' || size === 'gross'
  return { annex: null, size, statement, aktiva: cut(statement.aktiva), passiva: cut(statement.passiva), guv: big ? statement.guv : null, notes: text(size === 'kleinst' ? 'unterBilanz' : 'anhang'), management: big ? text('lage') : null }
}

const relief: Record<SizeClass, string | null> = { kleinst: '§ 326 Abs. 2 HGB', klein: '§ 326 Abs. 1 HGB', mittel: '§ 327 HGB', gross: null }
const headLines = (client: Client, fy: FiscalYear, { size, annex }: Disclosed, approvedOn: string | null) => [
  `${legalForms[client.legalForm]} mit Sitz in ${client.city ?? '[Sitz]'}${client.registerNumber ? `, ${[courtName(client), client.registerNumber].filter(Boolean).join(' ')}` : ''}`,
  `Wirtschaftsjahr vom ${formatDate(fy.start)} bis ${formatDate(fy.end)}`,
  ...(approvedOn ? [`Der Jahresabschluss wurde am ${formatDate(approvedOn)} festgestellt.`] : []),
  ...(!mustDisclose(client.legalForm) ? [`Offengelegt nach § 9 PublG.${annex ? ' An die Stelle der Gewinn- und Verlustrechnung tritt die Anlage zur Bilanz.' : ''}`] : []),
  ...(relief[size] ? [`Für die Offenlegung wurden die Erleichterungen nach ${entityOf(client).law === 'cooperative' ? '§ 339 Abs. 2 in Verbindung mit ' : ''}${relief[size]} genutzt.`] : []),
]

export function publicationPdf(db: Db, client: Client, fy: FiscalYear, draft: boolean): Promise<Uint8Array> {
  const d = disclosed(db, client, fy)
  const approvedOn = publicationOf(db, fy)?.approvedOn ?? null
  if (!draft && !approvedOn) throw new AppError('Bitte zuerst den Tag der Feststellung eintragen.', 'approvedOn')
  const years = yearNames(db, fy)
  const { total } = d.statement
  const heading = (text: string, breaks = false): Content => ({ text, fontSize: 13, bold: true, margin: [0, 12, 0, 8], ...(breaks ? { pageBreak: 'before' as const } : {}) })
  const small = d.size === 'kleinst'
  return renderPdf({
    pageMargins: [56, 56, 48, 56], info: { title: `Offenlegung ${client.name} ${fy.name}` },
    ...(draft ? { watermark: { text: 'Entwurf', color: '#8a8a8a', opacity: 0.12, bold: true, angle: -52 } } : {}),
    footer: (page: number, pages: number) => ({ margin: [56, 20, 48, 0], text: `${page} / ${pages}`, alignment: 'right', style: 'muted', fontSize: 8 }),
    content: [
      { text: client.name, fontSize: 18, bold: true }, { text: `Jahresabschluss zum ${longDate(fy.end)}`, fontSize: 13, margin: [0, 2, 0, 8] },
      ...headLines(client, fy, d, approvedOn).map((text): Content => ({ text, style: 'muted' })),
      heading('Bilanz'),
      statementTable('Aktiva', d.aktiva, years.balance, { label: 'Summe Aktiva', amount: total.aktiva, previous: total.previousAktiva }),
      statementTable('Passiva', d.passiva, years.balance, { label: 'Summe Passiva', amount: total.passiva, previous: total.previousPassiva }),
      ...(d.guv ? [heading('Gewinn- und Verlustrechnung', true), statementTable(null, d.guv, years.result)] : []),
      ...(d.annex?.sections.length ? [heading('Anlage zur Bilanz', true), ...noteContent(d.annex)] : []),
      ...(d.notes?.sections.length ? [heading(small ? 'Angaben unter der Bilanz' : 'Anhang', !small), ...noteContent(d.notes, { numbered: !small, headings: !small })] : []),
      ...(d.management?.sections.length ? [heading('Lagebericht', true), ...noteContent(d.management)] : []),
      signature(client),
    ],
  })
}

export interface WebValue {
  no: string
  label: string
  depth: number
  amount: Cents
  previous: Cents
  total?: boolean
}
export interface WebTable {
  title: string
  years: YearNames
  rows: WebValue[]
}
/** Figures in the order of the web form of the Unternehmensregister. */
export function webValues(d: Disclosed, years: ReturnType<typeof yearNames>): WebTable[] {
  const rows = (nodes: StatementNode[]) => flatten(nodes).map(({ node, depth }): WebValue => ({ no: node.no, label: node.label, depth, amount: node.amount, previous: node.previous }))
  const { total } = d.statement
  return [
    { title: 'Aktiva', years: years.balance, rows: [...rows(d.aktiva), { no: '', label: 'Summe Aktiva', depth: 0, amount: total.aktiva, previous: total.previousAktiva, total: true }] },
    { title: 'Passiva', years: years.balance, rows: [...rows(d.passiva), { no: '', label: 'Summe Passiva', depth: 0, amount: total.passiva, previous: total.previousPassiva, total: true }] },
    ...(d.guv ? [{ title: 'Gewinn- und Verlustrechnung', years: years.result, rows: rows(d.guv) }] : []),
  ]
}

/** Texts of the notes as they are pasted into the web form. */
export const plainNotes = (doc: NoteDocument | null): string =>
  (doc?.sections ?? []).map((s) => [s.title, ...s.items.map((i) => i.parts.map((p) => (p.kind === 'text' ? p.text : `[Tabelle: ${doc!.values.tables[p.name]?.heading ?? i.title}, siehe Datei]`)).join('\n'))].join('\n\n')).join('\n\n\n')

const cell = (value: string | number | null | undefined, money: boolean): XmlNode => el('td', money ? { class: 'n' } : null, typeof value === 'number' ? (money ? formatCents(value) : String(value)) : (value ?? ''))
function noteMarkup(doc: NoteDocument): XmlNode[] {
  return doc.sections.flatMap((s) => [
    el('h3', null, s.title),
    ...s.items.flatMap((i): XmlNode[] => i.parts.flatMap((p): XmlNode[] => {
      if (p.kind === 'text') return p.text.split('\n\n').map((t) => el('p', null, t))
      const table = doc.values.tables[p.name]
      if (!table?.columns || !table.rows) return []
      const columns = table.columns
      return [el('table', null, el('thead', null, el('tr', null, columns.map((c) => el('th', null, c.label)))), el('tbody', null, table.rows.map((r) => el('tr', null, columns.map((c, n) => cell(r.cells[n], c.type === 'money'))))))]
    })),
  ])
}
const style = 'body{font:14px/1.45 sans-serif;max-width:900px;margin:24px auto;padding:0 16px}table{border-collapse:collapse;width:100%;margin:8px 0 20px}th,td{padding:3px 6px;text-align:left;vertical-align:top;border-bottom:1px solid #ddd}.n{text-align:right;white-space:nowrap}.t td{font-weight:bold}.d1{padding-left:20px}.d2{padding-left:40px}'
/** One XHTML file with everything that is disclosed; tables stay within 900 px. */
export function publicationXhtml(db: Db, client: Client, fy: FiscalYear): string {
  const d = disclosed(db, client, fy)
  const table = ({ title, rows, years: [now, before] }: WebTable) => [
    el('h2', null, title),
    el('table', null, el('thead', null, el('tr', null, el('th', null, ''), el('th', { class: 'n' }, `${now} EUR`), before && el('th', { class: 'n' }, `${before} EUR`))), el('tbody', null, rows.map((r) => el('tr', r.total ? { class: 't' } : null, el('td', r.depth ? { class: `d${Math.min(2, r.depth)}` } : null, `${r.no} ${r.label}`.trim()), cell(r.amount, true), before && cell(r.previous, true))))),
  ]
  const body = [
    el('h1', null, client.name), el('p', null, `Jahresabschluss zum ${longDate(fy.end)}`), ...headLines(client, fy, d, publicationOf(db, fy)?.approvedOn ?? null).map((t) => el('p', null, t)),
    ...webValues(d, yearNames(db, fy)).flatMap(table),
    ...(d.annex?.sections.length ? [el('h2', null, 'Anlage zur Bilanz'), ...noteMarkup(d.annex)] : []),
    ...(d.notes?.sections.length ? [el('h2', null, d.size === 'kleinst' ? 'Angaben unter der Bilanz' : 'Anhang'), ...noteMarkup(d.notes)] : []),
    ...(d.management?.sections.length ? [el('h2', null, 'Lagebericht'), ...noteMarkup(d.management)] : []),
  ]
  return xml(el('html', { xmlns: 'http://www.w3.org/1999/xhtml', lang: 'de', 'xml:lang': 'de' }, el('head', null, el('title', null, `${client.name} ${fy.name}`), el('style', null, style)), el('body', null, body)))
}

/** Declaration that goes with a deposit (§ 326 Abs. 2 HGB), with the figures of the dates that count (§ 267 Abs. 4 HGB). */
export const depositDeclaration = (client: Client, fy: FiscalYear, view: SizeView): string => {
  const kept = (y: SizeView['years'][number]) => y.limits.find((l) => l.name === 'kleinst')!.kept
  const [now, before] = view.years.toReversed()
  const at = addDays(fy.start, -1)
  const dates = before ? `an den maßgeblichen Abschlussstichtagen (${formatDate(fy.end)}: ${kept(now!)} von 3 eingehalten; ${formatDate(at)}: ${kept(before)} von 3)` : `an ihrem ersten Abschlussstichtag, dem ${formatDate(fy.end)} (${kept(now!)} von 3 eingehalten),`
  const cooperative = entityOf(client).law === 'cooperative'
  return `Die ${client.name} erklärt, dass sie ${dates} die Grenzen des § 267a Abs. 1 HGB${cooperative ? ' eingehalten hat und eine Kleinstgenossenschaft ist (§ 336 Abs. 2 Satz 3, ' : ' eingehalten hat ('}§ 267 Abs. 4 HGB). Die Bilanz soll nach § 326 Abs. 2 HGB dauerhaft hinterlegt werden.`
}

export function disclosureView(db: Db, client: Client, fy: FiscalYear) {
  const { publicity } = reportSettings(db, fy)
  if (client.profitMethod !== 'bilanz' || (!mustDisclose(client.legalForm) && !publicity)) return { must: false as const, legalForm: legalForms[client.legalForm], reason: undisclosed(entityOf(client)), publicity: publicityState(db, client, fy) }
  const view = sizeOf(db, client, fy)
  const size = view?.size ?? 'gross'
  const entity = entityOf(client)
  const d = disclosed(db, client, fy)
  const state = publicationOf(db, fy)
  const way = state?.way ?? (size === 'kleinst' ? 'deposit' : 'publish')
  const { due } = publication(fy.end, publicity ? publicity.listed : view!.input.listed)
  const proof = state?.proofId ? db.value<string>('SELECT name FROM documents WHERE id = ?', [state.proofId]) : null
  return {
    must: true as const, size, sizeName: publicity ? 'Nach dem Publizitätsgesetz' : sizeName(size, entity), byAct: publicity !== null, canDeposit: size === 'kleinst', way, state, proof, due, overdue: !state?.publishedOn && due < today(), soon: !state?.publishedOn && due <= addDays(today(), 30), fee: publicationFee(size), fine: lateFine(size, way), fineOnRequest: entity.law === 'cooperative',
    documents: publicity ? publicityDocuments(entity, { ...publicity, board: Boolean(d.notes?.flags.aufsichtsrat) }) : publicationDocuments(size, entity, { board: Boolean(d.notes?.flags.aufsichtsrat) }), annex: plainNotes(d.annex), values: webValues(d, yearNames(db, fy)), notes: plainNotes(d.notes), management: plainNotes(d.management), missing: [...new Set([...(d.annex?.missing ?? []), ...(d.notes?.missing ?? []), ...(d.management?.missing ?? [])])],
    declaration: view && size === 'kleinst' && view.years.at(-1)!.legal === 'kleinst' ? depositDeclaration(client, fy, view) : null,
  }
}
