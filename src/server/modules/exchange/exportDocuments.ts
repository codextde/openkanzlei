import { localDay, localTime } from '../../../core/dates.ts'
import { type PackageDocument, packageLimits, type Proposal, proposalFile, proposalXml, documentXml, safeFileName } from '../../../core/exchange/documentPackage.ts'
import { keyOut } from '../../../core/exchange/taxKeyBridge.ts'
import type { ZipEntry } from '../../../core/exchange/zip.ts'
import { parseTaxKey } from '../../../core/ledger/taxkeys.ts'
import { sum } from '../../../core/money.ts'
import { vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { documentKinds, type DocumentRow, limitedNote, readDocument } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import type { EntryRow, Partner } from '../ledger/service.ts'
import type { Note } from './exportDatev.ts'
import { chartView, count, documentGuid, receiverNumbers } from './settings.ts'

type Doc = Pick<DocumentRow, 'id' | 'clientId' | 'sha' | 'name' | 'mime' | 'size' | 'kind' | 'title' | 'number' | 'date' | 'partnerName' | 'createdAt'> & { booked: string | null }
export interface PackagePart {
  documents: (PackageDocument & { doc: Doc })[]
  bytes: number
}
export interface DocumentQuery {
  from: string
  to: string
  onlyNew: boolean
}

const accepted = /^(application\/(pdf|xml)|text\/xml|image\/(jpeg|png|tiff|bmp|gif))$/

export function planPackage(db: Db, client: Client, q: DocumentQuery): { parts: PackagePart[]; notes: Note[]; proposals: number } {
  const all = db.all<Doc & { limited: number }>(
    `SELECT d.id, d.clientId, d.sha, d.name, d.mime, d.size, d.kind, d.title, d.number, d.date, d.partnerName, d.createdAt, d.limited, (SELECT MIN(e.date) FROM entries e WHERE e.documentId = d.id AND e.clientId = d.clientId) AS booked
     FROM documents d WHERE d.clientId = $clientId AND d.deletedAt IS NULL AND d.kind IN ('invoice_in','invoice_out','receipt','cash','bank','contract','letter','other') ORDER BY COALESCE(d.date, substr(d.createdAt, 1, 10)), d.id`,
    { clientId: client.id },
  ).filter((d) => {
    const day = d.booked ?? d.date ?? localDay(d.createdAt)
    return day >= q.from && day <= q.to
  })
  const rows = all.filter((d) => !d.limited)
  const before = q.onlyNew
    ? new Set(db.all<{ key: string }>("SELECT s.key FROM exchangeSent s JOIN exchangeExports x ON x.id = s.exportId WHERE s.clientId = ? AND s.entity = 'document' AND x.cancelledAt IS NULL", [client.id]).map((r) => r.key))
    : new Set<string>()
  const notes: Note[] = all.length > rows.length ? [{ level: 'warn', text: limitedNote(all.length - rows.length) }] : []
  const fresh = rows.filter((d) => !before.has(String(d.id)))
  const usable = fresh.filter((d) => accepted.test(d.mime) && d.size <= packageLimits.file)
  if (usable.length < fresh.length) notes.push({ level: 'warn', text: `${count(fresh.length - usable.length, 'Datei bleibt', 'Dateien bleiben')} draußen: Erlaubt sind PDF, XML und Bilder bis 20 MB.` })
  const parts: PackagePart[] = []
  let proposals = 0
  let credits = 0
  for (const doc of usable) {
    const { proposal, credit } = proposalOf(db, client, doc)
    if (proposal) proposals++
    if (credit) credits++
    const month = (doc.booked ?? doc.date ?? localDay(doc.createdAt)).slice(0, 7)
    let part = parts.at(-1)
    if (!part || part.documents.length >= packageLimits.documents || part.bytes + doc.size > packageLimits.bytes) parts.push((part = { documents: [], bytes: 0 }))
    part.documents.push({ doc, guid: documentGuid(doc), fileName: safeFileName(doc.name, doc.id), title: doc.title ?? ([doc.partnerName, doc.number].filter(Boolean).join(' ') || null), month, folder: documentKinds[doc.kind], proposal })
    part.bytes += doc.size
  }
  if (credits) notes.push({ level: 'plain', text: `${count(credits, 'Gutschrift geht', 'Gutschriften gehen')} ohne Buchungsvorschlag mit: Die Schnittstelle nimmt nur positive Beträge an.` })
  return { parts, notes, proposals }
}

function proposalOf(db: Db, client: Client, doc: Doc): { proposal: Proposal | null; credit: boolean } {
  const none = { proposal: null, credit: false }
  const chart = getChart(db, client)
  const view = chartView(chart)
  const entries = db.all<EntryRow>("SELECT * FROM entries WHERE clientId = ? AND documentId = ? AND book IN ('all','hgb') ORDER BY id", [client.id, doc.id]).filter((e) => !e.reversal)
  const lines = entries.flatMap((e) => {
    const person = [e.account, e.contra].find((nr) => ['customer', 'supplier'].includes(chart.get(nr)?.kind ?? ''))
    if (!person) return []
    const other = person === e.account ? e.contra : e.account
    const target = chart.get(other)
    if (!target || target.bank || target.cash || target.kind === 'customer' || target.kind === 'supplier') return []
    const debit = (person === e.account) === (e.side === 'S')
    const receivable = chart.get(person)!.kind === 'customer'
    return [{ e, person, other, receivable, positive: receivable === debit }]
  })
  const first = lines[0]
  if (!first || lines.some((l) => l.person !== first.person || l.e.date !== first.e.date || documentsDiffer(l.e, first.e))) return none
  if (lines.some((l) => !l.positive)) return { proposal: null, credit: true }
  const partner = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [client.id, first.person])!
  return {
    credit: false,
    proposal: {
      side: first.receivable ? 'receivable' : 'payable', date: first.e.date, number: first.e.doc1 ?? doc.number ?? String(doc.id), dueDate: first.e.dueDate, deliveryDate: first.e.serviceDate,
      partnerAccount: first.person, partnerName: partner.name, partnerCity: partner.city, iban: partner.iban, bic: partner.bic, vatId: first.receivable ? null : partner.vatId,
      lines: lines.map(({ e, other }) => {
        const out = keyOut({ ...e, reversal: false }, view)
        const account = out.replaced?.from === other ? out.replaced.to : other
        const code = parseTaxKey(e.taxKey)?.code ?? (e.taxKey === '40' ? null : chart.get(account)?.auto) ?? null
        const rule = code ? vatRules[code] : null
        return { amount: e.amount, account, key: out.key || null, rate: rule && rule.direction !== 'both' ? rule.rate : 0, text: e.text, cost1: e.cost1, cost2: e.cost2 }
      }),
    },
  }
}
const documentsDiffer = (a: EntryRow, b: EntryRow) => (a.doc1 ?? '') !== (b.doc1 ?? '')

function* packageEntries(db: Db, client: Client, part: PackagePart, at: string, numbers: { consultant: number; client: number }): Generator<ZipEntry> {
  const text = (value: string) => () => new TextEncoder().encode(value)
  yield { name: 'document.xml', bytes: text(documentXml(part.documents, at, { ...numbers, clientName: client.name })) }
  for (const d of part.documents) {
    if (d.proposal) yield { name: proposalFile(d), bytes: text(proposalXml(d.proposal, client.name)) }
    yield { name: d.fileName, bytes: () => readDocument(db, d.doc) }
  }
}

/** Notes what goes out and returns the export; the ZIP is built while it is downloaded. */
export function runPackage(db: Db, client: Client, q: DocumentQuery, userId: number): { id: number; parts: number } {
  receiverNumbers(db, client)
  const plan = planPackage(db, client, q)
  if (plan.parts.length === 0) throw new AppError(q.onlyNew ? 'Seit der letzten Übergabe gibt es keine neuen Belege.' : 'In diesem Zeitraum gibt es keine Belege.')
  const files = plan.parts.map((p, i) => ({ name: `Belege_${client.number}_${q.from}_${q.to}${plan.parts.length > 1 ? `_Teil${i + 1}` : ''}.zip`, rows: p.documents.length, bytes: p.bytes, ids: p.documents.map((d) => d.doc.id) }))
  const documents = plan.parts.flatMap((p) => p.documents)
  const id = db.insert('exchangeExports', {
    clientId: client.id, kind: 'documents', name: files.length === 1 ? files[0]!.name : `Belege_${client.number}_${q.from}_${q.to}`, options: JSON.stringify(q), files: JSON.stringify(files), notes: JSON.stringify(plan.notes),
    count: documents.length, total: sum(documents.map((d) => sum(d.proposal?.lines.map((l) => l.amount) ?? []))), createdAt: new Date().toISOString(), createdBy: userId,
  })
  for (const d of documents) db.run("INSERT INTO exchangeSent (exportId, clientId, entity, key, data) VALUES (?, ?, 'document', ?, '')", [id, client.id, String(d.doc.id)])
  return { id, parts: files.length }
}

/** The same package again, for the download. */
export function packagePart(db: Db, client: Client, exportId: number, index: number): { name: string; entries: Generator<ZipEntry> } {
  const row = db.one<{ files: string; options: string; createdAt: string }>("SELECT files, options, createdAt FROM exchangeExports WHERE id = ? AND clientId = ? AND kind = 'documents'", [exportId, client.id])
  const file = (JSON.parse(row?.files ?? '[]') as { name: string; ids: number[] }[])[index]
  if (!row || !file) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
  const wanted = new Set(file.ids)
  const all = planPackage(db, client, { ...(readRow('Ausgabe von Belegen', row, (r) => JSON.parse(r.options) as DocumentQuery)), onlyNew: false }).parts.flatMap((p) => p.documents)
  return { name: file.name, entries: packageEntries(db, client, { documents: all.filter((d) => wanted.has(d.doc.id)), bytes: 0 }, localTime(row.createdAt), receiverNumbers(db, client)) }
}
