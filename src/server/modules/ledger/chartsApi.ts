import { z } from 'zod'
import { chartColumns, type LedgerKind } from '../../../core/ledger/chartTable.ts'
import { fromBytes, guessSeparator, readCsv } from '../../../core/exchange/text.ts'
import { readXlsx } from '../../../core/xlsxRead.ts'
import type { VatCode } from '../../../core/vat/codes.ts'
import { getClient } from '../../access.ts'
import { AppError, client, type Ctx, fileResponse, firm, type RouteCtx, zId } from '../../module.ts'
import { xlsx } from '../../xlsx.ts'
import { getChart, standardChart } from './chart.ts'
import { acceptGuesses, assignChart, chartAccounts, chartGaps, copyChart, exportRows, importChart, ownChart, ownCharts, removeChart, removeChartAccount, saveChartAccount } from './ownCharts.ts'
import { placeLists } from './places.ts'

const name = z.string().trim().min(2, 'Bitte einen Namen eingeben.').max(60)
const base = z.enum(['skr03', 'skr04'])
const nr = z.string().regex(/^\d{4,8}$/, 'Kontonummer')
const place = z.string().max(40).optional()
const zProps = z.object({ kind: place, auto: z.string().max(12).nullable().optional(), hgb: place, hgbAlt: place, bwa: place, eur: place, bank: z.boolean().optional(), cash: z.boolean().optional(), openItem: z.boolean().optional(), asset: z.boolean().optional() })

/** Every client of the firm may use a chart, so only staff with the right for all of them works on it. */
const read = 'rewe:read' as const
const write = 'rewe:write' as const

function requireFirm(c: Ctx): void {
  if (c.user.kind !== 'staff' || !c.can(write)) throw new AppError('Den Kontenrahmen kann nur Ihre Kanzlei ändern.', undefined, 403)
}

export const chartsApi = {
  charts: firm(read, {}, (c) => ownCharts(c.db)),
  chart: firm(read, { id: zId }, (c, i) => ({ ...ownChart(c.db, i.id), accounts: chartAccounts(c.db, i.id), gaps: chartGaps(c.db, i.id) })),
  chartPlaces: firm(read, { base }, (_, i) => ({ ...placeLists, like: standardChart(i.base).map((a) => ({ value: a.nr, label: a.name })) })),
  copyChart: firm(write, { name, source: z.discriminatedUnion('from', [z.object({ from: z.literal('standard'), base }), z.object({ from: z.literal('chart'), id: zId }), z.object({ from: z.literal('client'), clientId: zId, onlyUsed: z.boolean() })]) }, (c, i) => {
    const s = i.source
    if (s.from === 'client' && !c.can(read, s.clientId)) throw new AppError('Diesen Mandanten gibt es nicht.', undefined, 404)
    const id = copyChart(c.db, i.name, s.from === 'client' ? { from: 'client', client: getClient(c.db, s.clientId), onlyUsed: s.onlyUsed } : s, c.user.id)
    c.audit('create', 'ownChart', id, i)
    return { id }
  }),
  renameChart: firm(write, { id: zId, name }, (c, i) => {
    ownChart(c.db, i.id)
    if (c.db.value('SELECT 1 FROM ownCharts WHERE name = ? AND id <> ?', [i.name, i.id])) throw new AppError(`Einen Kontenrahmen „${i.name}“ gibt es schon.`, 'name')
    c.db.update('ownCharts', i.id, { name: i.name, updatedAt: new Date().toISOString() })
    c.audit('update', 'ownChart', i.id, { name: i.name })
    return true
  }),
  removeChart: firm(write, { id: zId }, (c, i) => {
    removeChart(c.db, i.id)
    c.audit('delete', 'ownChart', i.id)
    return true
  }),
  saveChartAccount: firm(write, { chartId: zId, nr, name: z.string().trim().min(2, 'Bitte eine Bezeichnung eingeben.').max(200), like: z.string().regex(/^\d{4}$/).nullable(), main: z.boolean().default(false), props: zProps }, (c, { chartId, props, ...i }) => {
    saveChartAccount(c.db, chartId, { ...i, props: { ...props, kind: props.kind as LedgerKind | undefined, auto: props.auto as VatCode | null | undefined } })
    c.audit('save', 'ownChart', chartId, { ...i, props })
    return true
  }),
  removeChartAccount: firm(write, { chartId: zId, nr }, (c, i) => {
    removeChartAccount(c.db, i.chartId, i.nr)
    c.audit('delete', 'ownChart', i.chartId, { nr: i.nr })
    return true
  }),
  acceptGuesses: firm(write, { chartId: zId, nrs: z.array(nr).min(1).max(5000) }, (c, i) => {
    const count = acceptGuesses(c.db, i.chartId, i.nrs)
    c.audit('accept', 'ownChart', i.chartId, { nrs: i.nrs })
    return { count }
  }),
  clientChart: client(read, {}, (c) => ({ base: c.client.chart, own: getChart(c.db, c.client).own, booked: c.db.value('SELECT 1 FROM entries WHERE clientId = ? LIMIT 1', [c.clientId]) !== null })),
  assignChart: client(write, { chartId: zId.nullable() }, (c, i) => {
    if (c.user.kind !== 'staff') throw new AppError('Den Kontenrahmen wählt Ihre Kanzlei.', undefined, 403)
    const before = getChart(c.db, c.client).own
    assignChart(c.db, c.client, i.chartId)
    c.audit('update', 'client', c.clientId, { chart: { before: before?.name ?? null, after: i.chartId } })
    return true
  }),
}

const largest = 10_000_000

export const chartRoutes = {
  'POST /ledger/charts/import': async (c: RouteCtx) => {
    requireFirm(c)
    const form = await c.req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) throw new AppError('Es ist keine Datei angekommen.')
    if (file.size > largest) throw new AppError('Die Datei ist größer als 10 MB. Das kann kein Kontenrahmen sein.')
    const input = z.object({ name, base }).safeParse({ name: form.get('name'), base: form.get('base') })
    if (!input.success) throw new AppError(input.error.issues[0]!.message, 'name')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const text = () => fromBytes(bytes)
    const rows = readXlsx(bytes) ?? readCsv(text(), guessSeparator(text()))
    const result = importChart(c.db, input.data.name, input.data.base, rows, c.user.id)
    c.audit('import', 'ownChart', result.id, { file: file.name, ...input.data })
    return Response.json(result)
  },
  'GET /ledger/charts/:id/accounts.xlsx': (c: RouteCtx) => {
    requireFirm(c)
    const chart = ownChart(c.db, Number(c.params.id))
    const list = (title: string, items: { value: string; label: string }[]) => ({ name: title, columns: [{ label: title, width: 24 }, { label: 'Bedeutung', width: 90 }], rows: items.map((p) => [p.value, p.label]) })
    const widths = [12, 50, 12, 32, 18, 20, 18, 14, 8, 8, 12]
    const bytes = xlsx([
      { name: 'Konten', columns: chartColumns.map((label, i) => ({ label, width: widths[i] })), rows: exportRows(c.db, chart.id) },
      { name: 'Steuer und Art', columns: [{ label: 'Steuer', width: 60 }, { label: 'Art', width: 24 }], rows: placeLists.auto.map((t, i) => [t.label, placeLists.kind[i]?.label ?? '']) },
      list('Bilanz und GuV', placeLists.hgb), list('BWA', placeLists.bwa), list('EÜR', placeLists.eur),
    ])
    return fileResponse(bytes, `Kontenrahmen ${chart.name}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  },
}
