import { z } from 'zod'
import { today, year } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { notShipped, shipped, type StateProfile, states } from '../../../core/public/state.ts'
import { colleague } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zId } from '../../module.ts'
import { checkJson } from '../../rows.ts'
import { fiscalYears } from '../clients/index.ts'
import { registerAccounts, unregisterAccounts } from '../ledger/accounts.ts'
import { forgetChart, standardChart } from '../ledger/chart.ts'
import { body, type Books, booksOf, configOf, isPublic, liquid, measures, type OfficerRole, officers, products, profileOf, requireProduct, saveConfig, yearNumber } from './base.ts'
import { lawFor, ruleOf } from './enforcement.ts'
import { ownState, requireReady } from './frames.ts'
import { figuresOf } from './funds.ts'
import { openTotals } from './items.ts'
import { lastClosed } from './days.ts'

const zNr = z.string().trim().regex(/^(\d{3}(\.\d{1,3})?|\d\d\.\d\d(\.\d{1,4})?)$/, 'Produktnummern beginnen mit der Nummer der Produktgruppe, z. B. 111 oder 111.01')
const zProduct = { nr: zNr, name: z.string().trim().min(2).max(80), responsible: z.string().trim().max(100).nullable().default(null), goal: z.string().trim().max(2000).nullable().default(null), active: z.boolean().default(true) }

/** Work that names accounts of the chart in force. */
const uses = { entries: 'Buchungen', publicBudgetLines: 'Haushaltsansätze', publicOrders: 'Anordnungen', publicReservations: 'Vormerkungen', publicAssets: 'Anlagen', publicPools: 'Budgets', publicItems: 'offene Posten' } as const
const usedBy = (db: Db, clientId: number): string[] => Object.entries(uses).filter(([table]) => db.value(`SELECT 1 FROM ${table} WHERE clientId = ? LIMIT 1`, [clientId])).map(([, name]) => name)

/** Swaps the commercial chart for the municipal one of the state, or one state for another. Only before the first entry. */
export function setUp(db: Db, c: Client, state: string): void {
  if (!isPublic(c)) throw new AppError('Bitte wählen Sie in den Stammdaten zuerst die Rechtsform „Kommune, öffentliche Körperschaft“.')
  const profile = state === ownState ? requireReady(db, c.id) : states[state]
  if (!profile) throw new AppError(`Für dieses Land ist kein Kontenrahmen hinterlegt.${notShipped[state] ? ` ${notShipped[state]}` : ''} Hinterlegt sind ${shipped.map((s) => states[s]!.name).join(', ')}. Für jedes andere Land laden Sie den amtlichen Rahmen selbst.`, 'state')
  const before = configOf(c).state
  if (before === state) throw new AppError('Der Kontenrahmen ist schon eingerichtet.')
  if (c.accountLength !== 4) throw new AppError('Der kommunale Kontenrahmen arbeitet mit vier Stellen. Bitte legen Sie den Mandanten mit vierstelligen Sachkonten an.')
  if (db.value('SELECT 1 FROM entries WHERE clientId = ? LIMIT 1', [c.id])) throw new AppError('In diesem Mandanten ist schon gebucht. Der Kontenrahmen lässt sich nur vor der ersten Buchung wechseln.')
  if (before) {
    const used = usedBy(db, c.id)
    if (used.length) throw new AppError(`Das Land lässt sich nicht mehr wechseln: Es gibt schon ${used.join(', ')} mit Konten des bisherigen Rahmens.`, 'state')
    const lost = products(booksOf(db, c)).filter((p) => !areaOf(profile, p.group))
    if (lost.length) throw new AppError(`Diese Produkte kennt der Produktrahmen für ${profile.name} nicht: ${lost.map((p) => `${p.nr} ${p.name}`).join(', ')}. Bitte entfernen Sie sie vorher.`, 'state')
  }
  db.tx(() => {
    if (before) {
      unregisterAccounts(db, c, `public:${before.toLowerCase()}`)
      db.run("DELETE FROM accountOverrides WHERE clientId = ? AND source = 'public' AND hidden = 1", [c.id])
      forgetChart(db, c.id)
      for (const p of products(booksOf(db, c))) db.update('publicProducts', p.id, { area: areaOf(profile, p.group)!.nr })
    }
    const own = new Set(profile.frame.map((a) => a.nr))
    for (const a of standardChart(c.chart)) if (!own.has(a.nr)) db.run("INSERT INTO accountOverrides (clientId, nr, name, props, hidden, source) VALUES (?, ?, ?, '{}', 1, 'public') ON CONFLICT DO NOTHING", [c.id, a.nr, a.name])
    forgetChart(db, c.id)
    // Numbers that mean something else in the commercial chart must not keep its functions.
    registerAccounts(db, c, profile.frame.map((a) => ({ ...a, auto: null })), { source: `public:${state.toLowerCase()}` })
    // The accounts of the VAT belong to the chart of the old state.
    if (configOf(c).vat) db.update('clients', c.id, { vatMethod: 'none', vatPeriod: 'none', vatExtension: false })
    saveConfig(db, c.id, { ...configOf(c), state, vat: null, office: configOf(c).office || c.name })
  })
}

const areaOf = (profile: StateProfile, nr: string) => profile.areas.find((a) => a.groups.some((g) => nr.startsWith(g.nr)))
export function saveProduct(b: Books, input: { nr: string; name: string; responsible?: string | null; goal?: string | null; active?: boolean }, id?: number): number {
  const area = areaOf(b.profile, input.nr)
  if (!area) throw new AppError(`Eine Produktgruppe zur Nummer ${input.nr} steht nicht im Produktrahmen des Landes.`, 'nr')
  const group = area.groups.find((g) => input.nr.startsWith(g.nr))!.nr
  if (b.db.value('SELECT id FROM publicProducts WHERE clientId = ? AND nr = ? AND id IS NOT ?', [b.clientId, input.nr, id ?? null])) throw new AppError(`Das Produkt ${input.nr} gibt es schon.`, 'nr')
  const row = { nr: input.nr, name: input.name, area: area.nr, group, responsible: input.responsible ?? null, goal: input.goal ?? null, active: input.active ?? true }
  if (id) {
    const before = b.db.value<string>('SELECT nr FROM publicProducts WHERE id = ? AND clientId = ?', [id, b.clientId])
    if (!before) throw new AppError('Dieses Produkt gibt es nicht.')
    if (before !== input.nr) throw new AppError('Die Nummer steht schon in Haushalt und Büchern und bleibt. Legen Sie bei Bedarf ein neues Produkt an.', 'nr')
    b.db.update('publicProducts', id, row)
  } else id = b.db.insert('publicProducts', { ...row, clientId: b.clientId })
  keepCenter(b, 1, input.nr, input.name)
  return id
}
/** One person, one role: the second one takes the first away. */
export function keepOfficer(db: Db, clientId: number, userId: number, role: OfficerRole | 'none', payLimit: number | null): void {
  db.run('DELETE FROM publicOfficers WHERE clientId = ? AND userId = ?', [clientId, userId])
  if (role !== 'none') db.insert('publicOfficers', { clientId, userId, role, payLimit: role === 'order' ? payLimit : null })
}

/** Products and measures are cost centres and cost objects as well, so that journal, cost accounting and reports know them. */
export const keepCenter = (b: Books, dimension: 1 | 2, nr: string, name: string) =>
  b.db.run('INSERT INTO costCenters (clientId, dimension, nr, name) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET name = excluded.name', [b.clientId, dimension, nr, name])

export const setupApi = {
  /** Everything the pages need to know about the municipality. */
  info: client('rewe:read', {}, (c) => {
    if (!isPublic(c.client)) throw new AppError('Dieser Bereich gehört zu Mandanten mit der Rechtsform „Kommune, öffentliche Körperschaft“.')
    const profile = profileOf(c.db, c.client)
    const available = shipped.map((s) => ({ state: s, name: states[s]!.name }))
    if (!profile) return { ready: false as const, state: c.client.state, available, reason: notShipped[c.client.state ?? ''] ?? null }
    const b = booksOf(c.db, c.client, c.user.id)
    const mine = officers(b).find((o) => o.userId === c.user.id)
    const rule = ruleOf(b)
    return {
      ready: true as const, available, own: Boolean(profile.own), state: profile.state, stateName: profile.name, law: profile.law, system: profile.system, texts: profile.texts, sources: profile.sources, config: b.config, defaultRemedy: profile.remedy, dunning: profile.dunning, enforcementLaw: lawFor(b, 'seize'), further: { disclose: lawFor(b, 'disclose') !== '', sale: lawFor(b, 'sale') !== '', land: lawFor(b, 'land') !== '', arrest: lawFor(b, 'arrest') !== '' }, enforcementSources: rule?.sources ?? [], ownEnforcement: { law: !rule, arrest: !rule?.laws.arrest, fee: !rule?.fee, travel: !rule?.travel, disclosure: (rule?.disclosure.fee ?? null) === null }, assist: rule?.assist ?? null,
      asOf: profile.asOf, missing: profile.missing, deadlines: profile.deadlines, livesSource: profile.lives.length ? profile.livesSource : null, ownAccounts: profile.frame.filter((a) => profile.ownAccounts.includes(a.nr)).map(({ nr, name }) => ({ nr, name })), changeable: !usedBy(c.db, c.clientId).length,
      classes: profile.classes, invest: profile.invest, building: profile.building, grants: [...new Set(Object.keys(profile.grantIncome).map((nr) => nr.slice(0, 2)))], deferral: profile.deferral, feePeriod: profile.feePeriod, reserves: profile.reserves, materiality: profile.budget.materiality,
      role: mine?.role ?? null, limit: mine?.payLimit ?? null, products: products(b), measures: measures(b), liquid: liquid(b), cash: profile.accounts.cash, areas: profile.areas, years: fiscalYears(c.db, c.clientId).map((y) => ({ id: y.id, year: yearNumber(y), status: y.status })),
    }
  }),
  setUp: client('rewe:commit', { state: z.string() }, (c, i) => {
    setUp(c.db, c.client, i.state)
    c.audit('setup', 'public', c.clientId, i)
    return true
  }),
  saveSettings: body('rewe:commit', { fundsCheck: z.enum(['block', 'warn']), remedy: z.string().trim().max(4000), office: z.string().trim().max(200), enforcement: z.string().trim().max(200), mayor: z.string().trim().max(120), treasurer: z.string().trim().max(120), materiality: zCents.min(0).nullable().default(null), reminderFee: zCents.min(0).max(100_000).nullable().default(null), enforcementLaw: z.string().trim().max(400).default(''), disclosureLaw: z.string().trim().max(400).default(''), saleLaw: z.string().trim().max(400).default(''), landLaw: z.string().trim().max(400).default(''), arrestLaw: z.string().trim().max(400).default(''), disclosureFee: zCents.min(0).max(100_000).nullable().default(null), enforcementRemedy: z.string().trim().max(4000).default(''), seizureFee: zCents.min(0).max(100_000).nullable().default(null), travelFee: zCents.min(0).max(100_000).nullable().default(null) }, (c, { clientId: _, ...i }: any) => {
    const { fee } = c.profile.dunning
    if (fee.kind === 'own' && i.reminderFee !== null && ((fee.min !== null && i.reminderFee < fee.min) || (fee.max !== null && i.reminderFee > fee.max))) throw new AppError(`Die Mahngebühr liegt zwischen ${formatEuro(fee.min ?? 0)} und ${formatEuro(fee.max ?? 0)} (${c.profile.dunning.law}).`, 'reminderFee')
    saveConfig(c.db, c.clientId, { ...c.config, ...i })
    c.audit('update', 'publicSettings', c.clientId, i)
    return true
  }),
  saveProduct: body('rewe:write', { id: zId.optional(), ...zProduct }, (c, i) => {
    const id = saveProduct(c, i, i.id)
    c.audit(i.id ? 'update' : 'create', 'publicProduct', id, i)
    return { id }
  }),
  addProducts: body('rewe:write', { groups: z.array(z.string()).min(1).max(200) }, (c, i) => {
    const have = new Set(products(c).map((p) => p.nr))
    const wanted = c.profile.areas.flatMap((a) => a.groups).filter((g) => i.groups.includes(g.nr) && !have.has(g.nr))
    for (const g of wanted) saveProduct(c, { nr: g.nr, name: g.name.slice(0, 80) })
    c.audit('create', 'publicProduct', null, wanted.map((g) => g.nr))
    return { count: wanted.length }
  }),
  removeProduct: body('rewe:write', { id: zId }, (c, i) => {
    const p = c.db.one<{ nr: string }>('SELECT nr FROM publicProducts WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!p) throw new AppError('Dieses Produkt gibt es nicht.')
    checkJson(c.db, 'Tätigkeit', 'publicActivities', 'products', 'clientId = $clientId', { clientId: c.clientId })
    const used = ['SELECT 1 FROM entries WHERE clientId = ? AND cost1 = ? LIMIT 1', 'SELECT 1 FROM publicBudgetLines WHERE clientId = ? AND product = ? LIMIT 1', 'SELECT 1 FROM publicOrders WHERE clientId = ? AND product = ? LIMIT 1', 'SELECT 1 FROM publicTariffs WHERE clientId = ? AND product = ? LIMIT 1', 'SELECT 1 FROM publicAssets WHERE clientId = ? AND product = ? LIMIT 1', 'SELECT 1 FROM publicVatKeys WHERE clientId = ? AND product = ? LIMIT 1', 'SELECT 1 FROM publicActivities, json_each(products) WHERE clientId = ? AND value = ? LIMIT 1'].some((sql) => c.db.value(sql, [c.clientId, p.nr]))
    if (c.config.vat?.product === p.nr) throw new AppError('Auf dieses Produkt gehen die Zahlungen der Umsatzsteuer. Bitte wählen Sie dort zuerst ein anderes.')
    if (used) throw new AppError('Zu diesem Produkt gibt es Ansätze oder Buchungen. Sie können es auf „nicht mehr verwendet“ stellen.')
    c.db.remove('publicProducts', i.id)
    c.db.run('DELETE FROM costCenters WHERE clientId = ? AND dimension = 1 AND nr = ?', [c.clientId, p.nr])
    c.audit('delete', 'publicProduct', i.id, p)
    return true
  }),

  officers: body('rewe:read', {}, (c) => ({
    officers: officers(c),
    people: c.db.all<{ id: number; name: string; kind: string }>(`SELECT DISTINCT u.id, u.name, u.kind FROM users u LEFT JOIN clientAccess a ON a.userId = u.id AND a.clientId = ? WHERE u.active = 1 AND u.kind <> 'employee' AND (u.kind = 'staff' OR a.userId IS NOT NULL) AND ${colleague(c.user, 'u')} ORDER BY u.name`, [c.clientId]),
  })),
  saveOfficer: body('rewe:commit', { userId: zId, role: z.enum(['order', 'cash', 'none']), payLimit: zCents.min(0).nullable().default(null) }, (c, i) => {
    if (!c.db.value("SELECT 1 FROM users u LEFT JOIN clientAccess a ON a.userId = u.id AND a.clientId = ? WHERE u.id = ? AND u.active = 1 AND (u.kind = 'staff' OR a.userId IS NOT NULL)", [c.clientId, i.userId])) throw new AppError('Diese Person hat keinen Zugang zu diesem Mandanten.', 'userId')
    keepOfficer(c.db, c.clientId, i.userId, i.role, i.payLimit)
    c.audit('update', 'publicOfficer', i.userId, i)
    return true
  }),

  overview: body('rewe:read', { year: z.number().int() }, (c, i) => {
    const budget = figuresOf(c, i.year).budget
    const count = (sql: string, ...more: string[]) => c.db.value<number>(sql, [c.clientId, ...more]) ?? 0
    const roles = officers(c)
    return {
      budget: budget && { status: budget.status, adoptedOn: budget.adoptedOn },
      orders: { draft: count("SELECT COUNT(*) FROM publicOrders WHERE clientId = ? AND status = 'draft'"), determined: count("SELECT COUNT(*) FROM publicOrders WHERE clientId = ? AND status = 'determined'") },
      changes: count("SELECT COUNT(*) FROM publicBudgetChanges WHERE clientId = ? AND status = 'requested'"),
      reliefs: count("SELECT COUNT(*) FROM publicReliefs WHERE clientId = ? AND status = 'requested'"),
      levyRuns: count("SELECT COUNT(*) FROM publicLevyRuns WHERE clientId = ? AND status = 'draft'"),
      paymentRuns: count("SELECT COUNT(*) FROM publicPaymentRuns WHERE clientId = ? AND status = 'draft'"),
      unclear: count('SELECT COUNT(*) FROM publicPayments WHERE clientId = ? AND open <> 0'),
      closedUntil: lastClosed(c), open: openTotals(c, year(today()) === i.year ? today() : `${i.year}-12-31`),
      officers: { order: roles.filter((r) => r.role === 'order').length, cash: roles.filter((r) => r.role === 'cash').length },
      products: products(c).length,
    }
  }),
  saveMeasure: body('rewe:write', { id: zId.optional(), nr: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(100), product: z.string(), start: z.number().int().min(1990).max(2100).nullable().default(null), end: z.number().int().min(1990).max(2100).nullable().default(null), total: zCents.min(0).default(0), note: z.string().trim().max(2000).nullable().default(null) }, (c, { id, ...i }) => {
    requireProduct(c, i.product)
    if (c.db.value('SELECT id FROM publicMeasures WHERE clientId = ? AND nr = ? AND id IS NOT ?', [c.clientId, i.nr, id ?? null])) throw new AppError(`Die Maßnahme ${i.nr} gibt es schon.`, 'nr')
    const row = { nr: i.nr, name: i.name, product: i.product, start: i.start, end: i.end, total: i.total, note: i.note }
    if (id) {
      const before = c.db.value<string>('SELECT nr FROM publicMeasures WHERE id = ? AND clientId = ?', [id, c.clientId])
      if (!before) throw new AppError('Diese Maßnahme gibt es nicht.')
      if (before !== i.nr) throw new AppError('Die Nummer steht schon in Haushalt und Büchern und bleibt.', 'nr')
      c.db.update('publicMeasures', id, row)
    } else id = c.db.insert('publicMeasures', { ...row, clientId: c.clientId })
    keepCenter(c, 2, i.nr, i.name)
    c.audit('save', 'publicMeasure', id, i)
    return { id }
  }),
}
