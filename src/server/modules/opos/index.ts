import { z } from 'zod'
import { addDays, isDate, today } from '../../../core/dates.ts'
import { baseRateAt, baseRateUntil } from '../../../core/opos/interest.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { mailReady } from '../../mail.ts'
import { AppError, client, type Client, defineModule, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { xlsx, xlsxMime } from '../../xlsx.ts'
import { fiscalYear, fiscalYears, saveClientSetting } from '../clients/index.ts'
import type { Partner } from '../ledger/service.ts'
import { accountDetail, itemMatches, overview, pendingTax, reconcile } from './accounts.ts'
import { allowances, bookAllowances, saveAllowance } from './allowance.ts'
import { answerConfirmation, confirmationLetters, confirmationListPdf, confirmations, confirmationSheets, createConfirmations, remindConfirmations, removeConfirmation, uploadAnswer } from './confirmations.ts'
import { addOpening, clear, differenceEntries, net, nettingPairs, unclear } from './clearing.ts'
import { oposDemo } from './demo.ts'
import { cancelRun, preview, run, runs } from './dunning.ts'
import { direction, type ItemRow, rebuild, settingsOf } from './engine.ts'
import { cancelInterest, createInterest, interestClaims, interestPreview, interestStatements } from './interest.ts'
import { confirmationPdf, nettingPdf } from './letters.ts'
import { handover, handoverCsv, handoverPdf, listPdf, listSheets, kindNames, type ListQuery } from './lists.ts'
import { mergePdfs } from './mergepdf.ts'
import { createRun, letterPreview, runFileName, runPdf, sendRun } from './runs.ts'
import { oposSchema } from './schema.ts'
import { items, setCreditLimit } from './service.ts'

const zKind = z.enum(['customer', 'supplier'])
const zAccount = z.string().regex(/^\d{4,9}$/, 'Kontonummer')
const zTax = z.enum(Object.keys(vatRules) as [VatCode]).nullable().optional()
const zClear = {
  account: zAccount,
  ids: z.array(zId).min(1).max(500),
  date: zDate,
  difference: z.enum(['open', 'discount', 'giveUp', 'interest']),
  taxCode: zTax,
  contra: zAccount.optional(),
  text: z.string().trim().max(60).optional(),
}
const zLevel = z.object({ title: z.string().trim().min(2).max(60), text: z.string().trim().min(5).max(3000), days: z.number().int().min(0).max(365), payWithin: z.number().int().min(0).max(90), fee: zCents.nonnegative().max(100_00), interest: z.boolean() })
const zSettings = z.object({
  termDays: z.number().int().min(0).max(365), levels: z.tuple([zLevel, zLevel, zLevel]), interestFrom: z.enum(['law', 'due']), flatFeeLevel: z.number().int().min(0).max(3), minAmount: zCents.nonnegative(), generalPercent: z.number().min(0).max(20),
})

const zInterest = { date: zDate, until: zDate, payUntil: zDate, flatFee: z.boolean() }

const ownItem = (c: { db: Db; clientId: number }, id: number): ItemRow => {
  const item = c.db.one<ItemRow>('SELECT * FROM opItems WHERE id = ? AND clientId = ?', [id, c.clientId])
  if (!item) throw new AppError('Diesen Posten gibt es nicht.', undefined, 404)
  return item
}

const dateParam = (c: RouteCtx, name: string, fallback = today()): string => {
  const value = c.url.searchParams.get(name) ?? fallback
  if (!isDate(value)) throw new AppError('Das Datum stimmt nicht.', name)
  return value
}
const idsParam = (c: RouteCtx, name: string): number[] => (c.url.searchParams.get(name) ?? '').split(',').filter(Boolean).map(Number).filter(Number.isInteger)
const kindParam = (c: RouteCtx) => (c.url.searchParams.get('kind') === 'supplier' ? 'supplier' : 'customer')
const listQuery = (c: RouteCtx): ListQuery => ({ kind: kindParam(c), asOf: dateParam(c, 'asOf'), form: c.url.searchParams.get('form') === 'balances' ? 'balances' : 'items' })
const listName = (own: Client, q: ListQuery, ending: string) => `${q.form === 'items' ? 'OPOS-Liste' : 'Saldenliste'} ${kindNames[q.kind]} ${own.number} ${q.asOf}.${ending}`
const partnerAt = (c: RouteCtx, clientId: number, account: string | null): Partner => {
  const partner = c.db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [clientId, account])
  if (!partner) throw new AppError('Diesen Debitor oder Kreditor gibt es nicht.', undefined, 404)
  return partner
}
const pdf = (bytes: Uint8Array, name: string) => fileResponse(bytes, name, 'application/pdf', true)

export default defineModule({
  migrations: oposSchema,
  api: {
    overview: client('rewe:read', { kind: zKind, asOf: zDate.optional() }, (c, i) => overview(c.db, c.clientId, i.kind, i.asOf ?? today())),
    items: client('rewe:read', { kind: zKind.optional(), account: zAccount.optional(), asOf: zDate.optional() }, (c, i) => items(c.db, c.clientId, i)),
    account: client('rewe:read', { account: zAccount, asOf: zDate.optional() }, (c, i) => accountDetail(c.db, c.client, i.account, i.asOf ?? today())),
    matches: client('rewe:read', { itemId: zId }, (c, i) => itemMatches(c.db, c.clientId, ownItem(c, i.itemId).id)),
    reconcile: client('rewe:read', { kind: zKind, asOf: zDate.optional() }, (c, i) => ({ ...reconcile(c.db, c.client, i.kind, i.asOf ?? today()), tax: i.kind === 'customer' ? pendingTax(c.db, c.client, i.asOf ?? today()) : null })),
    rebuild: client('rewe:write', {}, (c) => {
      const result = rebuild(c.db, c.client)
      c.audit('rebuild', 'openItems', null, result)
      return result
    }),

    /** What a clearing would book for the difference. */
    clearPreview: client('rewe:read', zClear, (c, i) => {
      const partner = c.db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [c.clientId, i.account])
      if (!partner) throw new AppError('Diesen Debitor oder Kreditor gibt es nicht.', undefined, 404)
      const list = i.ids.map((id) => ownItem(c, id)).filter((x) => x.account === i.account)
      const owed = list.reduce((n, x) => n + x.rest, 0) * direction(partner.kind)
      return { owed, entries: differenceEntries(c.db, c.client, partner, list, owed, i) }
    }),
    clear: client('rewe:write', zClear, (c, i) => {
      const result = clear(c.db, c.client, i, c.user.id)
      c.audit('clear', 'openItems', result.clearingId, i)
      return result
    }),
    unclear: client('rewe:write', { matchId: zId }, (c, i) => {
      unclear(c.db, c.client, i.matchId, c.user.id)
      c.audit('unclear', 'openItems', i.matchId)
      return true
    }),
    nettingPairs: client('rewe:read', {}, (c) => nettingPairs(c.db, c.clientId)),
    net: client('rewe:write', { customer: zAccount, supplier: zAccount, amount: zCents.positive(), date: zDate }, (c, i) => {
      const result = net(c.db, c.client, i, c.user.id)
      c.audit('net', 'openItems', result.clearingId, i)
      return result
    }),
    addOpening: client('rewe:write', { account: zAccount, doc1: z.string().trim().max(36).nullable(), date: zDate, dueDate: zDate.nullable(), amount: zCents.positive(), credit: z.boolean(), taxCode: z.enum(['UST19', 'UST7']).nullable() }, (c, i) => {
      const first = fiscalYears(c.db, c.clientId).at(-1)
      if (!first) throw new AppError('Es ist noch kein Wirtschaftsjahr angelegt.')
      return { entryId: addOpening(c.db, c.client, first.start, i, c.user.id) }
    }),
    saveItem: client('bank:write', { id: zId, deferredTo: zDate.nullable().optional(), dunningBlocked: z.boolean().optional(), dunningLevel: z.number().int().min(0).max(3).optional(), note: z.string().trim().max(500).nullable().optional() }, (c, { id, ...change }) => {
      const before = ownItem(c, id)
      c.db.update('opItems', id, change)
      c.audit('update', 'openItem', id, { before: Object.fromEntries(Object.keys(change).map((k) => [k, before[k as keyof ItemRow]])), after: change })
      return true
    }),
    savePartner: client('bank:write', { account: zAccount, creditLimit: zCents.nonnegative().nullable().optional(), consumer: z.boolean().nullable().optional(), dunningBlocked: z.boolean().optional() }, (c, { account, dunningBlocked, ...i }) => {
      const partnerId = c.db.value<number>('SELECT id FROM partners WHERE clientId = ? AND account = ?', [c.clientId, account])
      if (!partnerId) throw new AppError('Diesen Debitor oder Kreditor gibt es nicht.', undefined, 404)
      if (i.creditLimit !== undefined) setCreditLimit(c.db, c.clientId, account, i.creditLimit)
      if (i.consumer !== undefined) c.db.run('INSERT INTO opPartners (clientId, account, consumer) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET consumer = excluded.consumer', [c.clientId, account, i.consumer])
      if (dunningBlocked !== undefined) c.db.update('partners', partnerId, { dunningBlocked })
      c.audit('update', 'partnerTerms', partnerId, { ...i, dunningBlocked })
      return true
    }),

    settings: client('rewe:read', {}, (c) => ({ settings: settingsOf(c.client), mailReady: mailReady(c.db), baseRate: baseRateAt(today()), baseRateUntil })),
    saveSettings: client('bank:write', { settings: zSettings.partial() }, (c, i) => {
      saveClientSetting(c.db, c.clientId, 'opos', { ...settingsOf(c.client), ...i.settings })
      c.audit('setting', 'client', c.clientId, { opos: i.settings })
      return true
    }),
    dunningPreview: client('rewe:read', { date: zDate, without: z.array(zId).max(2000).default([]) }, (c, i) => preview(c.db, c.client, i.date, i.without)),
    createRun: client('bank:write', { date: zDate, accounts: z.array(zAccount).min(1).max(2000), without: z.array(zId).max(2000).default([]) }, async (c, i) => {
      const id = await createRun(c.db, c.client, i, c.user.id)
      c.audit('create', 'dunningRun', id, i)
      return { id, letters: run(c.db, c.clientId, id).letters }
    }),
    runs: client('rewe:read', {}, (c) => runs(c.db, c.clientId)),
    run: client('rewe:read', { id: zId }, (c, i) => run(c.db, c.clientId, i.id)),
    cancelRun: client('bank:write', { id: zId }, (c, i) => {
      cancelRun(c.db, c.clientId, i.id, c.user.id)
      c.audit('cancel', 'dunningRun', i.id)
      return true
    }),
    sendRun: client('bank:write', { id: zId, letterIds: z.array(zId).min(1).max(2000) }, async (c, i) => {
      const result = await sendRun(c.db, c.client, i.id, i.letterIds)
      c.audit('send', 'dunningRun', i.id, result)
      return result
    }),
    /** Marks claims as handed over, so that they are no longer dunned; null takes them back. */
    handover: client('bank:write', { ids: z.array(zId).min(1).max(500), date: zDate.nullable() }, (c, i) => {
      for (const id of i.ids) c.db.update('opItems', ownItem(c, id).id, { collectionAt: i.date })
      c.audit(i.date ? 'handover' : 'handback', 'openItems', null, i)
      return true
    }),

    interestClaims: client('rewe:read', { until: zDate, flatFee: z.boolean() }, (c, i) => interestClaims(c.db, c.client, i.until, i.flatFee)),
    interestStatements: client('rewe:read', {}, (c) => interestStatements(c.db, c.clientId)),
    createInterest: client('rewe:write', { ...zInterest, accounts: z.array(zAccount).min(1).max(2000) }, async (c, i) => {
      const ids = await createInterest(c.db, c.client, i, c.user.id)
      c.audit('create', 'interestStatement', null, { ...i, ids })
      return { ids }
    }),
    cancelInterest: client('rewe:write', { id: zId }, (c, i) => {
      cancelInterest(c.db, c.client, i.id, c.user.id)
      c.audit('cancel', 'interestStatement', i.id)
      return true
    }),

    confirmations: client('rewe:read', {}, (c) => confirmations(c.db, c.clientId)),
    createConfirmations: client('rewe:write', { kind: zKind, accounts: z.array(zAccount).max(5000), asOf: zDate, replyBy: zDate }, async (c, i) => {
      const result = await createConfirmations(c.db, c.client, i, c.user.id)
      c.audit('create', 'balanceConfirmation', null, { ...i, ids: result.ids })
      return result
    }),
    remindConfirmations: client('rewe:write', { ids: z.array(zId).min(1).max(5000), replyBy: zDate }, async (c, i) => {
      const letters = await remindConfirmations(c.db, c.client, i, c.user.id)
      c.audit('remind', 'balanceConfirmation', null, i)
      return { letters }
    }),
    answerConfirmation: client('rewe:write', { id: zId, answeredAt: zDate.nullable(), theirBalance: zCents.nullable(), note: z.string().trim().max(500).nullable(), resolved: z.boolean() }, (c, { id, ...i }) => {
      answerConfirmation(c.db, c.clientId, id, i)
      c.audit('answer', 'balanceConfirmation', id, i)
      return true
    }),
    removeConfirmation: client('rewe:write', { id: zId }, (c, i) => {
      removeConfirmation(c.db, c.clientId, i.id)
      c.audit('remove', 'balanceConfirmation', i.id)
      return true
    }),

    allowances: client('abschluss:read', { fiscalYearId: zId }, (c, i) => allowances(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))),
    saveAllowances: client('abschluss:write', { fiscalYearId: zId, rows: z.array(z.object({ id: zId, percent: z.number().min(0).max(100), reason: z.string().trim().max(200).nullable().optional() })).max(2000).default([]), generalPercent: z.number().min(0).max(20).optional() }, (c, i) => {
      const year = fiscalYear(c.db, c.clientId, i.fiscalYearId)
      if (i.generalPercent !== undefined) saveClientSetting(c.db, c.clientId, 'opos', { ...settingsOf(c.client), generalPercent: i.generalPercent })
      for (const row of i.rows) saveAllowance(c.db, c.clientId, year.id, ownItem(c, row.id).id, row.percent, row.reason ?? null)
      return true
    }),
    bookAllowances: client('abschluss:write', { fiscalYearId: zId, book: z.enum(['all', 'hgb']).default('all') }, (c, i) => {
      const ids = bookAllowances(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.book, c.user.id)
      c.audit('book', 'allowances', i.fiscalYearId, { ids })
      return { ids }
    }),
  },
  routes: {
    'GET /opos/:clientId/list.pdf': async (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const q = listQuery(c)
      return pdf(await listPdf(c.db, own, q), listName(own, q, 'pdf'))
    },
    'GET /opos/:clientId/list.xlsx': (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const q = listQuery(c)
      return fileResponse(xlsx(listSheets(c.db, own, q)), listName(own, q, 'xlsx'), xlsxMime)
    },
    'GET /opos/:clientId/confirmations.pdf': async (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const asOf = dateParam(c, 'asOf')
      const replyBy = dateParam(c, 'replyBy', addDays(today(), 14))
      const chosen = (c.url.searchParams.get('accounts') ?? '').split(',').filter(Boolean)
      const groups = Map.groupBy(items(c.db, own.id, { kind: chosen.length ? undefined : kindParam(c), asOf }), (i) => i.account)
      const accounts = chosen.length ? chosen : [...groups.keys()]
      if (accounts.length === 0) throw new AppError('An diesem Tag ist nichts offen.')
      return pdf(mergePdfs(await Promise.all(accounts.map((account) => confirmationPdf(c.db, own, partnerAt(c, own.id, account), groups.get(account) ?? [], asOf, replyBy)))), `Saldenbestätigungen ${asOf}.pdf`)
    },
    'GET /opos/:clientId/confirmation-letters.pdf': (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      return pdf(confirmationLetters(c.db, own.id, idsParam(c, 'ids')), 'Saldenbestätigungen.pdf')
    },
    'GET /opos/:clientId/confirmation-list.pdf': async (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const asOf = dateParam(c, 'asOf')
      return pdf(await confirmationListPdf(c.db, own, asOf), `Liste Saldenbestätigungen ${asOf}.pdf`)
    },
    'GET /opos/:clientId/confirmation-list.xlsx': (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const asOf = dateParam(c, 'asOf')
      return fileResponse(xlsx(confirmationSheets(c.db, own, asOf)), `Liste Saldenbestätigungen ${asOf}.xlsx`, xlsxMime)
    },
    'POST /opos/:clientId/confirmations/:id/answer': uploadAnswer,
    'GET /opos/:clientId/interest.pdf': async (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const input = { date: dateParam(c, 'date'), until: dateParam(c, 'until'), payUntil: dateParam(c, 'payUntil'), flatFee: c.url.searchParams.get('flatFee') === '1' }
      return pdf(await interestPreview(c.db, own, c.url.searchParams.get('account') ?? '', input), 'Zinsabrechnung Entwurf.pdf')
    },
    'GET /opos/:clientId/netting.pdf': async (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const p = c.url.searchParams
      return pdf(await nettingPdf(c.db, own, partnerAt(c, own.id, p.get('customer')), partnerAt(c, own.id, p.get('supplier')), Number(p.get('amount')), dateParam(c, 'date')), 'Verrechnung.pdf')
    },
    'GET /opos/:clientId/letter.pdf': async (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      return pdf(await letterPreview(c.db, own, c.url.searchParams.get('account') ?? '', dateParam(c, 'date'), idsParam(c, 'without')), 'Mahnung Vorschau.pdf')
    },
    'GET /opos/:clientId/runs/:id/letters.pdf': (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      return pdf(runPdf(c.db, own.id, Number(c.params.id)), runFileName(run(c.db, own.id, Number(c.params.id)).date))
    },
    'GET /opos/:clientId/handover.pdf': async (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const asOf = dateParam(c, 'asOf')
      return pdf(await handoverPdf(c.db, own, handover(c.db, own, idsParam(c, 'ids'), asOf), asOf), `Übergabe ${asOf}.pdf`)
    },
    'GET /opos/:clientId/handover.csv': (c) => {
      const own = c.requireClient(Number(c.params.clientId), 'rewe:read')
      const asOf = dateParam(c, 'asOf')
      return fileResponse(handoverCsv(handover(c.db, own, idsParam(c, 'ids'), asOf), asOf), `Übergabe ${asOf}.csv`, 'text/csv; charset=utf-8')
    },
  },
  demo: oposDemo,
})
