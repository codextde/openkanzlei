import { z } from 'zod'
import { buildTemplateSheet, columnFinder, rateBases, rest, type TemplateData, templateProblem } from '../../../core/costing/babTemplate.ts'
import { bwaRow, costRows } from '../../../core/costing/bwa.ts'
import { addMonths, formatDate, formatMonth, monthsBetween } from '../../../core/dates.ts'
import { formatCents } from '../../../core/money.ts'
import { getClient, writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import type { Sheet } from '../../xlsx.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { type CostKey, costKeyList, getKey, keyWeights, runLines, runsBetween } from './allocation.ts'
import { type CenterEntry, classifiedCosts } from './bab.ts'
import { type CostArea, centerList, pathOf, zPeriod } from './centers.ts'
import { type CostLine, costSettings, directKind, entryParts } from './lines.ts'
import type { Report } from './output.ts'

interface TemplateRow {
  id: number
  name: string
  data: string
  active: number
  updatedAt: string
}
const columns = 'id, name, data, active, updatedAt'
const parse = (row: TemplateRow) => ({ ...row, active: Boolean(row.active), data: readRow('BAB-Vorlage', row, (r) => JSON.parse(r.data) as TemplateData) })
export type BabTemplate = ReturnType<typeof parse>
export function getTemplate(db: Db, clientId: number, id: number): BabTemplate {
  const row = db.one<TemplateRow>(`SELECT ${columns} FROM babTemplates WHERE id = ? AND clientId = ?`, [id, clientId])
  if (!row) throw new AppError('Diese Vorlage gibt es nicht.')
  return parse(row)
}
const templateList = (db: Db, clientId: number) => readRows('BAB-Vorlage', db.all<TemplateRow>(`SELECT ${columns} FROM babTemplates WHERE clientId = ? ORDER BY name`, [clientId]), parse)
const sameName = (a: string) => (x: { name: string }) => x.name.trim().toLowerCase() === a.trim().toLowerCase()

/** The usual form of the client as a template: a row per cost type, a column per centre, rates by area. */
export function standardTemplate(db: Db, c: Client): TemplateData {
  const centers = centerList(db, c.id, 1).filter((x) => x.active)
  const order: CostArea[] = ['general', 'material', 'production', 'admin', 'sales', 'none']
  centers.sort((a, b) => order.indexOf(a.area) - order.indexOf(b.area) || a.nr.localeCompare(b.nr, 'de', { numeric: true }))
  const columnsOf = (area: CostArea) => centers.flatMap((x, i) => (x.area === area ? [`c${i + 1}`] : []))
  const rates = [['material', 'Material', 'material'], ['production', 'Fertigung', 'wages'], ['admin', 'Verwaltung', 'productionCost'], ['sales', 'Vertrieb', 'productionCost']] as const
  return {
    rows: costRows.filter((id) => id !== 'material').concat(costSettings(c).interest ? 'zinsaufwand' : []).map((id, i) => ({ id: `r${i + 1}`, label: bwaRow(id)!.label, kind: 'cost', bwa: [id], accounts: [] })),
    columns: centers.map((x, i) => ({ id: `c${i + 1}`, label: x.name.slice(0, 60), centers: [x.nr] })),
    allocation: { source: 'runs' },
    rates: rates.flatMap(([use, label, base], i) => (columnsOf(use).length ? [{ id: `s${i + 1}`, label, columns: columnsOf(use), base, keyId: null, perMonth: false, use }] : [])),
  }
}

const usedKeys = (t: TemplateData) => new Set([...(t.allocation.source === 'own' ? t.allocation.steps.map((s) => s.keyId) : []), ...t.rates.flatMap((r) => (r.base === 'key' && r.keyId ? [r.keyId] : []))])

function checkTemplate(db: Db, clientId: number, t: TemplateData): void {
  const problem = templateProblem(t)
  if (problem) throw new AppError(problem, 'data')
  for (const id of usedKeys(t)) getKey(db, clientId, id)
  for (const rate of t.rates) {
    if (rate.base !== 'key') continue
    const key = getKey(db, clientId, rate.keyId!)
    if (key.kind === 'fixed' || key.kind === 'costs') throw new AppError(`Der Satz „${rate.label}“ rechnet je Einheit. Dafür braucht der Schlüssel „${key.name}“ Mengen.`, 'data')
  }
}

function periodWeights(db: Db, clientId: number, key: CostKey, fy: FiscalYear, from: string, to: string): Record<string, number> | 'costs' {
  if (key.kind !== 'posted') return keyWeights(db, clientId, key, fy, from.slice(0, 7))
  const weights: Record<string, number> = {}
  for (let day = `${from.slice(0, 7)}-01`; day <= to; day = addMonths(day, 1)) {
    for (const [nr, n] of Object.entries(keyWeights(db, clientId, key, fy, day.slice(0, 7)))) weights[nr] = (weights[nr] ?? 0) + (n as number)
  }
  return weights
}

/** The BAB of a period in the form of a template. Own steps are worked out here, nothing is booked. */
export function templateBab(db: Db, c: Client, fy: FiscalYear, from: string, to: string, template: BabTemplate) {
  const { lines, bridge } = classifiedCosts(db, c, fy, from, to)
  const centers = new Map(centerList(db, c.id, 1).map((x) => [x.nr, x]))
  const keys = new Map(costKeyList(db, c.id).map((k) => [k.id, k]))
  const months = monthsBetween(from, to) + 1
  const path = (nr: string) => pathOf(centers, nr)
  const sheet = buildTemplateSheet(template.data, {
    costs: lines.map((l) => ({ account: l.account, name: l.name, bwa: l.row, center: l.cost1, kind: l.kind, amount: l.amount })),
    path, months, runs: runLines(db, c.id, from, to), weights: (id) => (keys.has(id) ? periodWeights(db, c.id, keys.get(id)!, fy, from, to) : null),
  })
  const columnOf = columnFinder(template.data.columns, path)
  const known = [...new Set([...centers.keys(), ...lines.flatMap((l) => l.cost1 ?? [])])].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }))
  return {
    ...sheet, id: template.id, name: template.name, months, monthsWithRun: runsBetween(db, c.id, from, to).length, own: template.data.allocation.source === 'own',
    columns: sheet.columns.map((x) => ({ ...x, members: known.filter((nr) => columnOf(nr) === x.id).map((nr) => ({ nr, name: centers.get(nr)?.name ?? 'Nicht angelegt' })) })),
    rates: sheet.rates.map((r) => ({ ...r, unit: r.keyId ? (keys.get(r.keyId)?.unit ?? null) : null, onLabel: r.keyId ? (keys.get(r.keyId)?.name ?? '') : rateBases[r.on] })),
    missing: template.data.columns.flatMap((x) => x.centers).filter((nr) => !centers.has(nr)),
    check: { ...bridge, total: sheet.primary.total + sheet.direct.material + sheet.direct.wages.total + sheet.direct.other.total },
  }
}
export type TemplateBab = ReturnType<typeof templateBab>

/** The overhead entries behind a column, or behind one account in it. `open` is cost without a centre. */
export function templateEntries(db: Db, c: Client, fy: FiscalYear, from: string, to: string, template: BabTemplate, column: string, account?: string): CenterEntry[] {
  const { view, production } = classifiedCosts(db, c, fy, from, to)
  const centers = new Map(centerList(db, c.id, 1).map((x) => [x.nr, x]))
  const columnOf = columnFinder(template.data.columns, (nr) => pathOf(centers, nr))
  const place = (l: CostLine) => (l.cost1 ? columnOf(l.cost1) : 'open')
  const overhead = (l: CostLine) => {
    const row = view.costRow(view.chart.get(l.account))
    return row !== null && directKind(view, production, row, l) === null
  }
  return entryParts(db, c.id, fy, from, to, (l) => `${l.cost1}:${overhead(l)}`).flatMap((l) =>
    place(l) !== column || (account && l.account !== account) || !overhead(l) ? [] : [{ id: l.id, date: l.date, account: l.account, accountName: view.chart.get(l.account)!.name, text: l.text, doc1: l.doc1, cost: l.cost1, amount: l.amount, share: l.share < 0.9999 ? Math.round(l.share * 1000) / 10 : null }],
  )
}

/** The template for another client: keys by name, accounts only within the same chart. */
function fitTemplate(db: Db, from: Client, to: Client, t: TemplateData): { data: TemplateData; keys: string[]; empty: string[]; centers: string[]; accounts: string[] } {
  const own = costKeyList(db, to.id)
  const centers = new Set(centerList(db, to.id, 1).map((x) => x.nr))
  const created: CostKey[] = []
  const keyIds = new Map<number, number>()
  for (const key of costKeyList(db, from.id).filter((k) => usedKeys(t).has(k.id))) {
    const same = own.find(sameName(key.name))
    if (!same) created.push(key)
    // The figures belong to the other client, so the new key starts without any.
    keyIds.set(key.id, same?.id ?? db.insert('costKeys', { clientId: to.id, name: key.name, kind: key.kind, unit: key.unit, shares: '{}' }))
  }
  const sameChart = from.chart === to.chart
  const rows = t.rows.map((r) => (sameChart ? r : { ...r, accounts: [] })).filter((r) => r.kind === 'sum' || r.bwa.length || r.accounts.length)
  return {
    data: {
      ...t, rows,
      allocation: t.allocation.source === 'own' ? { source: 'own', steps: t.allocation.steps.map((s) => ({ ...s, keyId: keyIds.get(s.keyId)! })) } : t.allocation,
      rates: t.rates.map((r) => ({ ...r, keyId: r.keyId === null ? null : (keyIds.get(r.keyId) ?? null) })),
    },
    keys: created.map((k) => k.name), empty: created.filter((k) => k.kind === 'fixed' || k.kind === 'quantity').map((k) => k.name),
    centers: t.columns.flatMap((x) => x.centers).filter((nr) => !centers.has(nr)), accounts: sameChart ? [] : t.rows.flatMap((r) => r.accounts),
  }
}

const label = z.string().trim().min(1, 'Bitte eine Bezeichnung eintragen').max(60)
const ident = z.string().regex(/^[\w-]{1,20}$/).refine((id) => id !== rest && id !== 'open')
const unique = <T extends { id: string }>(list: T[]) => new Set(list.map((x) => x.id)).size === list.length
const zTemplate = z.object({
  rows: z.array(z.object({ id: ident, label, kind: z.enum(['cost', 'sum']), bwa: z.array(z.string().refine((id) => id !== 'material' && [...costRows, 'zinsaufwand'].includes(id), 'Diese Kostenart gibt es nicht')).max(30), accounts: z.array(z.string().regex(/^\d{4,8}(-\d{4,8})?$/, 'Konten bitte als 4210 oder 4500-4599')).max(200) })).max(80).refine(unique),
  columns: z.array(z.object({ id: ident, label, centers: z.array(z.string().trim().min(1).max(36)).max(200) })).min(1, 'Die Vorlage braucht mindestens eine Spalte').max(40).refine(unique),
  allocation: z.union([z.object({ source: z.literal('runs') }), z.object({ source: z.literal('own'), steps: z.array(z.object({ name: label, column: z.string(), keyId: zId, percent: z.number().gt(0).max(100).nullable() })).max(40) })]),
  rates: z.array(z.object({ id: ident, label, columns: z.array(z.string()).max(40), base: z.enum(Object.keys(rateBases) as [keyof typeof rateBases]), keyId: zId.nullable(), perMonth: z.boolean(), use: z.enum(['material', 'production', 'admin', 'sales']).nullable() })).max(20).refine(unique),
}) satisfies z.ZodType<TemplateData>
const name = z.string().trim().min(1, 'Der Name fehlt').max(60)

export const babTemplateApi = {
  babTemplates: client('rewe:read', {}, (c) => templateList(c.db, c.clientId)),
  newBabTemplate: client('rewe:read', {}, (c) => ({ data: standardTemplate(c.db, c.client) })),
  saveBabTemplate: client('rewe:write', { id: zId.optional(), name, data: zTemplate, updatedAt: z.string().optional() }, (c, i) => {
    const before = i.id ? getTemplate(c.db, c.clientId, i.id) : null
    if (before && before.updatedAt !== i.updatedAt) throw new AppError('Die Vorlage wurde inzwischen von jemand anderem geändert. Bitte neu laden.')
    if (templateList(c.db, c.clientId).some((t) => t.id !== i.id && sameName(i.name)(t))) throw new AppError(`Eine Vorlage „${i.name}“ gibt es schon.`, 'name')
    checkTemplate(c.db, c.clientId, i.data)
    // The time is the version, so it has to move on even when two saves fall into one millisecond.
    const updatedAt = new Date(Math.max(Date.now(), before ? Date.parse(before.updatedAt) + 1 : 0)).toISOString()
    const values = { name: i.name, data: JSON.stringify(i.data), updatedAt, updatedBy: c.user.id }
    const id = i.id ?? c.db.insert('babTemplates', { clientId: c.clientId, ...values })
    if (i.id) c.db.update('babTemplates', i.id, values)
    c.audit('save', 'babTemplate', id, { name: i.name })
    return { id, updatedAt }
  }),
  /** The form the BAB opens with; null for the standard form. */
  activateBabTemplate: client('rewe:write', { id: zId.nullable() }, (c, i) => {
    if (i.id) getTemplate(c.db, c.clientId, i.id)
    c.db.run('UPDATE babTemplates SET active = (id = ?) WHERE clientId = ?', [i.id ?? 0, c.clientId])
    c.audit('activate', 'babTemplate', i.id)
    return true
  }),
  removeBabTemplate: client('rewe:write', { id: zId }, (c, i) => {
    getTemplate(c.db, c.clientId, i.id)
    c.audit('delete', 'babTemplate', i.id)
    return c.db.remove('babTemplates', i.id) > 0
  }),
  templateBab: client('rewe:read', { ...zPeriod, template: zId }, (c, i) => templateBab(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.from, i.to, getTemplate(c.db, c.clientId, i.template))),
  templateEntries: client('rewe:read', { ...zPeriod, template: zId, column: z.string(), account: z.string().optional() }, (c, i) =>
    templateEntries(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.from, i.to, getTemplate(c.db, c.clientId, i.template), i.column, i.account)),
  /** Other clients the user may write to, and whether they have a template of this name. */
  babTemplateTargets: client('rewe:write', { name }, (c, i) => {
    const taken = new Set(c.db.all<{ clientId: number; name: string }>('SELECT clientId, name FROM babTemplates').filter(sameName(i.name)).map((t) => t.clientId))
    return c.db.all<{ id: number; number: number; name: string; chart: Client['chart'] }>('SELECT id, number, name, chart FROM clients WHERE archived = 0 AND id <> ? ORDER BY number', [c.clientId])
      .filter((x) => c.can('rewe:write', x.id)).map((x) => ({ ...x, taken: taken.has(x.id) }))
  }),
  copyBabTemplate: client('rewe:write', { id: zId, to: z.array(zId).min(1, 'Bitte mindestens einen Mandanten wählen').max(500), replace: z.boolean() }, (c, i) => {
    const template = getTemplate(c.db, c.clientId, i.id)
    const targets = [...new Set(i.to)].map((id) => {
      if (id === c.clientId) throw new AppError('Die Vorlage gehört schon zu diesem Mandanten.', 'to')
      if (!c.can('rewe:write', id)) throw new AppError('Für einen der Mandanten fehlt das Recht.', 'to', 403)
      const target = getClient(c.db, id)
      return { target, existing: templateList(c.db, id).find(sameName(template.name)) }
    })
    const taken = targets.filter((t) => t.existing)
    if (taken.length && !i.replace) throw new AppError(`Eine Vorlage „${template.name}“ gibt es schon bei: ${taken.map((t) => t.target.name).join(', ')}.`, 'replace')
    return targets.map(({ target, existing }) => {
      const { data, ...hints } = fitTemplate(c.db, c.client, target, template.data)
      if (data.rows.every((r) => r.kind === 'sum')) throw new AppError(`${target.name} arbeitet mit ${target.chart.toUpperCase()}. Eine Vorlage nur aus einzelnen Konten passt dort nicht.`, 'to')
      const updatedAt = new Date(Math.max(Date.now(), existing ? Date.parse(existing.updatedAt) + 1 : 0)).toISOString()
      const values = { name: template.name, data: JSON.stringify(data), updatedAt, updatedBy: c.user.id }
      const id = existing?.id ?? c.db.insert('babTemplates', { clientId: target.id, ...values })
      if (existing) c.db.update('babTemplates', id, values)
      writeAudit(c.db, c.user.id, target.id, existing ? 'replace' : 'copy', 'babTemplate', id, { name: template.name, from: c.clientId })
      return { clientId: target.id, name: target.name, ...hints }
    })
  }),
}

const percent = (n: number | null) => (n === null ? '' : `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`)

export function templateReport(b: TemplateBab, c: Client, from: string, to: string): Report {
  const period = from.slice(0, 7) === to.slice(0, 7) ? formatMonth(from) : `${formatDate(from)} bis ${formatDate(to)}`
  const line = (text: string, l: { values: Record<string, number>; open: number; total: number }) => [text, l.total, ...b.columns.map((x) => l.values[x.id] ?? 0), l.open]
  const rows: Sheet['rows'] = []
  const bold: number[] = []
  const strong = (row: Sheet['rows'][number]) => (bold.push(rows.length), rows.push(row))
  for (const r of b.rows) {
    strong(line(r.label, r))
    for (const a of r.accounts) rows.push(line(`  ${a.id} ${a.label}`, a))
  }
  strong(line(b.primary.label, b.primary))
  for (const a of b.allocations) rows.push(line(`  ${a.label}`, a))
  if (b.allocations.length) strong(line(b.final.label, b.final))
  rows.push(line('Einzelkosten: Fertigungslöhne', b.direct.wages))
  if (b.direct.other.total) rows.push(line('Einzelkosten: übrige', b.direct.other))
  const { check } = b
  const sentences = [
    b.own ? 'Die Umlagen sind nach der Vorlage über den ganzen Zeitraum gerechnet und nicht gebucht.' : b.monthsWithRun < b.months ? `Umgelegt sind ${b.monthsWithRun} von ${b.months} Monaten.` : '',
    b.missing.length ? `Kostenstellen der Vorlage, die nicht angelegt sind: ${b.missing.join(', ')}.` : '', ...b.problems,
  ].filter(Boolean)
  return {
    file: `BAB_${b.name}`, title: `Betriebsabrechnungsbogen, ${b.name}`, subtitle: period, landscape: true,
    sheets: [
      { name: 'BAB', title: [c.name, `${b.name}, ${period}`], columns: [{ label: 'Kostenart', width: 34 }, { label: 'Gesamt', type: 'money' }, ...b.columns.map((x) => ({ label: x.label, type: 'money' as const })), { label: 'Ohne Kostenstelle', type: 'money' }], rows, bold },
      {
        name: 'Zuschlagssätze', columns: [{ label: 'Satz', width: 28 }, { label: 'Gemeinkosten', type: 'money' }, { label: 'Bezugsgröße', width: 30 }, { label: 'Basis', width: 18 }, { label: 'Ergebnis', width: 18 }],
        rows: [
          ...b.rates.map((r) => [r.label, r.overhead, r.onLabel, r.base === null ? `${r.quantity!.toLocaleString('de-DE')} ${r.unit ?? ''}`.trim() : formatCents(r.base), r.on === 'key' ? (r.unitCost === null ? '' : `${formatCents(r.unitCost)} € je ${r.unit ?? 'Einheit'}`) : percent(r.rate)]),
          ...(b.unrated ? [['In keinem Satz', b.unrated, '', '', '']] : []),
        ],
      },
      {
        name: 'Abstimmung mit der BWA', columns: [{ label: 'Posten', width: 48 }, { label: 'Betrag', type: 'money' }], bold: [0, 5],
        rows: [['Material und Gesamtkosten laut BWA', check.bwa], ['Buchungen nur in einem Buch', check.onlyHgb], ['Ersetzte Abschreibungen', check.replaced], ['Kalkulatorische Kosten', check.imputed], ['Gebuchte Zinsen als Kosten', check.interest], ['Kosten laut BAB mit Einzelkosten', check.total]],
      },
      ...(sentences.length ? [{ name: 'Hinweise', columns: [{ label: 'Hinweis', width: 120 }], rows: sentences.map((s) => [s]) }] : []),
    ],
  }
}
