import { z } from 'zod'
import { addDays, endOfMonth, formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { AppError, zCents, zDate } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { deleteEntry, post } from '../ledger/service.ts'
import { assets, registerCheck } from './assets.ts'
import { accountName, body, type Books, fiscalYearOf, products, requireAccount, requireOfficer } from './base.ts'
import { lastClosed } from './days.ts'
import { bySelf } from './follow.ts'
import { isOthers, items } from './items.ts'
import { resultValues } from './plan.ts'
import { balanceAmounts, balanceSheet, booked, liquidity, openingAmounts, requireYear, yearResult } from './statements.ts'

export interface Check {
  key: string
  label: string
  /** error stops the closing, warn asks for a look. */
  state: 'ok' | 'warn' | 'error'
  detail: string
  /** Page of this client that helps. */
  href?: string
}
export function checks(b: Books, fy: FiscalYear): Check[] {
  const list: Check[] = []
  const add = (key: string, label: string, good: boolean, detail: string, href?: string, state: 'warn' | 'error' = 'error') => list.push({ key, label, state: good ? 'ok' : state, detail: good ? '' : detail, href: good ? undefined : href })
  const sheet = balanceSheet(b, fy)
  add('balance', 'Aktiva und Passiva sind gleich', sheet.gap === 0, `Unterschied ${formatEuro(sheet.gap)}. Meist fehlt ein Teil der Eröffnungsbilanz.`, 'jahresrechnung?ansicht=abschluss')
  const cells = booked(b, fy)
  const whole = resultValues(b, cells)[b.profile.rows.result]!
  const known = new Set(products(b).map((p) => p.nr))
  const parts = [...known].reduce((n, nr) => n + resultValues(b, cells.filter((c) => c.product === nr))[b.profile.rows.result]!, 0)
  add('parts', 'Die Teilergebnisrechnungen ergeben zusammen die Ergebnisrechnung', whole === parts, `Unterschied ${formatEuro(whole - parts)}: Es gibt Buchungen ohne Produkt.`)
  const l = liquidity(b, fy)
  const chain = l.opening + l.own + l.foreign + l.unclear
  add('liquid', 'Die Finanzrechnung führt zum Bestand der liquiden Mittel', chain === l.closing, `Finanzrechnung ${formatEuro(chain)}, Bilanz ${formatEuro(l.closing)}.`)
  const unclear = b.db.value<number>('SELECT COUNT(*) FROM entries WHERE clientId = ? AND fiscalYearId = ? AND account IN (?, ?)', [b.clientId, fy.id, b.profile.accounts.unclearIn, b.profile.accounts.unclearOut]) ?? 0
  add('unclear', 'Jede Zahlung hat ihren Platz in der Finanzrechnung', unclear === 0, `${unclear} ${unclear === 1 ? 'Zahlung ist' : 'Zahlungen sind'} noch nicht zugeordnet.`, 'jahresrechnung?ansicht=finanz')
  const open = new Map<string, number>()
  const own = b.db.all<{ counter: string }>('SELECT DISTINCT counter FROM publicItems WHERE clientId = ? AND counter <> account', [b.clientId]).map((r) => r.counter)
  for (const i of items(b, { day: fy.end }).filter((x) => !isOthers(x))) open.set(i.counter, (open.get(i.counter) ?? 0) + (i.direction === 'in' ? i.open : -i.open))
  const amounts = balanceAmounts(b, fy)
  const wrong = own.filter((nr) => (amounts.get(nr) ?? 0) !== (open.get(nr) ?? 0))
  add('items', 'Offene Posten der Kasse und Konten stimmen überein', wrong.length === 0, wrong.map((nr) => `${nr} ${accountName(b, nr)}: Konto ${formatEuro(amounts.get(nr) ?? 0)}, offene Posten ${formatEuro(open.get(nr) ?? 0)}`).join('; '), 'gemeindekasse?ansicht=posten', 'warn')
  const register = registerCheck(b, fy, fy.end).filter((r) => r.register !== r.ledger)
  add('assets', 'Anlagenverzeichnis und Konten stimmen überein', register.length === 0, register.map((r) => `${r.account} ${r.name}: Verzeichnis ${formatEuro(r.register)}, Konto ${formatEuro(r.ledger)}`).join('; '), 'gemeindevermoegen')
  if (assets(b).some((a) => a.months && a.start <= fy.end && !(a.disposedOn && a.disposedOn < fy.start))) add('depreciation', 'Abschreibungen sind bis Dezember gebucht', b.db.value('SELECT 1 FROM entries WHERE clientId = ? AND fiscalYearId = ? AND date = ? AND origin LIKE ? LIMIT 1', [b.clientId, fy.id, endOfMonth(fy.end), 'public:asset:%']) !== null, 'Für Dezember fehlt der Lauf.', 'gemeindevermoegen')
  const waiting = b.db.value<number>("SELECT COUNT(*) FROM publicPayments WHERE clientId = ? AND open <> 0 AND date <= ?", [b.clientId, fy.end]) ?? 0
  add('payments', 'Alle Zahlungseingänge sind zugeordnet', waiting === 0, `${waiting} ${waiting === 1 ? 'Zahlung wartet' : 'Zahlungen warten'} auf Zuordnung.`, 'gemeindekasse?ansicht=eingang', 'warn')
  const orders = b.db.value<number>("SELECT COUNT(*) FROM publicOrders WHERE clientId = ? AND status IN ('draft','determined') AND date BETWEEN ? AND ?", [b.clientId, fy.start, fy.end]) ?? 0
  add('orders', 'Alle Anordnungen des Jahres sind entschieden', orders === 0, `${orders} ${orders === 1 ? 'Anordnung ist' : 'Anordnungen sind'} noch offen.`, 'gemeindekasse?ansicht=anordnungen', 'warn')
  add('days', 'Die Kasse ist bis zum Jahresende abgeschlossen', (lastClosed(b) ?? '') >= fy.end, 'Es fehlt der Tagesabschluss zum Jahresende.', 'gemeindekasse?ansicht=tag', 'warn')
  return list
}

/** Balance sheet of the year as the opening of the next one. Runs again and again: it books what has changed since. */
export function carryForward(b: Books, fy: FiscalYear): { count: number; date: string } {
  const next = fiscalYearOf(b, Number(fy.start.slice(0, 4)) + 1)
  if (!next) throw new AppError('Das nächste Haushaltsjahr ist noch nicht angelegt. Neue Jahre legen Sie unter Stammdaten an.')
  const { opening } = b.profile.accounts
  const target = new Map([...balanceAmounts(b, fy)])
  const sheet = balanceSheet(b, fy)
  if (sheet.gap) throw new AppError(`Aktiva und Passiva unterscheiden sich um ${formatEuro(sheet.gap)}. Bitte klären Sie das zuerst.`)
  for (const [nr, amount] of yearResult(b, fy, booked(b, fy)).target) target.set(nr, (target.get(nr) ?? 0) - amount)
  // Entries of an earlier run that are not locked make room for the new ones.
  bySelf(() => b.db.all<{ id: number }>("SELECT id FROM entries WHERE clientId = ? AND fiscalYearId = ? AND origin = 'public:carry' AND journalNo IS NULL", [b.clientId, next.id]).forEach((e) => deleteEntry(b.db, b.clientId, e.id, b.userId)))
  const now = openingAmounts(b, next)
  const entries: EntryInput[] = [...new Set([...target.keys(), ...now.keys()])].sort().flatMap((nr) => {
    const amount = (target.get(nr) ?? 0) - (now.get(nr) ?? 0)
    return amount ? [{ date: next.start, amount: Math.abs(amount), side: amount > 0 ? 'S' as const : 'H' as const, account: nr, contra: opening, text: 'Saldenvortrag', phase: 'open' as const, origin: 'public:carry' }] : []
  })
  if (entries.length) bySelf(() => post(b.db, b.clientId, entries, { userId: b.userId, origin: 'opening' }))
  return { count: entries.length, date: next.start }
}

/** Opening balance of the first year, debit positive. Replaces what was typed before. */
export function saveOpening(b: Books, fy: FiscalYear, balances: { account: string; amount: number }[]): void {
  const sum = balances.reduce((n, x) => n + x.amount, 0)
  if (sum) throw new AppError(`Aktiva und Passiva unterscheiden sich um ${formatEuro(sum)}.`)
  const old = b.db.all<{ id: number; journalNo: number | null; origin: string | null }>("SELECT id, journalNo, origin FROM entries WHERE clientId = ? AND fiscalYearId = ? AND phase = 'open'", [b.clientId, fy.id])
  if (old.some((e) => e.origin === 'public:carry')) throw new AppError('Dieses Jahr bekommt seine Eröffnung aus dem Vorjahr.')
  if (old.some((e) => e.journalNo !== null)) throw new AppError('Die Eröffnungsbilanz ist festgeschrieben.')
  for (const e of old) deleteEntry(b.db, b.clientId, e.id, b.userId)
  const entries = balances.filter((x) => x.amount).map((x): EntryInput => ({ date: fy.start, amount: Math.abs(x.amount), side: x.amount > 0 ? 'S' : 'H', account: requireAccount(b, x.account, ['asset', 'liability']), contra: b.profile.accounts.opening, text: 'Eröffnungsbilanz', phase: 'open' }))
  if (entries.length) post(b.db, b.clientId, entries, { userId: b.userId, origin: 'opening' })
}

/** Locks the year. What still has to be cleared stands in the checks. */
export function closeYear(b: Books, fy: FiscalYear): void {
  if (fy.status === 'closed') throw new AppError('Dieses Jahr ist schon abgeschlossen.')
  if (fy.end >= today()) throw new AppError(`Das Haushaltsjahr endet am ${formatDate(fy.end)}, abschließen können Sie es ab dem ${formatDate(addDays(fy.end, 1))}.`)
  const bad = checks(b, fy).filter((x) => x.state === 'error')
  if (bad.length) throw new AppError(`Vorher ist zu klären: ${bad.map((x) => x.label).join('; ')}.`)
  if (b.db.value("SELECT 1 FROM batches WHERE clientId = ? AND fiscalYearId = ? AND status = 'open' AND id IN (SELECT batchId FROM entries) LIMIT 1", [b.clientId, fy.id])) throw new AppError('Es gibt noch offene Stapel. Bitte schreiben Sie sie zuerst unter Buchen fest.')
  b.db.tx(() => {
    carryForward(b, fy)
    b.db.update('fiscalYears', fy.id, { status: 'closed' })
  })
}

type Allocation = { equalisation: number; general: number; lossCarried: number }
const reserveOf = (b: Books, fy: FiscalYear, account: string) => Math.max(0, -(balanceAmounts(b, fy).get(account) ?? 0))

/** Decision of the council on last year's result, booked in the year of the decision. */
export function useResult(b: Books, i: Allocation & { date: string }): void {
  const { accounts, reserves, resultRule } = b.profile
  const fy = requireYear(b, Number(i.date.slice(0, 4)))
  const left = waitingResult(b, fy)
  if (!left) throw new AppError('Es gibt kein Jahresergebnis zu verwenden. Tragen Sie zuerst die Salden vor.')
  if (i.equalisation + i.general + i.lossCarried !== left) throw new AppError(`Die Teile müssen zusammen ${formatEuro(left)} ergeben.`, 'equalisation')
  const parts = (['equalisation', 'general', 'lossCarried'] as const).map((key) => ({ key, account: key === 'general' ? accounts.generalReserve : accounts[key], amount: i[key] })).filter((p) => p.amount)
  // Ordinary and extraordinary result have a reserve each in some states: one may grow while the other shrinks.
  const split = resultRule.kind === 'waits' && resultRule.split
  if (!split && parts.some((p) => Math.sign(p.amount) !== Math.sign(left))) throw new AppError(left > 0 ? 'Ein Überschuss wird nur zugeführt.' : 'Ein Fehlbetrag wird nur entnommen.')
  for (const p of parts) if (p.key === 'equalisation' || (split && p.key === 'general')) {
    const reserve = reserveOf(b, fy, p.account)
    if (reserve + p.amount < 0) throw new AppError(`${reserves[p.key]}: Es sind nur ${formatEuro(reserve)} da.`, p.key)
  }
  bySelf(() => post(b.db, b.clientId, parts.map((p) => ({ date: i.date, amount: Math.abs(p.amount), side: p.amount > 0 ? 'S' as const : 'H' as const, account: accounts.result, contra: p.account, text: `Ergebnisverwendung, ${reserves[p.key]}`, origin: 'public:result' })), { userId: b.userId, origin: 'closing' }))
}
const waitingResult = (b: Books, fy: FiscalYear) => (b.profile.resultRule.kind === 'waits' ? -(balanceAmounts(b, fy).get(b.profile.accounts.result) ?? 0) : 0)

function suggestion(b: Books, fy: FiscalYear): Allocation {
  const { accounts, reserves, resultRule, rows } = b.profile
  const left = waitingResult(b, fy)
  const into = (amount: number, account: string) => (amount >= 0 ? amount : -Math.min(-amount, reserveOf(b, fy, account)))
  const split = resultRule.kind === 'waits' && resultRule.split
  const before = split ? fiscalYearOf(b, Number(fy.start.slice(0, 4)) - 1) : undefined
  const extra = before ? resultValues(b, booked(b, before))[rows.extraordinary!]! : 0
  const equalisation = reserves.equalisation ? into(left - extra, accounts.equalisation) : 0
  const general = split ? into(extra, accounts.generalReserve) : resultRule.kind === 'waits' && resultRule.carries ? 0 : left - equalisation
  return { equalisation, general, lossCarried: left - equalisation - general }
}

export const textNames = (b: Books) => ({ notes: 'Anhang', report: b.profile.texts.report, people: `Mitglieder der Verwaltungsleitung und ${b.profile.texts.councilOf}` })
export const texts = (b: Books, fy: FiscalYear): Record<string, string> => Object.fromEntries(b.db.all<{ key: string; text: string }>('SELECT key, text FROM publicTexts WHERE clientId = ? AND fiscalYearId = ?', [b.clientId, fy.id]).map((t) => [t.key, t.text]))

export const saveText = (b: Books, fy: FiscalYear, key: string, text: string) => b.db.run('INSERT INTO publicTexts (clientId, fiscalYearId, key, text) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET text = excluded.text', [b.clientId, fy.id, key, text.trim()])

export const closingApi = {
  closing: body('abschluss:read', { year: z.number().int() }, (c, i) => {
    const fy = requireYear(c, i.year)
    const sheet = balanceSheet(c, fy)
    const next = fiscalYearOf(c, i.year + 1)
    const carried = next ? openingAmounts(c, next) : null
    const openBatches = c.db.value<number>("SELECT COUNT(*) FROM batches WHERE clientId = ? AND fiscalYearId = ? AND status = 'open' AND id IN (SELECT batchId FROM entries)", [c.clientId, fy.id]) ?? 0
    const target = new Map(balanceAmounts(c, fy))
    for (const [nr, amount] of yearResult(c, fy, booked(c, fy)).target) target.set(nr, (target.get(nr) ?? 0) - amount)
    return {
      status: fy.status, checks: checks(c, fy), result: sheet.result, direct: c.profile.rows.direct ? sheet.direct : null, next: next ? { year: i.year + 1, carried: carried!.size > 0, current: carried!.size > 0 && [...target].every(([nr, n]) => (carried!.get(nr) ?? 0) === n) } : null,
      waiting: waitingResult(c, fy), settles: c.profile.resultRule.kind === 'direct', suggestion: suggestion(c, fy), openBatches, texts: texts(c, fy), textNames: textNames(c),
      lives: assets(c).filter((a) => a.lifeReason).map((a) => ({ name: a.name, months: a.months, reason: a.lifeReason! })),
    }
  }),
  saveText: body('abschluss:write', { year: z.number().int(), key: z.string().regex(/^(notes|report|people|loan:\d{4})$/), text: z.string().max(60_000) }, (c, i) => {
    saveText(c, requireYear(c, i.year), i.key, i.text)
    c.audit('update', 'publicText', null, { year: i.year, key: i.key })
    return true
  }),
  saveOpening: body('rewe:write', { year: z.number().int(), balances: z.array(z.object({ account: z.string(), amount: zCents })).max(400) }, (c, i) => {
    const fy = requireYear(c, i.year)
    c.db.tx(() => saveOpening(c, fy, i.balances))
    c.audit('save', 'publicOpening', fy.id)
    return true
  }),
  opening: body('rewe:read', { year: z.number().int() }, (c, i) => {
    const fy = requireYear(c, i.year)
    const carried = c.db.value("SELECT 1 FROM entries WHERE clientId = ? AND fiscalYearId = ? AND origin = 'public:carry' LIMIT 1", [c.clientId, fy.id]) !== null
    return { carried, balances: [...openingAmounts(c, fy)].map(([account, amount]) => ({ account, name: accountName(c, account), amount })).sort((x, y) => x.account.localeCompare(y.account)) }
  }),
  carryForward: body('abschluss:write', { year: z.number().int() }, (c, i) => {
    const done = c.db.tx(() => carryForward(c, requireYear(c, i.year)))
    c.audit('carryForward', 'publicYear', i.year, done)
    return done
  }),
  useResult: body('abschluss:write', { date: zDate, equalisation: zCents, general: zCents, lossCarried: zCents }, (c, i) => {
    requireOfficer(c, 'order')
    useResult(c, i)
    c.audit('useResult', 'publicYear', i.date, i)
    return true
  }),
  closeYear: body('abschluss:commit', { year: z.number().int() }, (c, i) => {
    const fy = requireYear(c, i.year)
    closeYear(c, fy)
    c.audit('close', 'fiscalYear', fy.id, { year: i.year })
    return true
  }),
}
