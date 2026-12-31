import { z } from 'zod'
import { daysInMonth } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { type Slip, sumLines } from '../../../core/payroll/slip.ts'
import type { AgreementKey, Tariff } from '../../../core/payroll/tariff.ts'
import { officialLaws, officialsRead } from '../../../core/payroll/officialData.ts'
import { agreement, funds, shippedTariffs, tariffsRead } from '../../../core/payroll/tariffData.ts'
import { pensionable } from '../../../core/payroll/tariffFund.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId, zMonth } from '../../module.ts'
import { effective } from './effective.ts'
import { fundNotice, requireFund, saveFundNotice } from './fundNotice.ts'
import { fundTitle, fundUse, linesTo, moveToFund, newFundId, removePensionFund, savePensionFund } from './pensionFunds.ts'
import { nameOf } from './run.ts'
import { employees, recalcFrom } from './service.ts'
import { payrollSettings, zPensionFund } from './settings.ts'
import { bonusPool, dropBonus, payBonus, saveBonusPool } from './tariffBonus.ts'
import { ownTariffs, type OwnTariff, peopleWith } from './tariffTables.ts'

const zYear = z.number().int().min(2020).max(2100)
const zGroup = z.string().trim().min(1, 'Gruppe fehlt').max(40)
const zMonths = z.array(z.number().int().min(1).max(480).nullable()).max(20)
const zAllowance = z.object({ name: z.string().trim().min(2, 'Name der Zulage fehlt').max(60), groups: z.array(zGroup).max(120).default([]), amount: zCents.min(0).nullable().default(null), percent: z.number().min(0).max(100).nullable().default(null) })
const zVersion = z.object({ from: zDate, to: zDate.nullable().default(null), hours: z.number().min(1).max(60).nullable().default(null), amounts: z.record(z.string(), z.array(zCents.min(0).max(100_000_00).nullable()).max(20)), allowances: z.array(zAllowance).max(30).default([]) })
const zTable = z.object({
  name: z.string().trim().min(2, 'Name der Tabelle fehlt').max(80), unit: z.enum(['month', 'hour']), groups: z.array(zGroup).min(1, 'Bitte mindestens eine Gruppe eintragen').max(120), steps: z.array(z.object({ groups: z.array(zGroup).optional(), months: zMonths })).max(20),
  stepFrom: z.enum(['month', 'next']), up: z.enum(['same', 'amount', 'first', 'keep']), timeUp: z.enum(['restart', 'keep']), versions: z.array(zVersion).min(1).max(60),
})

function checked(t: z.output<typeof zTable>): OwnTariff {
  if (new Set(t.groups).size !== t.groups.length) throw new AppError('Eine Gruppe steht zweimal in der Tabelle.', 'groups')
  const versions = [...t.versions].sort((a, b) => a.from.localeCompare(b.from))
  if (new Set(versions.map((v) => v.from)).size !== versions.length) throw new AppError('Zwei Fassungen gelten ab demselben Tag.', 'versions')
  for (const v of versions) {
    if (t.unit === 'month' && !v.hours) throw new AppError('Bitte die volle Wochenarbeitszeit eintragen.', 'hours')
    const empty = t.groups.find((g) => !v.amounts[g]?.some((a) => a))
    if (empty) throw new AppError(`Für die Gruppe ${empty} fehlt ein Betrag.`, 'amounts')
    for (const a of v.allowances) if ((a.amount === null) === (a.percent === null)) throw new AppError(`Zulage „${a.name}“: Bitte einen Betrag oder einen Prozentsatz eintragen.`, 'allowances')
  }
  return { ...t, versions: versions.map((v) => ({ ...v, amounts: Object.fromEntries(t.groups.map((g) => [g, v.amounts[g]!])) })) }
}

/** First day from which another pay may follow. */
function changedFrom(before: Tariff, after: OwnTariff): string {
  const rules = (t: OwnTariff) => JSON.stringify([t.unit, t.steps, t.stepFrom])
  const all = [...new Set([...before.versions, ...after.versions].map((v) => v.from))].sort()
  const text = (t: Pick<Tariff, 'versions'>, from: string) => {
    const v = t.versions.find((x) => x.from === from)
    return v ? JSON.stringify([v.hours, Object.entries(v.amounts).sort(), v.allowances]) : ''
  }
  return rules(before) === rules(after) ? (all.find((from) => text(before, from) !== text(after, from)) ?? '9999-12-31') : all[0]!
}

export function saveTariff(db: Db, clientId: number, id: number | null, data: OwnTariff, userId: number | null): number {
  return db.tx(() => {
    if (id === null) return db.insert('payTariffs', { clientId, data: JSON.stringify(data), createdAt: new Date().toISOString(), createdBy: userId })
    const before = ownTariffs(db, clientId).find((t) => t.id === `own:${id}`)
    if (!before) throw new AppError('Diese Tabelle gibt es nicht.', undefined, 404)
    const people = peopleWith(db, clientId, before.id)
    const gone = before.groups.find((g) => !data.groups.includes(g) && people.length && db.value(`SELECT id FROM employeeChanges WHERE clientId = ? AND json_extract(patch, '$.tariff.table') = ? AND json_extract(patch, '$.tariff.group') = ? LIMIT 1`, [clientId, before.id, g]))
    if (gone) throw new AppError(`In der Gruppe ${gone} sind Mitarbeiter eingruppiert. Sie lässt sich nicht löschen.`, 'groups')
    db.update('payTariffs', id, { data: JSON.stringify(data) })
    const from = changedFrom(before, data)
    for (const employeeId of people) recalcFrom(db, clientId, employeeId, from, 'Tariftabelle geändert')
    return id
  })
}

export interface FundRow {
  id: number
  number: number
  name: string
  svNumber: string | null
  from: string
  to: string
  months: number
  pensionable: Cents
  levy: Cents
  levyOwn: Cents
  capital: Cents
  capitalOwn: Cents
  restructuring: Cents
}
/** What a year brought one pension fund, by person. */
export function fundYear(db: Db, c: Client, year: number, fund: string): FundRow[] {
  const slips = effective(db, c.id, `${year}-01`, `${year}-12`)
  const usual = payrollSettings(c).publicPay.funds[0]?.id
  const payee = (s: Slip) => linesTo(s, fund, usual)
  return employees(db, c.id, { who: 'active', date: `${year}-12-31` }).flatMap((e) => {
    const own = [...(slips.get(e.id) ?? [])].filter(([, s]) => payee(s).length).sort(([a], [b]) => a.localeCompare(b))
    if (!own.length) return []
    const total = (test: RegExp) => own.reduce((n, [, s]) => n + sumLines(payee(s), (l) => test.test(l.nr)), 0)
    const last = own.at(-1)![0]
    return [{
      id: e.id, number: e.number, name: nameOf(e), svNumber: e.svNumber, from: own[0]![0] === e.start.slice(0, 7) ? e.start : `${own[0]![0]}-01`, to: e.end?.startsWith(last) ? e.end : `${last}-${daysInMonth(Number(last.slice(0, 4)), Number(last.slice(5)))}`, months: own.length,
      pensionable: own.reduce((n, [m, s]) => n + (payee(s)[0]!.payee!.fund?.pay ?? pensionable(s.lines, m)), 0), levy: total(/^514[02]$/), levyOwn: total(/^5141$/), capital: total(/^5130$/), capitalOwn: total(/^510[01]$/), restructuring: total(/^1460$/),
    }]
  })
}

const agreementKeys = ['vka', 'bund', 'tvl', 'tvaoed', 'tvaoed-pflege', 'tval-a', 'aerzte'] as const satisfies readonly AgreementKey[]
export const tariffApi = {
  tariffs: client('lohn:read', {}, (c) => ({
    own: ownTariffs(c.db, c.clientId).map((t) => ({ ...t, people: peopleWith(c.db, c.clientId, t.id).length })),
    shipped: shippedTariffs.map((t) => ({ ...t, people: peopleWith(c.db, c.clientId, t.id).length })),
    read: tariffsRead, state: c.client.state,
    agreements: agreementKeys.map((key) => ({ key, name: agreement(key).name, sources: agreement(key).sources })),
    funds: Object.entries(funds).map(([id, f]) => ({ id, name: f.name, rates: f.rates, flatMonth: f.flatMonth, sources: f.sources })),
  })),
  /** Laws on the pay of civil servants. */
  officials: client('lohn:read', {}, (c) => ({
    laws: officialLaws.map((l) => ({ ...l, people: peopleWith(c.db, c.clientId, l.id).length })), read: officialsRead, state: c.client.state,
  })),
  saveTariff: client('lohn:write', { id: zId.nullable().default(null), table: zTable }, (c, i) => {
    const id = saveTariff(c.db, c.clientId, i.id, checked(i.table), c.user.id)
    c.audit(i.id ? 'update' : 'create', 'payTariff', id, { name: i.table.name })
    return { id: `own:${id}` }
  }),
  removeTariff: client('lohn:write', { id: zId }, (c, i) => {
    const t = ownTariffs(c.db, c.clientId).find((x) => x.id === `own:${i.id}`)
    if (!t) throw new AppError('Diese Tabelle gibt es nicht.', undefined, 404)
    if (peopleWith(c.db, c.clientId, t.id).length) throw new AppError('Nach dieser Tabelle werden oder wurden Mitarbeiter bezahlt. Sie bleibt deshalb erhalten.')
    c.db.remove('payTariffs', i.id)
    c.audit('delete', 'payTariff', i.id, { name: t.name })
  }),

  /** What the reports for the public service show; both false for everybody else. */
  publicPay: client('lohn:read', {}, (c) => ({
    bonus: shippedTariffs.some((t) => t.agreement && agreement(t.agreement).lob > 0 && peopleWith(c.db, c.clientId, t.id).length > 0),
    /** Pension funds, the usual one first. */
    funds: payrollSettings(c.client).publicPay.funds.map((f) => ({ id: f.id, name: fundTitle(f), member: f.member, from: f.from, until: f.until })),
  })),
  /** The pension funds with their data, and what binds the client to them. */
  pensionFunds: client('lohn:read', {}, (c) => {
    const use = fundUse(c.db, c.client)
    return payrollSettings(c.client).publicPay.funds.map((f) => ({ ...f, title: fundTitle(f), ...use.get(f.id)! }))
  }),
  savePensionFund: client('lohn:write', { fund: zPensionFund.extend({ id: zPensionFund.shape.id.nullable() }) }, (c, i) => {
    const id = i.fund.id ?? newFundId(c.client)
    if (i.fund.id) requireFund(c.client, i.fund.id)
    savePensionFund(c.db, c.client, { ...i.fund, id })
    c.audit(i.fund.id ? 'update' : 'create', 'pensionFund', id, { name: i.fund.name || i.fund.kind })
    return { id }
  }),
  removePensionFund: client('lohn:write', { id: z.string().max(12) }, (c, i) => {
    removePensionFund(c.db, c.client, i.id)
    c.audit('delete', 'pensionFund', i.id)
  }),
  /** Everybody insured with one fund on a day changes to another one. */
  moveToFund: client('lohn:write', { from: z.string().max(12), to: z.string().max(12), day: zDate }, (c, i) => {
    const people = moveToFund(c.db, c.client, { ...i, userId: c.user.id })
    c.audit('move', 'pensionFund', i.from, { to: i.to, day: i.day, people: people.length })
    return { people: people.length }
  }),
  fundNotice: client('lohn:read', { year: zYear, fund: z.string().max(12) }, (c, i) => fundNotice(c.db, c.client, i.year, i.fund)),
  saveFundNotice: client('lohn:write', { fund: z.string().max(12), admission: z.string().trim().max(4), version: z.string().trim().max(4), file: z.number().int().min(1).max(9999), numbers: z.record(z.string().regex(/^\d+$/), z.string().trim().max(14)) }, (c, { fund, admission, version, file, numbers }) => {
    requireFund(c.client, fund)
    saveFundNotice(c.db, c.client, fund, { admission, version, file, numbers: Object.fromEntries(Object.entries(numbers).filter(([, n]) => n)) })
    c.audit('update', 'payFundNotice', fund)
  }),
  bonusPool: client('lohn:read', { year: zYear }, (c, i) => bonusPool(c.db, c.client, i.year)),
  saveBonusPool: client('lohn:write', { year: zYear, percent: z.number().min(0).max(20), base: zCents.min(0).nullable(), carry: zCents.min(0).nullable(), mode: z.enum(['share', 'flat']), ratings: z.record(z.string().regex(/^\d+$/), z.number().min(0).max(1000)) }, (c, { year, ...pool }) => {
    saveBonusPool(c.db, c.clientId, year, pool)
    c.audit('update', 'payBonusPool', year)
  }),
  payBonus: client('lohn:write', { year: zYear, month: zMonth }, (c, i) => {
    const people = payBonus(c.db, c.client, i.year, i.month, c.user.id)
    c.audit('pay', 'payBonusPool', i.year, { month: i.month, people })
    return { people }
  }),
  dropBonus: client('lohn:write', { year: zYear }, (c, i) => {
    dropBonus(c.db, c.clientId, i.year)
    c.audit('drop', 'payBonusPool', i.year)
  }),
  fundYear: client('lohn:read', { year: zYear, fund: z.string().max(12) }, (c, i) => fundYear(c.db, c.client, i.year, requireFund(c.client, i.fund).id)),
}
