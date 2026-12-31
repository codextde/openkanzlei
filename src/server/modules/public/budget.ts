import { z } from 'zod'
import { today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { isA, under } from '../../../core/public/accounts.ts'
import type { Pool } from '../../../core/public/budget.ts'
import { json } from '../../db.ts'
import { AppError, zCents, zDate, zId } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { fiscalYear, type FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { accountName, body, type Books, fiscalYearOf, nameOf, requireAccount, requireMeasure, requireOfficer, requireProduct, yearNumber } from './base.ts'
import { available, type BudgetRow, budgetsOf, type ChangeRow, figuresOf, fundsAccount, pools, unitName } from './funds.ts'
import { linesOf, type PlanColumn, planCells, statuteTotals } from './plan.ts'
import { statementRows, type StatementColumn } from './statements.ts'
import { currentRates } from './statute.ts'

export function budgetYear(b: Books, year: number): FiscalYear {
  const fy = fiscalYearOf(b, year)
  if (!fy) throw new AppError(`Das Haushaltsjahr ${year} ist noch nicht angelegt. Neue Jahre legen Sie unter Stammdaten an.`)
  return fy
}
export function requireBudget(b: Books, id: number): BudgetRow {
  const row = b.db.one<BudgetRow>('SELECT * FROM publicBudgets WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!row) throw new AppError('Diesen Haushalt gibt es nicht.', undefined, 404)
  return row
}

/** The budget of a year, or its next supplement; takes the lines of the year before when asked. */
export function createBudget(b: Books, year: number, options: { supplement?: boolean; copy?: boolean } = {}): number {
  const fy = budgetYear(b, year)
  const now = budgetsOf(b, fy.id)
  if (!options.supplement && now.length) throw new AppError(`Den Haushalt ${year} gibt es schon.`)
  if (options.supplement && (!now.length || now.some((x) => x.status === 'draft'))) throw new AppError(`Ein Nachtrag setzt voraus, dass der Haushalt und frühere Nachträge beschlossen sind (${b.profile.texts.supplementLaw}).`)
  return b.db.tx(() => {
    const id = b.db.insert('publicBudgets', { clientId: b.clientId, fiscalYearId: fy.id, nr: now.length, liquidityLimit: now.at(-1)?.liquidityLimit ?? 0 })
    const before = options.copy ? budgetsOf(b, fiscalYearOf(b, year - 1)?.id ?? 0)[0] : undefined
    // The finance plan of last year is the first idea for this one.
    if (before) for (const l of linesOf(b, before.id)) b.db.insert('publicBudgetLines', { clientId: b.clientId, budgetId: id, product: l.product, account: l.account, measure: l.measure, amount: l.plan1 || (l.measure ? 0 : l.amount), plan1: l.plan2, plan2: l.plan3, plan3: l.measure ? 0 : l.plan3, note: l.note })
    return id
  })
}

const zLine = { budgetId: zId, product: z.string(), account: z.string(), measure: z.string().default(''), amount: zCents, plan1: zCents.default(0), plan2: zCents.default(0), plan3: zCents.default(0), commit1: zCents.min(0).default(0), commit2: zCents.min(0).default(0), commit3: zCents.min(0).default(0), note: z.string().trim().max(500).nullable().default(null) }
export function saveLine(b: Books, i: z.output<z.ZodObject<typeof zLine>>): void {
  const budget = requireBudget(b, i.budgetId)
  if (budget.status !== 'draft') throw new AppError('Dieser Haushalt ist beschlossen. Ändern können Sie ihn mit einem Nachtrag oder unter Änderungen.')
  requireProduct(b, i.product)
  requireMeasure(b, i.measure)
  const account = requireAccount(b, i.account, ['income', 'expense', 'receipt', 'payment'])
  if ([...b.profile.foreign.in, ...b.profile.foreign.out, ...b.profile.unclear.in, ...b.profile.unclear.out].some((p) => account.startsWith(p))) throw new AppError('Fremde Finanzmittel stehen nicht im Haushaltsplan.', 'account')
  if ((i.commit1 || i.commit2 || i.commit3) && !under(b.profile.invest.out, account)) throw new AppError(`Verpflichtungsermächtigungen gibt es für Investitionen, also Konten ${b.profile.invest.out.join(', ')} (${b.profile.texts.commitmentLaw}).`, 'commit1')
  const row = { ...i, account, clientId: b.clientId }
  const empty = [i.amount, i.plan1, i.plan2, i.plan3, i.commit1, i.commit2, i.commit3].every((n) => !n)
  b.db.run('DELETE FROM publicBudgetLines WHERE budgetId = ? AND product = ? AND account = ? AND measure = ?', [i.budgetId, i.product, account, i.measure])
  if (!empty) b.db.insert('publicBudgetLines', row)
}

export function adopt(b: Books, id: number, i: { adoptedOn: string }): void {
  const budget = requireBudget(b, id)
  if (budget.status !== 'draft') throw new AppError('Dieser Haushalt ist schon beschlossen.')
  requireOfficer(b, 'order')
  if (!linesOf(b, id).length) throw new AppError('Der Haushalt hat noch keine Ansätze.')
  const totals = statuteTotals(b, [budget])
  if (budget.nr === 0 && totals.cut > totals.cutLimit) throw new AppError(`Der globale Minderaufwand darf höchstens ${formatEuro(totals.cutLimit)} betragen, ${b.profile.budget.cutPercent} Prozent der ordentlichen Aufwendungen.`, 'cut')
  // The statute prints the multipliers in force on its day; later ones must not change it.
  const fy = fiscalYear(b.db, b.clientId, budget.fiscalYearId)
  b.db.update('publicBudgets', id, { status: 'adopted', adoptedOn: i.adoptedOn, rates: JSON.stringify(currentRates(b, fy.start)) })
}

const zChange = { year: z.number().int(), kind: z.enum(['over', 'extra', 'transfer', 'carry', 'lock']), product: z.string(), account: z.string(), measure: z.string().default(''), amount: zCents.positive('Der Betrag fehlt'), coverProduct: z.string().nullable().default(null), coverAccount: z.string().nullable().default(null), coverMeasure: z.string().nullable().default(null), reason: z.string().trim().min(5, 'Die Begründung fehlt').max(1000) }
export function requestChange(b: Books, i: z.output<z.ZodObject<typeof zChange>>): number {
  const fy = budgetYear(b, i.year)
  requireProduct(b, i.product)
  requireMeasure(b, i.measure)
  const account = requireAccount(b, i.account, ['expense', 'payment'])
  if (!fundsAccount(b, account)) throw new AppError('Für dieses Konto gibt es keine Ermächtigung, die sich ändern ließe.', 'account')
  let coverIncome = false
  if (i.kind === 'lock' || i.kind === 'carry') i = { ...i, coverProduct: null, coverAccount: null, coverMeasure: null }
  else {
    if (!i.coverProduct || !i.coverAccount) throw new AppError('Bitte geben Sie an, woher das Geld kommt.', 'coverAccount')
    requireProduct(b, i.coverProduct, 'coverProduct')
    const cover = requireAccount(b, i.coverAccount, i.kind === 'transfer' ? ['expense', 'payment'] : ['income', 'expense', 'receipt', 'payment'], 'coverAccount')
    if (i.coverProduct === i.product && cover === account && (i.coverMeasure ?? '') === i.measure) throw new AppError('Geber und Empfänger sind gleich.', 'coverAccount')
    coverIncome = isA(b.profile, 'income', cover) || isA(b.profile, 'receipt', cover)
  }
  const planned = budgetsOf(b, fy.id).filter((x) => x.nr === 0 || x.status !== 'draft').some((x) => linesOf(b, x.id).some((l) => l.product === i.product && l.account === account && l.measure === i.measure))
  const kind = i.kind === 'over' && !planned ? 'extra' : i.kind === 'extra' && planned ? 'over' : i.kind
  const { year: _, ...rest } = i
  return b.db.insert('publicBudgetChanges', { clientId: b.clientId, fiscalYearId: fy.id, kind, product: rest.product, account, measure: rest.measure, amount: rest.amount, coverProduct: rest.coverProduct, coverAccount: rest.coverAccount, coverMeasure: rest.coverMeasure, coverIncome, reason: rest.reason, council: (kind === 'over' || kind === 'extra') && rest.amount >= (b.config.materiality ?? b.profile.budget.materiality ?? Infinity), requestedBy: b.userId, requestedAt: new Date().toISOString() })
}
export function decideChange(b: Books, id: number, approved: boolean): void {
  const c = b.db.one<ChangeRow>('SELECT * FROM publicBudgetChanges WHERE id = ? AND clientId = ?', [id, b.clientId])
  if (!c) throw new AppError('Diese Änderung gibt es nicht.')
  if (c.status !== 'requested') throw new AppError('Darüber ist schon entschieden.')
  requireOfficer(b, 'order', c.amount)
  if (c.requestedBy === b.userId) throw new AppError('Entscheiden muss eine zweite Person.', undefined, 403)
  b.db.tx(() => {
    b.db.update('publicBudgetChanges', id, { status: approved ? 'approved' : 'refused', decidedBy: b.userId, decidedAt: new Date().toISOString() })
    if (!approved) return
    const year = yearNumber(fiscalYear(b.db, b.clientId, c.fiscalYearId))
    // Whoever gives must have it: the cover, or for a carry-over the year before.
    const check = c.kind === 'carry' ? [year - 1, c.product, c.account, c.measure] as const : c.kind === 'lock' ? [year, c.product, c.account, c.measure] as const : c.coverIncome ? null : [year, c.coverProduct!, c.coverAccount!, c.coverMeasure ?? ''] as const
    if (!check) return
    const unit = figuresOf(b, check[0]).unit(check[1], check[2], check[3])
    if (!unit) throw new AppError('Aus diesem Konto lässt sich nichts nehmen.')
    const left = available(unit.figures)
    if (left < 0) throw new AppError(`${unitName(b, unit)}: Dort sind ${formatEuro(-left)} weniger verfügbar als gebraucht.`)
  })
}

const poolsText = (b: Books, p: Pool) => ({ ...p, text: `${p.products.length ? `Produkte ${p.products.join(', ')}` : 'Alle Produkte'}, Konten ${p.accounts.map((a) => (a.length < 4 ? `${a}…` : `${a} ${accountName(b, a)}`)).join(', ')}` })

export const budgetApi = {
  budget: body('rewe:read', { year: z.number().int(), budgetId: zId.optional() }, (c, i) => {
    const fy = fiscalYearOf(c, i.year)
    if (!fy) return null
    const budgets = budgetsOf(c, fy.id)
    const budget = budgets.find((x) => x.id === i.budgetId) ?? budgets[0]
    if (!budget) return { fiscalYearId: fy.id, budgets: [], budget: null, lines: [], totals: null, all: null, previous: budgetsOf(c, fiscalYearOf(c, i.year - 1)?.id ?? 0).length > 0 }
    const older = i.year > 0 ? budgetsOf(c, fiscalYearOf(c, i.year - 1)?.id ?? 0) : []
    const before = new Map<string, number>()
    for (const cell of planCells(c, older)) before.set(`${cell.product}|${cell.account}|${cell.measure}`, (before.get(`${cell.product}|${cell.account}|${cell.measure}`) ?? 0) + cell.amount)
    return {
      fiscalYearId: fy.id, budgets: budgets.map((x) => ({ id: x.id, nr: x.nr, status: x.status })), budget: { ...budget, rates: readRow('Hebesätze der Satzung', budget, (r) => json<Record<string, number>>(r.rates, {})) },
      lines: linesOf(c, budget.id).map((l) => ({ ...l, accountName: accountName(c, l.account), before: before.get(`${l.product}|${l.account}|${l.measure}`) ?? 0 })),
      totals: statuteTotals(c, [budget]), all: statuteTotals(c, budgets.filter((x) => x.nr <= budget.nr)), previous: older.length > 0,
    }
  }),
  createBudget: body('rewe:write', { year: z.number().int(), supplement: z.boolean().default(false), copy: z.boolean().default(false) }, (c, i) => {
    const id = createBudget(c, i.year, i)
    c.audit('create', 'publicBudget', id, i)
    return { id }
  }),
  saveBudget: body('rewe:write', { id: zId, cut: zCents.min(0), liquidityLimit: zCents.min(0), concept: z.string().trim().max(4000).nullable(), report: z.string().trim().max(60_000).nullable() }, (c, i) => {
    if (requireBudget(c, i.id).status !== 'draft') throw new AppError('Dieser Haushalt ist beschlossen.')
    c.db.update('publicBudgets', i.id, { cut: i.cut, liquidityLimit: i.liquidityLimit, concept: i.concept, report: i.report })
    c.audit('update', 'publicBudget', i.id, i)
    return true
  }),
  removeBudget: body('rewe:write', { id: zId }, (c, i) => {
    if (requireBudget(c, i.id).status !== 'draft') throw new AppError('Ein beschlossener Haushalt bleibt stehen.')
    c.db.remove('publicBudgets', i.id)
    c.audit('delete', 'publicBudget', i.id)
    return true
  }),
  saveLines: body('rewe:write', { budgetId: zId, lines: z.array(z.object(zLine).omit({ budgetId: true })).min(1).max(500) }, (c, i) => {
    c.db.tx(() => i.lines.forEach((l) => saveLine(c, { ...l, budgetId: i.budgetId })))
    c.audit('update', 'publicBudgetLines', i.budgetId, i.lines)
    return true
  }),
  adoptBudget: body('rewe:write', { id: zId, adoptedOn: zDate }, (c, i) => {
    if (i.adoptedOn > today()) throw new AppError('Der Beschluss liegt in der Zukunft.', 'adoptedOn')
    adopt(c, i.id, i)
    c.audit('adopt', 'publicBudget', i.id, i)
    return true
  }),
  publishBudget: body('rewe:write', { id: zId, notifiedOn: zDate, publishedOn: zDate }, (c, i) => {
    const x = requireBudget(c, i.id)
    if (x.status !== 'adopted') throw new AppError('Bekannt gemacht wird nach dem Beschluss.')
    if (i.notifiedOn < x.adoptedOn! || i.publishedOn < i.notifiedOn) throw new AppError('Die Reihenfolge ist Beschluss, Anzeige bei der Aufsicht, Bekanntmachung.', 'publishedOn')
    c.db.update('publicBudgets', i.id, { status: 'published', notifiedOn: i.notifiedOn, publishedOn: i.publishedOn })
    c.audit('publish', 'publicBudget', i.id, i)
    return true
  }),
  /** Ergebnisplan, Finanzplan and their parts with the years of the finance plan. */
  planTable: body('rewe:read', { year: z.number().int(), kind: z.enum(['result', 'finance']), product: z.string().default('') }, (c, i) => planTable(c, i.year, i.kind, i.product)),

  changes: body('rewe:read', { year: z.number().int() }, (c, i) => {
    const fy = fiscalYearOf(c, i.year)
    return (fy ? c.db.all<ChangeRow>('SELECT * FROM publicBudgetChanges WHERE clientId = ? AND fiscalYearId = ? ORDER BY id DESC', [c.clientId, fy.id]) : []).map((x) => ({ ...x, accountName: accountName(c, x.account), coverName: x.coverAccount ? accountName(c, x.coverAccount) : null, requestedName: nameOf(c.db, x.requestedBy), decidedName: nameOf(c.db, x.decidedBy) }))
  }),
  requestChange: body('rewe:write', zChange, (c, i) => {
    const id = requestChange(c, i)
    c.audit('request', 'publicBudgetChange', id, i)
    return { id }
  }),
  decideChange: body('rewe:write', { id: zId, approved: z.boolean() }, (c, i) => {
    decideChange(c, i.id, i.approved)
    c.audit(i.approved ? 'approve' : 'refuse', 'publicBudgetChange', i.id)
    return true
  }),
  liftLock: body('rewe:write', { id: zId }, (c, i) => {
    requireOfficer(c, 'order')
    if (!c.db.run("UPDATE publicBudgetChanges SET status = 'lifted' WHERE id = ? AND clientId = ? AND kind = 'lock' AND status = 'approved'", [i.id, c.clientId]).changes) throw new AppError('Diese Sperre gilt nicht mehr.')
    c.audit('lift', 'publicBudgetChange', i.id)
    return true
  }),

  pools: body('rewe:read', {}, (c) => pools(c).map((p) => poolsText(c, p))),
  savePool: body('rewe:write', { id: zId.optional(), name: z.string().trim().min(2).max(80), products: z.array(z.string()).max(200), accounts: z.array(z.string().regex(/^\d{1,4}$/, 'Bitte Kontonummern oder ihre ersten Ziffern')).min(1).max(60), income: z.boolean() }, (c, i) => {
    for (const p of i.products) requireProduct(c, p, 'products')
    const chart = getChart(c.db, c.client).all()
    for (const a of i.accounts) if (!chart.some((x) => x.nr.startsWith(a))) throw new AppError(`Mit ${a} beginnt kein Konto.`, 'accounts')
    const row = { name: i.name, products: JSON.stringify(i.products), accounts: JSON.stringify(i.accounts), income: i.income }
    let id = i.id
    if (id) {
      if (!c.db.value('SELECT 1 FROM publicPools WHERE id = ? AND clientId = ?', [id, c.clientId])) throw new AppError('Dieses Budget gibt es nicht.')
      c.db.update('publicPools', id, row)
    } else id = c.db.insert('publicPools', { ...row, clientId: c.clientId })
    c.audit('save', 'publicPool', id, i)
    return { id }
  }),
  removePool: body('rewe:write', { id: zId }, (c, i) => {
    if (!c.db.run('DELETE FROM publicPools WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes) throw new AppError('Dieses Budget gibt es nicht.')
    c.audit('delete', 'publicPool', i.id)
    return true
  }),
}

export interface PlanTableRow {
  nr: string
  label: string
  kind: 'in' | 'out' | 'sum'
  values: number[]
}
export function planTable(b: Books, year: number, kind: 'result' | 'finance', product: string) {
  const current = budgetsOf(b, budgetYear(b, year).id)
  const before = budgetsOf(b, fiscalYearOf(b, year - 1)?.id ?? 0)
  const actual = fiscalYearOf(b, year - 2)
  const plan = (budgets: BudgetRow[], column: PlanColumn = 'amount'): StatementColumn => ({ cells: planCells(b, budgets, column), derive: true })
  const rows = statementRows(b, kind, { product }, [actual ? { fy: actual } : { cells: [], derive: false }, plan(before), plan(current), plan(current, 'plan1'), plan(current, 'plan2'), plan(current, 'plan3')])
  return { heads: [`Ergebnis ${year - 2}`, `Ansatz ${year - 1}`, `Ansatz ${year}`, `Planung ${year + 1}`, `Planung ${year + 2}`, `Planung ${year + 3}`], rows, cut: current.reduce((n, x) => n + x.cut, 0) }
}
