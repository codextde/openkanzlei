import { z } from 'zod'
import { endOfMonth, formatDate, formatMonth, isDate } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import type { Account } from '../../../core/ledger/types.ts'
import { AppError, type ClientCtx, type Permission } from '../../module.ts'
import { type FiscalYear, fiscalYearAt, fiscalYears } from '../clients/index.ts'
import { readableKinds, requireReadable } from '../documents/access.ts'
import { searchDocuments } from '../documents/search.ts'
import { type Doc, dataOf } from '../documents/store.ts'
import { type DocumentKind, documentKinds } from '../files/service.ts'
import { getChart } from '../ledger/chart.ts'
import { balances, type EntryRow } from '../ledger/service.ts'
import { openItems } from '../opos/service.ts'
import { bwa } from '../reports/service.ts'
import { audienceOf, passages, searchHandbook } from './handbook.ts'
import { findLaw, hasLibrary, readBookPiece, readComment, readNorm, readRulingText } from './law.ts'
import type { ToolSpec } from './provider.ts'

/** What an assistant may look things up in. */
export const sources = { figures: 'Zahlen und Buchungen', documents: 'Belege und Dokumente', handbook: 'Handbuch', law: 'Gesetze und Urteile' } as const
export type Source = keyof typeof sources

interface Tool<S extends z.ZodRawShape> {
  name: string
  source: Source
  permission: Permission
  description: string
  shape: S
  /** What the person sees while it runs. */
  step(input: z.output<z.ZodObject<S>>): string
  run(c: ClientCtx, input: z.output<z.ZodObject<S>>): string
}
const tool = <S extends z.ZodRawShape>(t: Tool<S>) => t as unknown as Tool<any>

const date = z.string().describe('JJJJ-MM-TT')
const day = (text: string, name: string) => {
  if (!isDate(text)) throw new AppError(`${name}: Datum als JJJJ-MM-TT angeben.`)
  return text
}
function yearAt(c: ClientCtx, d: string): FiscalYear {
  const fy = fiscalYearAt(c.db, c.clientId, d)
  if (fy) return fy
  throw new AppError(`Für ${formatDate(d)} gibt es kein Wirtschaftsjahr. Vorhanden: ${fiscalYears(c.db, c.clientId).map((y) => `${formatDate(y.start)} bis ${formatDate(y.end)}`).join('; ')}.`)
}
const saldo = (cents: number) => (cents === 0 ? '0,00' : `${formatCents(Math.abs(cents))} ${cents > 0 ? 'S' : 'H'}`)
const cell = (text: string | null | undefined) => (text ?? '').replace(/[|\n\r]+/g, ' ').trim()
const table = (head: string[], rows: string[][]) => [head.join(' | '), ...rows.map((r) => r.map(cell).join(' | '))].join('\n')

const entryRows = (rows: EntryRow[]) => table(['Buchung', 'Datum', 'Soll', 'Haben', 'Betrag', 'Beleg', 'Text'], rows.map((e) => [`${e.id}`, e.date, e.side === 'S' ? e.account : e.contra, e.side === 'S' ? e.contra : e.account, formatCents(e.amount), e.doc1 ?? '', e.text ?? '']))
const most = 150

const stichtag = z.string().describe('leer für die heutige Fassung; sonst der Tag, um den es geht, als JJJJ-MM-TT, bei einem Steuerjahr der 31.12. des Jahres')
export const tools = [
  tool({
    name: 'konten_suchen', source: 'figures', permission: 'rewe:read', description: 'Findet Konten, Kunden und Lieferanten nach Name oder Nummer. Zuerst benutzen, wenn die Kontonummer nicht bekannt ist.',
    shape: { suche: z.string().describe('Teil des Namens oder der Nummer') },
    step: (i) => `Sucht Konto „${i.suche}“`,
    run(c, i) {
      const words = i.suche.toLowerCase().split(/\s+/).filter(Boolean)
      const moved = new Set(c.db.all<{ account: string }>('SELECT DISTINCT account FROM postings WHERE clientId = ?', [c.clientId]).map((r) => r.account))
      const found = getChart(c.db, c.client).all().filter((a) => words.every((w) => `${a.nr} ${a.name}`.toLowerCase().includes(w))).sort((a, b) => Number(moved.has(b.nr)) - Number(moved.has(a.nr)))
      return found.length === 0 ? 'Kein Konto gefunden.' : table(['Konto', 'Name', 'Art', 'bebucht'], found.slice(0, 40).map((a) => [a.nr, a.name, kindNames[a.kind], moved.has(a.nr) ? 'ja' : 'nein'])) + (found.length > 40 ? `\n… und ${found.length - 40} weitere` : '')
    },
  }),
  tool({
    name: 'salden', source: 'figures', permission: 'rewe:read', description: 'Eröffnung, Umsätze und Salden der Konten in einem Zeitraum innerhalb eines Wirtschaftsjahres. S = Soll, H = Haben. Erlöse stehen im Haben, Aufwand im Soll.',
    shape: { von: date, bis: date, konten: z.string().describe('Nummern oder Bereiche, zum Beispiel "4100-4199, 8400"; leer für alle Sachkonten') },
    step: (i) => `Liest Salden${i.konten ? ` ${i.konten}` : ''}`,
    run(c, i) {
      const from = day(i.von, 'von')
      const to = day(i.bis, 'bis')
      const fy = yearAt(c, to)
      const chart = getChart(c.db, c.client)
      const ranges = i.konten.split(/[,;]/).map((r) => r.trim().split(/\s*-\s*/)).filter((r) => r[0])
      const inside = (nr: string) => (ranges.length === 0 ? nr.length === chart.length : ranges.some(([a, b = a]) => nr.length === a!.length && nr >= a! && nr <= b!))
      const rows = [...balances(c.db, c.clientId, fy, { from: from < fy.start ? fy.start : from, to }).values()].filter((b) => inside(b.account)).sort((a, b) => a.account.localeCompare(b.account))
      if (rows.length === 0) return 'Keine Umsätze auf diesen Konten.'
      return `${from < fy.start ? `Das Wirtschaftsjahr beginnt am ${formatDate(fy.start)}, ab da gerechnet.\n` : ''}${table(['Konto', 'Name', 'Stand vorher', 'Soll', 'Haben', 'Saldo'], rows.slice(0, 250).map((b) => [b.account, chart.get(b.account)?.name ?? '', saldo(b.opening + b.before), formatCents(b.debit), formatCents(b.credit), saldo(b.balance)]))}`
    },
  }),
  tool({
    name: 'kontoblatt', source: 'figures', permission: 'rewe:read', description: 'Alle Buchungen eines Kontos in einem Zeitraum, mit Gegenkonto, Beleg und Text.',
    shape: { konto: z.string(), von: date, bis: date },
    step: (i) => `Liest Konto ${i.konto}`,
    run(c, i) {
      const account = getChart(c.db, c.client).get(i.konto)
      if (!account) throw new AppError(`Konto ${i.konto} gibt es nicht.`)
      const params = { clientId: c.clientId, nr: account.nr, from: day(i.von, 'von'), to: day(i.bis, 'bis') }
      const where = "p.clientId = $clientId AND p.account = $nr AND p.date BETWEEN $from AND $to AND p.phase <> 'open' AND p.book IN ('all','hgb')"
      const total = c.db.one<{ n: number; debit: number; credit: number }>(`SELECT COUNT(*) AS n, COALESCE(SUM(debit),0) AS debit, COALESCE(SUM(credit),0) AS credit FROM postings p WHERE ${where}`, params)!
      if (total.n === 0) return `Keine Buchungen auf ${account.nr} ${account.name} in diesem Zeitraum.`
      const rows = c.db.all<{ entryId: number; date: string; debit: number; credit: number; contra: string; doc1: string | null; text: string | null }>(
        `SELECT p.entryId, p.date, p.debit, p.credit, CASE e.account WHEN $nr THEN e.contra ELSE e.account END AS contra, e.doc1, e.text FROM postings p JOIN entries e ON e.id = p.entryId WHERE ${where} ORDER BY p.date, p.id LIMIT ${most}`,
        params,
      )
      return `${account.nr} ${account.name}: ${total.n} Buchungen, Soll ${formatCents(total.debit)}, Haben ${formatCents(total.credit)}\n${table(['Buchung', 'Datum', 'Soll', 'Haben', 'Gegenkonto', 'Beleg', 'Text'], rows.map((r) => [`${r.entryId}`, r.date, r.debit ? formatCents(r.debit) : '', r.credit ? formatCents(r.credit) : '', r.contra, r.doc1 ?? '', r.text ?? '']))}${total.n > most ? `\n… nur die ersten ${most}; für den Rest den Zeitraum enger wählen.` : ''}`
    },
  }),
  tool({
    name: 'buchungen_suchen', source: 'figures', permission: 'rewe:read', description: 'Findet Buchungen nach Text, Belegnummer oder Betrag.',
    shape: { suche: z.string().describe('Text, Belegnummer oder Betrag wie 1234,56'), von: date, bis: date },
    step: (i) => `Sucht Buchungen „${i.suche}“`,
    run(c, i) {
      const cents = Number(i.suche.replace(/\./g, '').replace(',', '.'))
      const rows = c.db.all<EntryRow>(
        `SELECT * FROM entries WHERE clientId = $clientId AND date BETWEEN $from AND $to AND (text LIKE $text OR doc1 LIKE $text OR amount = $cents) ORDER BY date DESC, id DESC LIMIT ${most}`,
        { clientId: c.clientId, from: day(i.von, 'von'), to: day(i.bis, 'bis'), text: `%${i.suche.trim()}%`, cents: i.suche.trim() && Number.isFinite(cents) ? Math.round(cents * 100) : null },
      )
      return rows.length === 0 ? 'Keine Buchung gefunden.' : entryRows(rows)
    },
  }),
  tool({
    name: 'offene_posten', source: 'figures', permission: 'rewe:read', description: 'Offene Rechnungen von Kunden oder an Lieferanten an einem Stichtag, mit Fälligkeit.',
    shape: { art: z.enum(['kunden', 'lieferanten']), stichtag: date },
    step: (i) => `Liest offene Posten der ${i.art === 'kunden' ? 'Kunden' : 'Lieferanten'}`,
    run(c, i) {
      const asOf = day(i.stichtag, 'stichtag')
      const rows = openItems(c.db, c.clientId, { kind: i.art === 'kunden' ? 'customer' : 'supplier', asOf }).sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      if (rows.length === 0) return 'Nichts offen.'
      const late = rows.filter((r) => r.dueDate < asOf)
      const total = (list: typeof rows) => formatCents(list.reduce((n, r) => n + r.open, 0))
      return `${rows.length} Posten, offen ${total(rows)}, davon überfällig ${late.length} mit ${total(late)}\n${table(['Buchung', 'Konto', 'Name', 'Rechnung', 'Datum', 'fällig', 'Betrag', 'offen', 'Mahnstufe'], rows.slice(0, most).map((r) => [`${r.entryId}`, r.account, r.name, r.doc1 ?? '', r.date, r.dueDate, formatCents(r.amount), formatCents(r.open), `${r.dunningLevel}`]))}`
    },
  }),
  tool({
    name: 'bwa', source: 'figures', permission: 'rewe:read', description: 'Betriebswirtschaftliche Auswertung eines Monats mit Vorjahr: Umsatz, Kostenarten, Ergebnis. Mit den größten Konten je Zeile.',
    shape: { monat: z.string().describe('JJJJ-MM'), kumuliert: z.boolean().describe('true: seit Jahresbeginn, false: nur der Monat') },
    step: (i) => `Liest die BWA ${/^\d{4}-\d\d$/.test(i.monat) ? formatMonth(i.monat) : i.monat}`,
    run(c, i) {
      const last = endOfMonth(day(`${i.monat}-01`, 'monat'))
      const b = bwa(c.db, c.clientId, yearAt(c, last), { month: i.monat, cumulative: i.kumuliert })
      const pick = <T extends { month: number; cumulated: number; previousMonth: number; previousCumulated: number }>(r: T) => (i.kumuliert ? [r.cumulated, r.previousCumulated] : [r.month, r.previousMonth]) as [number, number]
      const rows = b.rows.filter((r) => r.amount !== 0 || r.previous !== 0).flatMap((r) => {
        const main = r.sum ? [] : [...r.accounts].sort((x, y) => Math.abs(pick(y)[0]) - Math.abs(pick(x)[0])).slice(0, 6).filter((a) => pick(a).some(Boolean))
        return [[r.sum ? r.label.toUpperCase() : r.label, formatCents(r.amount), formatCents(r.previous)], ...main.map((a) => [`  ${a.nr} ${a.name}`, formatCents(pick(a)[0]), formatCents(pick(a)[1])])]
      })
      return rows.length === 0 ? 'Für diesen Monat ist nichts gebucht.' : `BWA ${i.monat}${i.kumuliert ? ', seit Jahresbeginn' : ''}, in Euro\n${table(['Zeile', 'Betrag', 'Vorjahr'], rows)}`
    },
  }),
  tool({
    name: 'belege_suchen', source: 'documents', permission: 'belege:read', description: 'Durchsucht Belege und Dokumente im Volltext: Rechnungen, Verträge, Bescheide, Schreiben.',
    shape: { suche: z.string().describe('Wörter aus Namen, Nummer oder Text; leer für die neuesten'), art: z.enum(['', ...(Object.keys(documentKinds) as [DocumentKind, ...DocumentKind[]])]).describe(`leer oder eine Art: ${Object.entries(documentKinds).map(([k, v]) => `${k} = ${v}`).join(', ')}`) },
    step: (i) => (i.suche ? `Sucht Belege „${i.suche}“` : 'Liest die neuesten Belege'),
    run(c, i) {
      const rows = searchDocuments(c, { search: i.suche, kinds: i.art ? [i.art] : undefined, limit: 40 }).rows
      return rows.length === 0 ? 'Kein Dokument gefunden.' : table(['Dokument', 'Art', 'Datum', 'Name', 'Nummer', 'Betrag', 'Status'], rows.map((d) => [`${d.id}`, documentKinds[d.kind], d.date ?? '', d.partnerName ?? d.title ?? d.name, d.number ?? '', d.amount === null ? '' : formatCents(d.amount), statusNames[d.status]]))
    },
  }),
  tool({
    name: 'dokument_lesen', source: 'documents', permission: 'belege:read', description: 'Der erkannte Text eines Dokuments.',
    shape: { dokument: z.number().int().describe('Nummer aus belege_suchen') },
    step: () => 'Liest ein Dokument',
    run: (c, i) => documentText(c, i.dokument),
  }),
  tool({
    name: 'handbuch_suchen', source: 'handbook', permission: 'stammdaten:read', description: 'Handbuch dieses Programms: wie etwas geht, welche Seite dafür da ist, was dabei gebucht wird, was bei Fehlern zu tun ist.',
    shape: { suche: z.string().describe('Stichwörter oder die Frage') },
    step: (i) => `Schlägt „${i.suche}“ im Handbuch nach`,
    run: (c, i) => passages(searchHandbook(i.suche, audienceOf(c.user), 5), 10_000) || 'Dazu steht nichts im Handbuch.',
  }),
  tool({
    name: 'gesetz_lesen', source: 'law', permission: 'stammdaten:read', description: 'Der Wortlaut einer Vorschrift, eines Abschnitts aus einem Anwendungserlass oder eines BMF-Schreibens, soweit die Kanzlei es geladen hat, mit Stand und Link. Immer benutzen, bevor eine Stelle genannt wird.',
    shape: { vorschrift: z.string().describe('zum Beispiel "§ 17 Abs. 2 UStG", "Abschn. 15.2a UStAE", "AEAO zu § 122 Nr. 1.7" oder "BMF v. 15.10.2024, Rz. 12"'), stichtag },
    step: (i) => `Liest ${i.vorschrift}${i.stichtag ? `, Fassung ${i.stichtag.length === 10 ? formatDate(i.stichtag) : i.stichtag}` : ''}`,
    run: (c, i) => readNorm(c, i.vorschrift, i.stichtag),
  }),
  tool({
    name: 'recht_suchen', source: 'law', permission: 'stammdaten:read', description: 'Volltextsuche in den geladenen Gesetzen, Erlassen, Schreiben und Entscheidungen, im Kanzleikommentar und in freigegebenen Verlagswerken, wenn der Paragraf nicht bekannt ist. Findet nur Stellen, in denen alle Wörter stehen.',
    shape: { suche: z.string().describe('ein bis drei Stichwörter, wie sie im Gesetz stehen'), nur: z.enum(['', 'gesetze', 'erlasse', 'entscheidungen', 'kommentar', 'werke']).describe('erlasse: Anwendungserlasse, BMF-Schreiben, Verfügungen, Landesrecht; kommentar: eigene Anmerkungen der Kanzlei; werke: Bücher und Zeitschriften mit Lizenz'), stichtag },
    step: (i) => `Sucht „${i.suche}“ in Gesetzen und Urteilen`,
    run: (c, i) => findLaw(c, i.suche, i.nur ? ({ gesetze: 'laws', erlasse: 'papers', entscheidungen: 'rulings', kommentar: 'comments', werke: 'books' } as const)[i.nur] : undefined, i.stichtag),
  }),
  tool({
    name: 'urteil_lesen', source: 'law', permission: 'stammdaten:read', description: 'Eine Entscheidung, die die Kanzlei geladen hat, mit Leitsatz und Gründen.',
    shape: { aktenzeichen: z.string().describe('zum Beispiel "V R 7/24"') },
    step: (i) => `Liest ${i.aktenzeichen}`,
    run: (c, i) => readRulingText(c.db, i.aktenzeichen),
  }),
  tool({
    name: 'kommentar_lesen', source: 'law', permission: 'stammdaten:read', description: 'Eine Anmerkung aus dem Kanzleikommentar: die eigene Meinung der Kanzlei zu einer Stelle, mit Verfasser und Datum. Die Nummern stehen in den Ergebnissen von recht_suchen und gesetz_lesen.',
    shape: { nummer: z.number().int() },
    step: () => 'Liest im Kanzleikommentar',
    run: (c, i) => readComment(c, i.nummer),
  }),
  tool({
    name: 'werk_lesen', source: 'law', permission: 'stammdaten:read', description: 'Eine einzelne Stelle aus einem Verlagswerk, das die Kanzlei für den Assistenten freigegeben hat. Die Nummer der Stelle steht in den Ergebnissen von recht_suchen.',
    shape: { stelle: z.number().int() },
    step: () => 'Liest in einem Verlagswerk nach',
    run: (c, i) => readBookPiece(c, i.stelle),
  }),
]

const kindNames: Record<Account['kind'], string> = { asset: 'Aktiva', liability: 'Passiva', equity: 'Eigenkapital', revenue: 'Ertrag', expense: 'Aufwand', stat: 'Statistik' } as Record<Account['kind'], string>
const statusNames: Record<Doc['status'], string> = { new: 'neu', checked: 'geprüft', approval: 'in Freigabe', approved: 'freigegeben', rejected: 'abgelehnt', booked: 'gebucht', filed: 'abgelegt' }

export function documentText(c: ClientCtx, id: number): string {
  const doc = c.db.one<Doc>('SELECT * FROM documents WHERE id = ? AND clientId = ? AND deletedAt IS NULL', [id, c.clientId])
  if (!doc) throw new AppError('Dieses Dokument gibt es nicht.')
  requireReadable(c, c.clientId, doc)
  const { reading } = dataOf(doc)
  const facts = [documentKinds[doc.kind], doc.date && `vom ${formatDate(doc.date)}`, doc.partnerName, doc.number && `Nummer ${doc.number}`, doc.amount !== null && `${formatCents(doc.amount)} EUR`, doc.fxAmount !== null && `gedruckt ${formatCents(doc.fxAmount)} ${doc.currency}`, reading?.profile].filter(Boolean).join(', ')
  return `Dokument ${doc.id}: ${facts}\n<dokument>\n${doc.text?.trim().slice(0, 30_000) || 'Kein Text erkannt.'}\n</dokument>`
}

/** The pages the links lead to are for the firm. */
export const mayReadLaw = (c: ClientCtx): boolean => c.user.kind === 'staff' && hasLibrary(c.db)
/** Only the tools this person has the right for, and only from the sources an assistant was given. */
export const toolsFor = (c: ClientCtx, from: readonly Source[] = Object.keys(sources) as Source[]) => tools.filter((t) => from.includes(t.source) && c.can(t.permission) && (t.permission !== 'belege:read' || readableKinds(c, c.clientId).length > 0) && (t.source !== 'law' || mayReadLaw(c)))

export const toolSpecs = (list: typeof tools): ToolSpec[] => list.map((t) => {
  const { $schema: _, ...schema } = z.toJSONSchema(z.object(t.shape), { io: 'output' }) as Record<string, unknown>
  return { name: t.name, description: t.description, schema: withoutBounds(schema) as Record<string, unknown> }
})
/** Providers refuse limits they cannot enforce; the tools check their input themselves. */
const withoutBounds = (node: unknown): unknown =>
  Array.isArray(node) ? node.map(withoutBounds) : node && typeof node === 'object' ? Object.fromEntries(Object.entries(node).filter(([k]) => !['minimum', 'maximum', 'pattern', 'format'].includes(k)).map(([k, v]) => [k, withoutBounds(v)])) : node

/** Runs one call with the rights of the person who asked. */
export function runTool(c: ClientCtx, list: typeof tools, name: string, input: unknown): { text: string; step: string; error: boolean } {
  const found = list.find((t) => t.name === name)
  if (!found) return { text: 'Dieses Werkzeug gibt es nicht.', step: '', error: true }
  const parsed = z.object(found.shape).safeParse(input)
  if (!parsed.success) return { text: `Eingabe prüfen: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`, step: '', error: true }
  const step = found.step(parsed.data)
  try {
    if (!c.can(found.permission)) throw new AppError('Dafür fehlt das Recht.')
    return { text: found.run(c, parsed.data).slice(0, 40_000), step, error: false }
  } catch (error) {
    if (!(error instanceof AppError)) console.error('assistant.tool', name, error)
    return { text: error instanceof AppError ? error.message : 'Das Werkzeug ist fehlgeschlagen.', step, error: true }
  }
}
