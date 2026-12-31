import { z } from 'zod'
import { isBic, isIban } from '../../../core/checks.ts'
import { today, year as yearOf } from '../../../core/dates.ts'
import { vatForm } from '../../../core/vat/form.ts'
import { ossCountries, ossRates, type OssScheme, ossSchemes, smallNoImport } from '../../../core/vat/oss.ts'
import { isPeriod, parsePeriod, periodLabel, periodRange } from '../../../core/vat/periods.ts'
import { getClient, visibleClients } from '../../access.ts'
import { admin, AppError, client, type ClientCtx, defineModule, fileResponse, firm, type RouteCtx, zCents, zDate, zId, zMonth } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { saveClientSetting } from '../clients/index.ts'
import { onFilingSent } from '../elster/service.ts'
import { finishDeadline } from '../practice/service.ts'
import { requireStaff } from '../portal/service.ts'
import { getSetting, setSetting } from '../system/settings.ts'
import { annualFields, annualView, prepareAnnual } from './annual.ts'
import { vatDemo, vatDemoLast } from './demo.ts'
import { officeBank, returnFiled } from './filed.ts'
import { ossAdvances } from './ossAdvances.ts'
import { bookOssTax, ossFile, ossFiled, ossOld, ossPeriod, ossSmall, ossYear } from './oss.ts'
import { dueReturns, nextYear, noteAllDeadlines, openReturns, smallBusiness } from './overview.ts'
import { annualPdf, confirmationsPdf } from './pdf.ts'
import { changesSince, dropReturn, prepareExtension, prepareReturn, prepareSpecialPrepayment, specialPrepaymentOf, vatYear } from './returns.ts'
import { vatSchema } from './schema.ts'
import { type CheckRhythm, euRegistration, isSmall, joinedNames, lineEntries, ossFiledPeriods, returnsOf, seesBooks, startedPeriods, vatDue, vatFiler, vatOf, vatRhythmOf, vatSettings } from './service.ts'
import { adjustAssets, bookAdjustment, bookSplit, removeAsset, saveAsset, setUse, splitView, undoAdjustment } from './split.ts'
import { firmVatIds, queueFirm, queueVatIds, replan, runVatIds, stopVatIds, vatIdView, workVatIds } from './vatidRun.ts'
import { checkVatId, vatIdChecks } from './vatids.ts'
import { prepareZm, zmBulkFile, zmDetail, zmFile, zmMustBeMonthly, zmYear } from './zm.ts'

onFilingSent((db, filing) => returnFiled(db, filing, db.value<number>('SELECT sentBy FROM filings WHERE id = ?', [filing.id])))

const zPeriod = z.string().refine(isPeriod, 'Zeitraum fehlt')
const zYear = z.number().int().min(2015).max(2100)
const zRhythm = z.enum(['off', 'month', 'quarter', 'year'] satisfies CheckRhythm[])
const zScheme = z.enum(Object.keys(ossSchemes) as [OssScheme]).default('eu')
const zWhich = z.enum(['open', 'all'])
const zFlags = z
  .object({ '22': z.literal('1'), '26': z.literal('1'), '29': z.literal('1'), '500': z.enum(['1', '2', '3', '4']), '500_Begruendung': z.string().trim().min(1).max(180), '70': z.string().regex(/^\d\d\.\d\d\.\d{4}$/) })
  .partial()

/** Preparing and booking is the firm's work, whatever rights a client's person has. */
const staff = (c: ClientCtx) => requireStaff(c.user)
const filerName = (c: ClientCtx): string | null => {
  const filer = vatFiler(c.db, c.client)
  return filer && (c.can('stammdaten:read', filer.id) ? filer.name : 'der Gemeinde')
}
const routeClient = (c: RouteCtx) => c.requireClient(Number(c.params.clientId), 'steuern:read')
const routePeriod = (c: RouteCtx) => {
  const period = c.params.period ?? ''
  if (!isPeriod(period)) throw new AppError('Diesen Zeitraum gibt es nicht.', undefined, 404)
  return period
}

export default defineModule({
  migrations: vatSchema,
  api: {
    /** Periods of a year with their state, and what goes with the year. */
    year: client('steuern:read', { year: zYear }, (c, i) => ({
      rhythm: vatRhythmOf(c.client, i.year), periods: vatYear(c.db, c.client, i.year),
      // The one for the next year is made as soon as this year is known.
      special: [i.year, ...(today() >= `${i.year}-12-01` ? [i.year + 1] : [])].flatMap((year) => specialPrepaymentOf(c.db, c.client, year) ?? []),
      extension: { on: Boolean(c.client.vatExtension), applied: returnsOf(c.db, c.clientId, 'dfv', '%').at(-1) ?? null },
      next: vatRhythmOf(c.client, i.year) ? nextYear(c.db, c.client, i.year) : null,
      /** The books of a business go into the return of its municipality, and that return says which books it holds. */
      filer: filerName(c), joined: joinedNames(c.db, c.client, seesBooks(c)),
      small: c.client.vatMethod === 'none' && c.client.legalForm !== 'privat' && c.client.legalForm !== 'kommune' && !vatFiler(c.db, c.client) ? smallBusiness(c.db, c.client, i.year) : null,
    })),
    /** The advance return of a period in the order of the form. */
    period: client('steuern:read', { period: zPeriod }, (c, i) => {
      const { year } = parsePeriod(i.period)
      const form = vatForm(year)
      return { period: i.period, ...periodRange(i.period), due: vatDue(c.client, i.period), fields: form.fields.filter((f) => f.type !== 'flag'), formYear: form.year, figures: vatOf(c.db, c.client, i.period), changes: changesSince(c.db, c.client, i.period), versions: returnsOf(c.db, c.clientId, 'ustva', i.period).map(({ figures: _, ...rest }) => rest) }
    }),
    entries: client('steuern:read', { period: zPeriod, kz: z.string().max(4) }, (c, i) => (c.can('rewe:read') ? lineEntries(c.db, c.client, i.period, i.kz, seesBooks(c)) : [])),
    prepare: client('steuern:write', { period: zPeriod, flags: zFlags.default({}), inputReduction: zCents.nonnegative().optional() }, (c, i) => {
      staff(c)
      const result = prepareReturn(c.db, c.client, i.period, { flags: Object.keys(i.flags).length ? i.flags : undefined, inputReduction: i.inputReduction }, c.user.id)
      c.audit('prepare', 'vatReturn', result.returnId, { period: i.period })
      return result
    }),
    drop: client('steuern:write', { kind: z.enum(['ustva', 'sva', 'dfv', 'zm', 'ust']), period: zPeriod }, (c, i) => {
      staff(c)
      dropReturn(c.db, c.client, i.kind, i.period)
      return true
    }),
    prepareSpecial: client('steuern:write', { year: zYear, amount: zCents.nonnegative(), flags: zFlags.pick({ '26': true }).default({}) }, (c, i) => {
      staff(c)
      return { filingId: prepareSpecialPrepayment(c.db, c.client, i.year, i.amount, i.flags as Record<string, string>, c.user.id) }
    }),
    prepareExtension: client('steuern:write', { year: zYear }, (c, i) => {
      staff(c)
      return { filingId: prepareExtension(c.db, c.client, i.year, c.user.id) }
    }),

    settings: client('steuern:read', {}, (c) => ({ ...vatSettings(c.client), office: c.client.taxOffice, bank: officeBank(c.db, c.client.taxOffice), zmMustBeMonthly: c.client.vatMethod !== 'none' && zmMustBeMonthly(c.db, c.client) })),
    saveSettings: client('steuern:write', { pay: z.enum(['mandate', 'transfer']), zm: z.enum(['month', 'quarter']), zmServicesLast: z.boolean(), officeIban: z.string().trim().max(34).nullable(), officeBic: z.string().trim().max(11).nullable() }, (c, i) => {
      staff(c)
      const { officeIban, officeBic, ...rest } = i
      if (officeIban && !isIban(officeIban)) throw new AppError('Diese IBAN stimmt nicht.', 'officeIban')
      if (officeBic && !isBic(officeBic)) throw new AppError('Diese BIC stimmt nicht.', 'officeBic')
      saveClientSetting(c.db, c.clientId, 'vat', { ...vatSettings(c.client), ...rest })
      if (c.client.taxOffice && officeIban !== null) {
        const offices = getSetting<Record<string, unknown>>(c.db, 'vat.offices', {})
        setSetting(c.db, 'vat.offices', { ...offices, [c.client.taxOffice]: officeIban ? { iban: officeIban.replace(/\s/g, ''), bic: officeBic || null } : undefined })
      }
      c.audit('setting', 'client', c.clientId, { vat: i, office: c.client.taxOffice })
      return true
    }),
    /** Another rhythm from the next year on; the years before keep theirs. */
    setRhythm: client('steuern:write', { from: zYear, rhythm: z.enum(['month', 'quarter', 'none']) }, (c, i) => {
      staff(c)
      const before = vatRhythmOf(c.client, i.from - 1)
      const settings = vatSettings(c.client)
      if (before) saveClientSetting(c.db, c.clientId, 'vat', { ...settings, until: { ...settings.until, [i.from - 1]: before } })
      c.db.update('clients', c.clientId, { vatPeriod: i.rhythm })
      c.audit('update', 'client', c.clientId, { before: { vatPeriod: c.client.vatPeriod }, after: { vatPeriod: i.rhythm, from: i.from } })
      return true
    }),

    zmYear: client('steuern:read', { year: zYear }, (c, i) => zmYear(c.db, c.client, i.year)),
    zm: client('steuern:read', { period: zPeriod }, (c, i) => zmDetail(c.db, c.client, i.period, seesBooks(c))),
    prepareZm: client('steuern:write', { period: zPeriod, announceMonthly: z.boolean().optional() }, (c, i) => {
      staff(c)
      return { filingId: prepareZm(c.db, c.client, i.period, i, c.user.id, seesBooks(c)) }
    }),
    /** Nothing to report: ticks the deadline off. */
    zmNothing: client('steuern:write', { period: zPeriod }, (c, i) => {
      staff(c)
      if (zmDetail(c.db, c.client, i.period, seesBooks(c)).lines > 0) throw new AppError('In diesem Zeitraum gibt es meldepflichtige Umsätze.')
      finishDeadline(c.db, `zm:${c.clientId}:${i.period}`, c.user.id)
      return true
    }),
    checkVatId: client('steuern:write', { vatId: z.string().trim().min(4).max(20), service: z.enum(['evatr', 'vies']) }, (c, i) => checkVatId(c.db, c.client, i, c.user.id)),
    vatIdChecks: client('steuern:read', { vatId: z.string().max(20).optional() }, (c, i) => vatIdChecks(c.db, c.clientId, i.vatId)),
    /** Every customer in another member state with the last confirmation of the number. */
    vatIds: client('steuern:read', {}, (c) => vatIdView(c.db, c.client)),
    queueVatIds: client('steuern:write', { which: zWhich }, (c, i) => {
      staff(c)
      const queued = queueVatIds(c.db, c.client, i.which, c.user.id)
      c.audit('checkVatIds', 'client', c.clientId, { queued })
      startWork(c.db)
      return { queued }
    }),
    stopVatIds: client('steuern:write', {}, (c) => (staff(c), stopVatIds(c.db, [c.clientId]), true)),
    setVatIdPlan: client('steuern:write', { every: z.union([zRhythm, z.literal('firm')]) }, (c, i) => {
      staff(c)
      saveClientSetting(c.db, c.clientId, 'vat', { ...vatSettings(c.client), idCheck: i.every })
      replan(c.db)
      c.audit('setting', 'client', c.clientId, { vatIdCheck: i.every })
      return true
    }),
    firmVatIds: firm('steuern:read', {}, (c) => firmVatIds(c.db, firmClients(c))),
    queueFirmVatIds: firm('steuern:write', { which: zWhich }, (c, i) => {
      requireStaff(c.user)
      const result = queueFirm(c.db, visibleClients(c.db, c.user, 'steuern:write').map((id) => getClient(c.db, id)).filter((cl) => !cl.archived), i.which, c.user.id)
      c.audit('checkVatIds', 'firm', null, result)
      startWork(c.db)
      return result
    }),
    stopFirmVatIds: firm('steuern:write', {}, (c) => (requireStaff(c.user), stopVatIds(c.db, visibleClients(c.db, c.user, 'steuern:write')), true)),
    saveVatIdPlan: admin({ every: zRhythm }, (c, i) => {
      setSetting(c.db, 'vat.idCheck', i.every)
      replan(c.db)
      c.audit('setting', 'firm', null, { vatIdCheck: i.every })
      return true
    }),

    ossYear: client('steuern:read', { year: zYear, scheme: zScheme }, (c, i) => ossYear(c.db, c.client, i.scheme, i.year)),
    oss: client('steuern:read', { period: zPeriod, scheme: zScheme }, (c, i) => ossPeriod(c.db, c.client, i.scheme, i.period)),
    ossSmall: client('steuern:read', { year: zYear }, (c, i) => ossSmall(c.db, c.client, i.year)),
    /** Invoices reported wrongly up to version 0.4.0 that no return has corrected yet. */
    ossOld: client('steuern:read', {}, (c) => ossOld(c.db, c.client)),
    ossAdvances: client('steuern:read', { scheme: z.enum(['eu', 'import']).default('eu') }, (c, i) => ossAdvances(c.db, c.client, i.scheme)),
    /** Registrations for the three schemes, and since when returns were filed under them. */
    ossSettings: client('steuern:read', {}, (c) => {
      const { oss, noOss } = vatSettings(c.client)
      const since = (scheme: OssScheme) => ossFiledPeriods(c.db, c.clientId, scheme).slice(0, 1).map((p) => periodRange(p).from)[0] ?? null
      return { ...oss, none: noOss === true, small: isSmall(c.client), filedSince: { eu: since('eu'), import: since('import'), nonEu: since('nonEu') } }
    }),
    saveOss: client('steuern:write', {
      scheme: z.enum(['eu', 'import', 'nonEu']),
      registration: z.object({ number: z.string().trim().max(20), from: zDate, until: zDate.nullable(), intermediary: z.string().trim().max(120).nullable() }).nullable(),
    }, (c, i) => {
      staff(c)
      if (i.registration && i.scheme !== 'eu' && i.registration.number.length < 5) throw new AppError('Bitte die Nummer der Registrierung eintragen.', 'number')
      if (i.registration?.until && i.registration.until < i.registration.from) throw new AppError('Das Ende liegt vor dem Beginn.', 'until')
      const last = i.registration?.until ?? '9999-12-31'
      if (i.registration && i.scheme === 'import' && isSmall(c.client) && last >= smallNoImport && (i.registration.from >= smallNoImport || today() >= smallNoImport)) throw new AppError('Kleinunternehmer sind seit 2027 vom Import-One-Stop-Shop ausgeschlossen (§ 18k Abs. 1 Satz 4 UStG). Bitte ein Ende bis zum 31.12.2026 eintragen.', 'until')
      const { noOss, ...settings } = vatSettings(c.client)
      const before = settings.oss?.[i.scheme]
      // Whoever filed a return was registered. Only what lies in an earlier registration that has ended may come before the new one.
      const filed = i.registration && ossFiledPeriods(c.db, c.clientId, i.scheme).find((p) => periodRange(p).to < i.registration!.from && !(before?.until && periodRange(p).from <= before.until))
      if (filed) throw new AppError(`Für ${periodLabel(filed)} ist schon eine Meldung abgegeben. Die Anmeldung kann nicht erst danach beginnen. War der Mandant zwischendurch abgemeldet, tragen Sie zuerst die alte Anmeldung mit ihrem Ende ein.`, 'from')
      saveClientSetting(c.db, c.clientId, 'vat', { ...settings, ...(noOss && !(i.scheme === 'eu' && i.registration) ? { noOss } : {}), oss: { ...settings.oss, [i.scheme]: i.registration ?? undefined } })
      c.audit('setting', 'client', c.clientId, { oss: i })
      return true
    }),
    /** The answer that the client is not registered for the EU scheme. It is asked once; a registration entered later replaces it. */
    noOss: client('steuern:write', {}, (c) => {
      staff(c)
      if (euRegistration(c.db, c.client)) throw new AppError('Der Mandant ist zum One-Stop-Shop angemeldet. Das Ende tragen Sie auf der Seite „One-Stop-Shop“ ein.')
      saveClientSetting(c.db, c.clientId, 'vat', { ...vatSettings(c.client), noOss: true })
      c.audit('setting', 'client', c.clientId, { noOss: true })
      return true
    }),
    ossCountries: client('steuern:read', {}, () => ossCountries.map((x) => ({ ...x, rates: ossRates(x.code) }))),
    ossFiled: client('steuern:commit', { period: zPeriod, scheme: zScheme, date: zDate, reference: z.string().trim().max(60).nullable() }, (c, i) => {
      staff(c)
      ossFiled(c.db, c.client, i.scheme, i.period, i, c.user.id)
      c.audit('ossFiled', 'vatReturn', i.period, i)
      return true
    }),
    ossBook: client('steuern:write', { period: zPeriod, scheme: zScheme }, (c, i) => {
      staff(c)
      return { entries: bookOssTax(c.db, c.client, i.scheme, i.period, c.user.id).length }
    }),

    annual: client('steuern:read', { year: zYear, overrides: z.record(z.string(), zCents).optional() }, (c, i) => ({ ...annualView(c.db, c.client, i.year, seesBooks(c), i.overrides), fields: annualFields(i.year).map(({ id, kz, line, label }) => ({ id, kz, line, label })) })),
    prepareAnnual: client('steuern:write', { year: zYear, overrides: z.record(z.string(), zCents).default({}), withDeduction: z.string().trim().max(40).optional(), without: z.string().trim().max(40).optional() }, (c, i) => {
      staff(c)
      return { filingId: prepareAnnual(c.db, c.client, i.year, i, c.user.id) }
    }),

    split: client('steuern:read', { period: zPeriod, share: z.number().min(0).max(100).optional() }, (c, i) => splitView(c.db, c.client, i.period, i.share)),
    bookSplit: client('steuern:write', { period: zPeriod, share: z.number().min(0).max(100) }, (c, i) => {
      staff(c)
      return { entries: bookSplit(c.db, c.client, i.period, i.share, c.user.id) }
    }),
    assets: client('steuern:read', {}, (c) => adjustAssets(c.db, c.clientId)),
    saveAsset: client('steuern:write', { id: zId.optional(), name: z.string().trim().min(2).max(120), land: z.boolean(), start: zDate, inputTax: zCents.positive(), deducted: z.number().min(0).max(100), note: z.string().trim().max(500).nullable().optional() }, (c, { id, ...i }) => {
      staff(c)
      return { id: saveAsset(c.db, c.clientId, i, id) }
    }),
    removeAsset: client('steuern:write', { id: zId }, (c, i) => (staff(c), removeAsset(c.db, c.clientId, i.id), true)),
    setUse: client('steuern:write', { id: zId, year: zYear, used: z.number().min(0).max(100) }, (c, i) => (staff(c), setUse(c.db, c.clientId, i.id, i.year, i.used), true)),
    bookAdjustment: client('steuern:write', { id: zId, year: zYear }, (c, i) => (staff(c), { entryId: bookAdjustment(c.db, c.client, i.id, i.year, c.user.id) })),
    undoAdjustment: client('steuern:write', { id: zId, year: zYear }, (c, i) => (staff(c), undoAdjustment(c.db, c.client, i.id, i.year, c.user.id), true)),

    /** Open returns of a client for the overview. */
    next: client('steuern:read', {}, (c) => openReturns(c.db, c.client).slice(0, 4)),
    /** Returns of all clients for one month. */
    firmMonth: firm('steuern:read', { month: zMonth }, (c, i) => readRows('Mandant', firmClients(c), (cl) => dueReturns(c.db, cl, i.month)).flat()),
    firmOpen: firm('steuern:read', {}, (c) => readRows('Mandant', firmClients(c), (cl) => openReturns(c.db, cl)).flat().filter((r) => r.state !== 'open').sort((a, b) => a.due.localeCompare(b.due))),
    /** Drafts for many clients at once; one that fails does not stop the others. */
    prepareMany: firm('steuern:write', { items: z.array(z.object({ clientId: zId, kind: z.enum(['ustva', 'sva', 'zm']), period: zPeriod })).min(1).max(500) }, (c, i) =>
      i.items.map((item) => {
        try {
          if (!c.can('steuern:write', item.clientId)) throw new AppError('Dafür fehlt das Recht.')
          const filingId = c.db.tx(() => {
            const cl = getClient(c.db, item.clientId)
            if (item.kind === 'ustva') return prepareReturn(c.db, cl, item.period, {}, c.user.id).filingId
            if (item.kind === 'zm') return prepareZm(c.db, cl, item.period, {}, c.user.id, seesBooks(c))
            return prepareSpecialPrepayment(c.db, cl, Number(item.period), specialPrepaymentOf(c.db, cl, Number(item.period))?.amount ?? 0, {}, c.user.id)
          })
          return { ...item, filingId, error: null }
        } catch (error) {
          if (!(error instanceof AppError)) throw error
          return { ...item, filingId: null, error: error.message }
        }
      }),
    ),
  },
  routes: {
    'GET /vat/:clientId/zm/:period/csv': (c) => {
      const cl = routeClient(c)
      return fileResponse(zmFile(c.db, cl, routePeriod(c), seesBooks(c)), `ZM ${c.params.period} ${cl.number}.csv`, 'text/csv; charset=utf-8')
    },
    'GET /vat/:clientId/oss/:period/csv': (c) => {
      const cl = routeClient(c)
      const scheme = zScheme.parse(c.url.searchParams.get('scheme') ?? undefined)
      return fileResponse(ossFile(c.db, cl, scheme, routePeriod(c)), `${{ eu: 'OSS', import: 'IOSS', nonEu: 'OSS Nicht-EU' }[scheme]} ${c.params.period} ${cl.number}.csv`, 'text/csv; charset=utf-8')
    },
    /** Bulk file for the BZSt: ?account= is the BOP account number, ?clients= narrows the list. */
    'GET /vat-zm/:period/xml': (c) => {
      if (c.user.kind !== 'staff') throw new AppError('Dafür fehlt das Recht.', undefined, 403)
      const only = c.url.searchParams.get('clients')?.split(',').map(Number)
      const ids = visibleClients(c.db, c.user, 'steuern:read').filter((id) => !only || only.includes(id))
      const account = c.url.searchParams.get('account')?.trim() ?? ''
      if (!/^\d{6,12}$/.test(account)) throw new AppError('Bitte die Nummer des BOP-Benutzerkontos angeben.')
      return fileResponse(zmBulkFile(c.db, ids.map((id) => getClient(c.db, id)).filter((cl) => cl.vatMethod !== 'none' && vatSettings(cl).zm === (parsePeriod(routePeriod(c)).rhythm === 'month' ? 'month' : 'quarter')), routePeriod(c), account, seesBooks(c)), `ZM ${c.params.period} BZSt.xml`, 'application/xml')
    },
    /** The confirmations of a year, for the file and for the auditor. */
    'GET /vat/:clientId/vat-ids/:year/pdf': async (c) => {
      const cl = routeClient(c)
      const year = Number(c.params.year)
      if (!Number.isInteger(year)) throw new AppError('Das Jahr fehlt.')
      return fileResponse(await confirmationsPdf(c.db, cl, year), `Bestätigungen USt-IdNrn. ${year} ${cl.number}.pdf`, 'application/pdf', true)
    },
    'GET /vat/:clientId/annual/:year/pdf': async (c) => {
      const cl = routeClient(c)
      const year = Number(c.params.year)
      if (!Number.isInteger(year)) throw new AppError('Das Jahr fehlt.')
      return fileResponse(await annualPdf(c.db, cl, annualView(c.db, cl, year, seesBooks(c))), `Umsatzsteuerverprobung ${year} ${cl.number}.pdf`, 'application/pdf', true)
    },
  },
  jobs: [{ name: 'deadlines', every: 720, run: noteAllDeadlines }, { name: 'vatIds', every: 1, run: runVatIds }],
  demo: vatDemo,
  demoLast: vatDemoLast,
})

/** The first answers come at once; the job goes on with the rest and reports what goes wrong. */
const startWork = (db: ClientCtx['db']) => void workVatIds(db).catch((error) => console.error('vatIds', error))

function firmClients(c: { db: ClientCtx['db']; user: ClientCtx['user'] }) {
  return visibleClients(c.db, c.user, 'steuern:read').map((id) => getClient(c.db, id)).filter((cl) => !cl.archived && (cl.vatMethod !== 'none' || vatSettings(cl).oss || startedPeriods(cl, yearOf(today())).length > 0))
}
