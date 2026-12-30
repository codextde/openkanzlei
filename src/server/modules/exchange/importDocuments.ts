import { XMLParser } from 'fast-xml-parser'
import { formatDate } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { csvDocuments, fileFinder } from '../../../core/exchange/csvMaster.ts'
import { docKey } from '../../../core/opos/match.ts'
import { openZip, zipBudget, ZipError, type ZipFile } from '../../../core/zip.ts'
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { typeOf } from '../documents/mime.ts'
import { type DocumentKind, documentKinds, type DocumentRow, readBytes, saveBytes, saveDocument } from '../files/service.ts'
import { updateEntry } from '../ledger/service.ts'
import { type ImportRow, sheetOf } from './importFile.ts'
import { finish, item } from './importRun.ts'
import type { MasterCheck } from './importMaster.ts'
import { count, documentGuid } from './settings.ts'

const mimes: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', tif: 'image/tiff', tiff: 'image/tiff', xml: 'application/xml' }
const guidIn = (text: string) => text.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0]?.toLowerCase() ?? null

/** Our file for a GUID: handed out by us, or remembered from an import. */
export function documentByGuid(db: Db, clientId: number, guid: string): number | null {
  const known = db.value<number>('SELECT documentId FROM exchangeGuids WHERE clientId = ? AND guid = ?', [clientId, guid])
  if (known) return known
  let own = ownGuids.get(db)?.get(clientId)
  const total = db.value<number>('SELECT COUNT(*) FROM documents WHERE clientId = ?', [clientId])!
  if (!own || own.total !== total) {
    own = { total, ids: new Map(db.all<Pick<DocumentRow, 'id' | 'clientId' | 'sha'>>('SELECT id, clientId, sha FROM documents WHERE clientId = ? AND deletedAt IS NULL', [clientId]).map((d) => [documentGuid(d), d.id])) }
    if (!ownGuids.has(db)) ownGuids.set(db, new Map())
    ownGuids.get(db)!.set(clientId, own)
  }
  return own.ids.get(guid) ?? null
}
const ownGuids = new WeakMap<Db, Map<number, { total: number; ids: Map<string, number> }>>()

interface Described {
  guid: string | null
  title: string | null
  kind: DocumentKind | null
  number: string | null
  date: string | null
  amount: number | null
  partner: string | null
  folder?: string | null
}

const list = <T>(value: T | T[] | undefined): T[] => (value === undefined ? [] : Array.isArray(value) ? value : [value])

/** What document.xml and the booking files of the package say about each file. */
function describe(files: ZipFile[]): Map<string, Described> {
  const result = new Map<string, Described>()
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false, processEntities: false })
  const read = (f: ZipFile) => parser.parse(new TextDecoder().decode(f.bytes())) as Record<string, any>
  const base = (name: string) => name.split('/').at(-1)!
  const byName = new Map(files.map((f) => [base(f.name), f]))
  const index = byName.get('document.xml')
  if (!index) return result
  for (const d of list<any>(read(index).archive?.content?.document)) {
    const extensions = list<any>(d.extension)
    const ledger = extensions.find((x) => x['@datafile'])
    const proposal = ledger && byName.get(base(ledger['@datafile']))
    const consolidate = proposal && read(proposal).LedgerImport?.consolidate
    const type = String(ledger?.['@type'] ?? '')
    const line = consolidate && list<any>(consolidate.accountsPayableLedger ?? consolidate.accountsReceivableLedger ?? consolidate.cashLedger)[0]
    const folder = list<any>(ledger?.property).find((p) => p['@key'] === '3')?.['@value'] as string | undefined
    const described: Described = {
      guid: d['@guid']?.toLowerCase() ?? null, title: d.description ? String(d.description) : null,
      kind: /Payable/.test(type) ? 'invoice_in' : /Receivable/.test(type) ? 'invoice_out' : /cash/.test(type) ? 'cash' : ((Object.entries(documentKinds).find(([, label]) => label === folder)?.[0] as DocumentKind | undefined) ?? null),
      number: consolidate?.['@consolidatedInvoiceId'] ?? null, date: consolidate?.['@consolidatedDate'] ?? null, amount: consolidate ? Math.round(Number(consolidate['@consolidatedAmount']) * 100) || null : null,
      partner: line ? String(line.supplierName ?? line.customerName ?? '') || null : null,
    }
    for (const x of extensions) if (x['@name']) result.set(base(x['@name']), described)
    if (ledger) result.set(base(ledger['@datafile']), { ...described, guid: null, kind: null })
  }
  return result
}

const kindWords: [RegExp, DocumentKind][] = [
  [/eingangs?rechnung|rechnungseingang|lieferantenrechnung/i, 'invoice_in'], [/ausgangs?rechnung|rechnungsausgang|kundenrechnung/i, 'invoice_out'], [/kontoauszug|bankauszug/i, 'bank'], [/kassen?|barbeleg/i, 'cash'], [/quittung/i, 'receipt'], [/vertrag/i, 'contract'], [/bescheid/i, 'assessment'], [/brief|schreiben|korrespondenz|e-?mail/i, 'letter'],
]
const kindOf = (text: string | null): DocumentKind | null =>
  !text ? null : ((Object.entries(documentKinds).find(([, label]) => label.toLowerCase() === text.toLowerCase())?.[0] as DocumentKind | undefined) ?? kindWords.find(([word]) => word.test(text))?.[1] ?? null)

/** What the list of an archive medium says about its files, and which of them are not there. */
function listed(db: Db, i: ImportRow, names: string[]): { about: Map<string, Described>; missing: string[] } {
  const about = new Map<string, Described>()
  const missing: string[] = []
  if (!i.info.list) return { about, missing }
  const find = fileFinder(names)
  for (const d of csvDocuments(sheetOf(db, i), i.options.mapping ?? {})) {
    const name = find(d.file)
    if (name) about.set(name, { guid: null, title: d.title, kind: kindOf(d.kind), number: d.number, date: d.date, amount: d.amount, partner: d.partner, folder: d.folder })
    else missing.push(d.file)
  }
  return { about, missing }
}

const isFile = (name: string) => /\.(pdf|jpe?g|png|tiff?|xml)$/i.test(name) && !/(^|\/)index\.xml$/i.test(name)
/** What would be filed, before anything is unpacked. */
export function checkDocuments(db: Db, i: ImportRow): MasterCheck {
  const files = openZip(readBytes(db, i.sha), { budget: zipBudget(1000) })
  const { about, missing } = listed(db, i, files.map((f) => f.name))
  const rows = files.filter((f) => about.has(f.name) || isFile(f.name))
  const notes = missing.length ? [`${count(missing.length, 'Datei steht', 'Dateien stehen')} im Verzeichnis, ${missing.length === 1 ? 'fehlt' : 'fehlen'} aber im Archiv: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ' und weitere' : ''}.`] : []
  const bare = rows.length - about.size
  if (about.size && bare) notes.push(`${count(bare, 'Datei steht', 'Dateien stehen')} nicht im Verzeichnis und ${bare === 1 ? 'kommt' : 'kommen'} ohne Angaben in die Ablage.`)
  return {
    rows: rows.length, counts: { new: rows.length, changed: 0, same: 0, skipped: 0 }, problems: [], notes,
    sample: rows.slice(0, 200).map((f, n) => {
      const d = about.get(f.name)
      return { line: n + 1, key: d?.number ?? '', name: d?.title ?? f.name.split('/').at(-1)!, detail: [d?.date && formatDate(d.date), d?.partner, d?.title ? f.name.split('/').at(-1) : null].filter(Boolean).join(', '), state: 'new' as const }
    }),
  }
}

/** Files a package and ties the files to the postings: by GUID, otherwise by document number when only one fits. */
export function runDocuments(db: Db, client: Client, i: ImportRow, userId: number | null): void {
  try {
    fileAway(db, client, i, userId)
  } catch (error) {
    throw error instanceof ZipError ? new AppError(error.message) : error
  }
}
function fileAway(db: Db, client: Client, i: ImportRow, userId: number | null): void {
  // One file after the other: only one is in memory at a time.
  const all = openZip(readBytes(db, i.sha), { budget: zipBudget(1000), perFile: 60 * 1024 * 1024 })
  const fromList = listed(db, i, all.map((f) => f.name)).about
  const files = all.filter((f) => fromList.has(f.name) || isFile(f.name))
  const about = describe(files)
  const proposals = new Set([...about].filter(([name, d]) => d.kind === null && d.guid === null && name.endsWith('.xml')).map(([name]) => name))
  let saved = 0
  let linked = 0
  let locked = 0
  let refused = 0
  for (const f of files) {
    const name = f.name.split('/').at(-1)!
    if (name === 'document.xml' || proposals.has(name)) continue
    const d = fromList.get(f.name) ?? about.get(name)
    const guid = d?.guid ?? guidIn(name)
    const bytes = f.bytes()
    let mime = mimes[name.split('.').at(-1)!.toLowerCase()]
    try {
      mime ??= typeOf(name, bytes)
    } catch {
      refused++
      continue
    }
    const sha = saveBytes(db, bytes)
    let id = db.value<number>('SELECT id FROM documents WHERE clientId = ? AND sha = ? AND deletedAt IS NULL', [client.id, sha])
    if (!id) {
      id = saveDocument(db, { clientId: client.id, name, mime, bytes, kind: d?.kind ?? 'other', status: 'filed', title: d?.title, folder: d?.folder, number: d?.number, date: d?.date, amount: d?.amount, partnerName: d?.partner, source: 'import', userId })
      item(db, i.id, 'document', id)
      saved++
    }
    if (guid) db.run('INSERT INTO exchangeGuids (clientId, guid, documentId) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET documentId = excluded.documentId', [client.id, guid, id])
    const targets = guid ? db.all<{ entryId: number }>('SELECT entryId FROM exchangeWaiting WHERE clientId = ? AND guid = ?', [client.id, guid]).map((r) => r.entryId) : []
    const found = targets.length ? targets : byNumber(db, client.id, d?.number ?? name.replace(/\.[^.]+$/, ''), d?.amount ?? null, d?.date ?? null)
    for (const entryId of found) {
      const entry = db.one<EntryInput & { journalNo: number | null; reversal: boolean; documentId: number | null }>('SELECT * FROM entries WHERE id = ? AND clientId = ?', [entryId, client.id])
      if (!entry || entry.documentId) continue
      if (entry.journalNo !== null) {
        locked++
        continue
      }
      updateEntry(db, client.id, entryId, { ...entry, reversal: Boolean(entry.reversal), documentId: id }, userId)
      db.run('DELETE FROM exchangeWaiting WHERE entryId = ?', [entryId])
      db.update('documents', id, { status: 'booked' })
      linked++
    }
  }
  finish(db, i, { files: files.length, saved, linked, locked, refused, waiting: db.value<number>('SELECT COUNT(*) FROM exchangeWaiting WHERE clientId = ?', [client.id]) })
  writeAudit(db, userId, client.id, 'import', 'exchangeImport', i.id, { file: i.name, saved, linked })
}

function byNumber(db: Db, clientId: number, number: string, amount: number | null, date: string | null): number[] {
  const key = docKey(number)
  if (!key || (key.length < 3 && !date)) return []
  const hits = db.all<{ id: number; doc1: string; date: string }>(
    "SELECT id, doc1, date FROM entries WHERE clientId = $clientId AND documentId IS NULL AND doc1 IS NOT NULL AND ($amount IS NULL OR amount = $amount) AND phase = 'run' AND NOT (account IN (SELECT account FROM partners WHERE clientId = $clientId) AND contra IN (SELECT account FROM partners WHERE clientId = $clientId)) AND doc1 LIKE $like",
    { clientId, amount, like: `%${number.replace(/[%_]/g, '').slice(-4)}%` },
    // A short number alone says little; the same day makes it certain.
  ).filter((e) => docKey(e.doc1) === key && (key.length >= 3 || e.date === date))
  // The payment carries the same number; the invoice is the older entry.
  return hits.length === 0 || (amount === null && hits.length > 2) ? [] : [hits[0]!.id]
}
