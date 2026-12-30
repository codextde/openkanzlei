import { z } from 'zod'
import { trades } from '../../../../core/closing/ownGoods.ts'
import { today } from '../../../../core/dates.ts'
import { AppError, zCents, zId } from '../../../module.ts'
import { ensureRates } from '../../booking/fx.ts'
import { getChart } from '../../ledger/chart.ts'
import { accountScales, type InterestInput } from '../helpers/accountInterest.ts'
import { closingAccount } from '../helpers/accounts.ts'
import { type CurrencyInput, currencyLines } from '../helpers/currency.ts'
import { deferralHints, deferrals, saveDeferral, zDeferral } from '../helpers/deferrals.ts'
import { scopeOf, saveWorkInput } from '../helpers/frame.ts'
import { bookAll, bookHelper, helperInput, type HelperKey, helperKeys, helperOverview, helpers, helperView } from '../helpers/index.ts'
import { provisionKinds, provisionLines, saveProvision, zProvision, zProvisionYear } from '../helpers/provisions.ts'
import { stockKinds } from '../helpers/stock.ts'
import { liabilitySchedule, saveTermInput, termInput } from '../schedules.ts'
import { fullName, shareholders } from '../shareholders.ts'
import { statementOf } from '../workbench.ts'
import { inYear, openYear } from './kit.ts'

const zHelper = z.enum(helperKeys as [HelperKey, ...HelperKey[]])

export const entriesApi = {
  helpers: inYear('abschluss:read', {}, ({ db, client, fy }) => helperOverview(db, client, fy)),
  helper: inYear('abschluss:read', { key: zHelper }, ({ db, client, fy }, i) => helperView(db, client, fy, i.key)),
  saveHelper: openYear('abschluss:write', { key: zHelper, input: z.record(z.string(), z.unknown()) }, ({ db, fy, user, client }, i) => {
    const parsed = helpers[i.key].input.safeParse(i.input)
    if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? 'Die Eingabe passt nicht.')
    saveWorkInput(db, fy, i.key, parsed.data, user.id)
    return helperView(db, client, fy, i.key).state
  }),
  bookHelper: openYear('abschluss:write', { key: zHelper }, ({ db, client, fy, user }, i) => ({ changes: bookHelper(db, client, fy, i.key, user.id) })),
  bookAll: openYear('abschluss:write', {}, ({ db, client, fy, user }) => ({ changes: bookAll(db, client, fy, user.id) })),

  deferrals: inYear('abschluss:read', {}, ({ db, client, fy }) => ({ list: deferrals(db, fy), hints: fy.status === 'open' ? deferralHints(scopeOf(db, client, fy)) : [] })),
  saveDeferral: openYear('abschluss:write', { id: zId.optional(), item: zDeferral }, ({ db, clientId, client }, i) => {
    if (!getChart(db, client).get(i.item.account)) throw new AppError(`Das Konto ${i.item.account} gibt es nicht.`, 'account')
    if (i.item.entryId && !db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [i.item.entryId, clientId])) throw new AppError('Diese Buchung gibt es nicht.')
    return saveDeferral(db, clientId, i.item, i.id)
  }),
  removeDeferral: openYear('abschluss:write', { id: zId }, ({ db, clientId, fy }, i) => {
    const row = db.one<{ booked: string }>('SELECT booked FROM closingDeferrals WHERE id = ? AND clientId = ?', [i.id, clientId])
    if (!row) throw new AppError('Diese Abgrenzung gibt es nicht.')
    if (row.booked < fy.start) throw new AppError('Die Abgrenzung stammt aus einem früheren Jahr. Sie löst sich von selbst auf.')
    db.remove('closingDeferrals', i.id)
    return true
  }),

  provisions: inYear('abschluss:read', {}, ({ db, client, fy }) => {
    const chart = getChart(db, client)
    return {
      list: provisionLines(db, fy),
      kinds: Object.entries(provisionKinds).map(([key, k]) => ({ key, label: k.label, account: closingAccount(client, chart, k.account), expenseAccount: closingAccount(client, chart, k.expense), yearly: k.yearly, taxRule: k.taxRule })),
    }
  }),
  saveProvision: openYear('abschluss:write', { id: zId.optional(), item: zProvision, year: zProvisionYear }, ({ db, fy, client }, i) => {
    const chart = getChart(db, client)
    for (const field of ['account', 'expenseAccount'] as const) if (!chart.get(i.item[field])) throw new AppError(`Das Konto ${i.item[field]} gibt es nicht.`, field)
    return saveProvision(db, fy, i.item, i.year, i.id)
  }),
  removeProvision: openYear('abschluss:write', { id: zId }, ({ db, clientId, fy }, i) => {
    if (!db.value('SELECT id FROM closingProvisions WHERE id = ? AND clientId = ?', [i.id, clientId])) throw new AppError('Diese Rückstellung gibt es nicht.')
    if (db.value('SELECT 1 FROM closingProvisionYears WHERE provisionId = ? AND fiscalYearId <> ?', [i.id, fy.id])) throw new AppError('Die Rückstellung gibt es auch in anderen Jahren. Bitte hier den Bedarf auf null setzen.')
    db.remove('closingProvisions', i.id)
    return true
  }),
  currencies: inYear('abschluss:read', {}, ({ db, client, fy }) => currencyLines(scopeOf(db, client, fy), helperInput(db, fy, 'currency') as CurrencyInput)),
  /** Asks the ECB for the rates of the closing day, or of today while that lies ahead. */
  loadRates: inYear('abschluss:write', {}, async ({ db, client, fy }) => {
    const read = () => currencyLines(scopeOf(db, client, fy), {}).rates
    await ensureRates(db, read().map((r) => r.currency), fy.end < today() ? fy.end : today())
    const missing = read().filter((r) => r.rate === null).map((r) => r.currency)
    if (missing.length) throw new AppError(`Für ${missing.join(', ')} ist kein Kurs der EZB da. Bitte den Kurs von Hand eintragen.`)
    return true
  }),
  trades: inYear('abschluss:read', {}, () => trades),
  /** Zinsstaffel of the accounts on the list, and the accounts of the owners that are not on it. */
  accountScales: inYear('abschluss:read', {}, ({ db, client, clientId, fy }) => {
    const s = scopeOf(db, client, fy)
    const list = accountScales(s, helperInput(db, fy, 'accountInterest') as InterestInput)
    const own = shareholders(db, clientId, fy.end).flatMap((p) => [p.loanAccount, ...p.privateAccounts].filter((nr): nr is string => Boolean(nr)).map((account) => ({ account, name: s.chart.get(account)?.name ?? account, person: fullName(p) })))
    return { list, more: own.filter((o) => !list.some((x) => x.account === o.account)) }
  }),
  stockKinds: inYear('abschluss:read', {}, () => stockKinds),

  liabilities: inYear('abschluss:read', {}, ({ db, client, fy }) => liabilitySchedule(db, client, fy, statementOf(db, fy))),
  saveLiability: openYear('abschluss:write', { account: z.string().max(9), terms: z.object({ from1To5: zCents, over5: zCents, secured: zCents, security: z.string().trim().max(200) }).nullable() }, ({ db, fy }, i) => {
    const { [i.account]: _, ...rest } = termInput(db, fy)
    saveTermInput(db, fy, i.terms ? { ...rest, [i.account]: i.terms } : rest)
    return true
  }),
}
