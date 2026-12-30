import { z } from 'zod'
import { AppError, defineModule, type RouteCtx } from '../../module.ts'
import type { CsvMapping } from '../../../core/bank/csv.ts'
import { readStatements } from '../documents/read/extract.ts'
import { archiveRoutes } from './archive.ts'
import { ebicsApi, ebicsRoutes, fetchAll } from './ebics/index.ts'
import { type ImportResult, storeFile, tablesFor } from './importer.ts'
import { paymentRoutes, paymentsApi } from './payments.api.ts'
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

async function upload(c: RouteCtx): Promise<Response> {
  const client = c.requireClient(Number(c.params.clientId), 'bank:write')
  const form = await c.req.formData()
  const files = form.getAll('file').filter((f): f is File => f instanceof File)
  if (files.length === 0) throw new AppError('Es ist keine Datei angekommen.')
  const accountId = Number(form.get('accountId')) || null
  const text = form.get('mapping')
  const mapping = typeof text === 'string' && text ? readMapping(text) : null
  const loaded = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })))
  const results: ImportResult[] = []
  for await (const f of readStatements({ files: loaded, tables: tablesFor(c.db, client, { accountId, mapping }) })) {
    const r = storeFile(c.db, client, f, { accountId, userId: c.user.id })
    if (r.state === 'done') c.audit('import', 'bankStatement', r.statements[0]?.id ?? null, { file: r.file, statements: r.statements.length })
    results.push(r)
  }
  return Response.json(results)
}

export default defineModule({
  migrations: bankSchema,
  api: { ...statementsApi, ...paymentsApi, ...returnsApi, ...ebicsApi },
  routes: { 'POST /bank/:clientId/import': upload, ...archiveRoutes, ...paymentRoutes, ...ebicsRoutes },
  jobs: [{ name: 'ebics', every: 24 * 60, run: fetchAll }, { name: 'rates', every: 12 * 60, run: dailyRates }],
  demo,
})
