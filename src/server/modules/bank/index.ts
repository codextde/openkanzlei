import { z } from 'zod'
import { AppError, defineModule, type RouteCtx, zDate } from '../../module.ts'
import type { CsvMapping } from '../../../core/bank/csv.ts'
import { changesOf } from '../../../core/bank/paper/changes.ts'
import { lineSum, type Statement } from '../../../core/bank/statement.ts'
import { formatCents } from '../../../core/money.ts'
import { readStatements } from '../documents/read/extract.ts'
import { archiveRoutes } from './archive.ts'
import { ebicsApi, ebicsRoutes, fetchAll } from './ebics/index.ts'
import { firmRulesApi } from './firmRules.ts'
import { type ImportResult, storeFile, tablesFor } from './importer.ts'
import type { Tables } from './look.ts'
import { paymentRoutes, paymentsApi } from './payments.api.ts'
import { recallRoutes, recallsApi } from './recalls.ts'
import { dailyRates } from './rates.ts'
import { followReleases } from './releases.ts'
import { returnsApi } from './returns.ts'
import { bankSchema } from './schema.ts'
import { statementsApi } from './statements.api.ts'
import { demo } from './demo.ts'

followReleases()

const column = z.string().trim().max(200).optional()
const zMapping = z
  .object({
    date: z.string().min(1), valueDate: column, amount: column, debit: column, credit: column, fee: column, name: column, nameOut: column, iban: column, bic: column, text: z.array(z.string().max(200)).max(6), type: column,
    endToEndId: column, mandateRef: column, creditorId: column, reference: column, balance: column, currency: column, dateFormat: z.enum(['dmy', 'ymd', 'mdy']).default('dmy'), decimal: z.enum([',', '.']).default(','),
    invert: z.boolean().optional(), skip: z.object({ column: z.string(), values: z.array(z.string()).max(10) }).optional(),
  })
  .refine((m) => m.amount || (m.debit && m.credit))

function readMapping(text: string): CsvMapping {
  try {
    return zMapping.parse(JSON.parse(text)) as CsvMapping
  } catch {
    throw new AppError('Bitte mindestens die Spalten für Datum und Betrag angeben.')
  }
}

const cents = z.number().int().min(-1e13).max(1e13)
const word = z.string().max(500).nullable()
const zPaper = z.object({
  sha: z.string().regex(/^[0-9a-f]{64}$/),
  statements: z.array(z.object({
    format: z.literal('pdf'), iban: word, bic: word, account: word, currency: z.string().regex(/^[A-Z]{3}$/), number: word, from: zDate.nullable(), to: zDate.nullable(), opening: cents.nullable(), closing: cents.nullable(), pending: z.literal(0),
    lines: z.array(z.object({
      date: zDate, valueDate: zDate, amount: cents.refine((n) => n !== 0), name: word, iban: word, bic: word, text: z.string().max(2000), type: word, code: word, endToEndId: word, mandateRef: word, creditorId: word, bankRef: word, batchId: word,
      fee: cents, returned: z.boolean(), reason: word, fxCurrency: word, fxAmount: cents.nullable(), parts: z.array(z.never()),
    })).max(20_000),
  })).min(1).max(400),
  /** For the statements that do not say it themselves. */
  accountIds: z.array(z.number().int().positive().nullable()).max(400).default([]),
})
/** What was shown to be checked, to log what a person changed. The last ones only; after a restart the log says that it is gone. */
const shown = new Map<string, Statement[]>()
function remember(key: string, statements: Statement[]): void {
  shown.delete(key)
  shown.set(key, statements)
  if (shown.size > 20) shown.delete(shown.keys().next().value!)
}
/** The statements of a paper as a person left them. They have to add up, or name no balances. */
function readPaperAnswer(text: string): Tables['paper'] {
  let given: unknown
  try {
    given = JSON.parse(text)
  } catch {
    given = null
  }
  const paper = zPaper.safeParse(given)
  if (!paper.success) throw new AppError('Bitte bei jedem Umsatz Tag und Betrag prüfen.')
  for (const s of paper.data.statements) if (s.opening !== null && s.closing !== null && s.opening + lineSum(s.lines) !== s.closing) throw new AppError(`Anfangsbestand und Umsätze ergeben ${formatCents(s.opening + lineSum(s.lines))}, der Auszug nennt ${formatCents(s.closing)}.`)
  return paper.data
}

const zTwins = z.object({ sha: z.string().regex(/^[0-9a-f]{64}$/), same: z.record(z.string().regex(/^\d+:\d+$/), z.boolean()) })
/** Which lines a person took for the same as one that is here. */
function readTwins(text: string): z.infer<typeof zTwins> {
  try {
    return zTwins.parse(JSON.parse(text))
  } catch {
    throw new AppError('Bitte bei jedem Umsatz sagen, ob er schon da ist.')
  }
}

async function upload(c: RouteCtx): Promise<Response> {
  const client = c.requireClient(Number(c.params.clientId), 'bank:write')
  const form = await c.req.formData()
  const files = form.getAll('file').filter((f): f is File => f instanceof File)
  if (files.length === 0) throw new AppError('Es ist keine Datei angekommen.')
  const accountId = Number(form.get('accountId')) || null
  const text = form.get('mapping')
  const mapping = typeof text === 'string' && text ? readMapping(text) : null
  const [sheet, seen, said] = [form.get('sheet'), form.get('paper'), form.get('twins')]
  const twins = typeof said === 'string' && said ? readTwins(said) : null
  const paper = typeof seen === 'string' && seen ? readPaperAnswer(seen) : null
  const loaded = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
  const results: ImportResult[] = []
  for await (const f of readStatements({ files: loaded, tables: tablesFor(c.db, client, { accountId, mapping, paper, sheet: typeof sheet === 'string' && sheet ? sheet : null }) })) {
    const r = storeFile(c.db, client, f, { accountId, userId: c.user.id, twins })
    const key = `${client.id} ${f.sha}`
    if (r.state === 'paper') remember(key, r.papers.map((p) => p.statement))
    const read = shown.get(key)
    const changes = paper?.sha === f.sha && (read ? changesOf(read, paper.statements).join(' | ').slice(0, 20_000) || 'geprüft und nichts geändert' : 'geprüft, der gelesene Stand ist nicht mehr da')
    if (r.state === 'done') c.audit('import', 'bankStatement', r.statements[0]?.id ?? null, { file: r.file, statements: r.statements.length, ...(changes ? { changes } : {}) })
    results.push(r)
  }
  return Response.json(results)
}

export default defineModule({
  migrations: bankSchema,
  api: { ...statementsApi, ...paymentsApi, ...returnsApi, ...recallsApi, ...firmRulesApi, ...ebicsApi },
  routes: { 'POST /bank/:clientId/import': upload, ...archiveRoutes, ...paymentRoutes, ...recallRoutes, ...ebicsRoutes },
  jobs: [{ name: 'ebics', every: 24 * 60, run: fetchAll }, { name: 'rates', every: 12 * 60, run: dailyRates }],
  demo,
})
