import { z } from 'zod'
import { addDays, today, year as yearOf } from '../../../core/dates.ts'
import { buildingLimit } from '../../../core/tax/deductions/construction.ts'
import { type Client, client, defineModule, fileResponse, type RouteCtx, zDate } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { withholdingDemo } from './demo.ts'
import { bzstAccount, certificatePdf, entryAidCsv, entryAidPdf, gapsOf, importFile, noSending, officeOf, sectionsOf } from './documents.ts'
import { orderApi } from './orders.ts'
import { partyApi, uploadCertificate } from './parties.ts'
import { paymentApi } from './payments.ts'
import { fileReturn, type Period, periodOf, periodsOf, reopenReturn } from './periods.ts'
import { withholdingSchema } from './schema.ts'
import { type CertificateRow, certificatesOf, type Line, linesOf, nameOf, optionsOf, type OrderRow, type PartyRow } from './store.ts'
import { abroadOf, suggestionsOf } from './suggestions.ts'

/** Certificates that end within this many days are pointed out. */
const SOON = 60
function certificateState(list: CertificateRow[]): { tone: 'good' | 'warn' | 'bad' | 'plain'; to: string | null; state: 'valid' | 'ending' | 'ended' | 'job' | 'none' } {
  const day = today()
  const general = list.filter((c) => !c.onlyFor && !(c.revokedOn && c.revokedOn <= day))
  const now = general.filter((c) => c.validFrom <= day && c.validTo >= day)
  const to = now.map((c) => c.validTo).sort().at(-1)
  if (to) return general.some((c) => c.validTo > to && c.validFrom <= addDays(to, 1)) || to > addDays(day, SOON) ? { tone: 'good', to, state: 'valid' } : { tone: 'warn', to, state: 'ending' }
  if (list.some((c) => c.onlyFor && c.validTo >= day)) return { tone: 'plain', to: null, state: 'job' }
  const last = general.map((c) => c.validTo).filter((d) => d < day).sort().at(-1)
  return last ? { tone: 'bad', to: last, state: 'ended' } : { tone: 'plain', to: null, state: 'none' }
}

const partyView = (p: PartyRow, certificates: CertificateRow[], orders: OrderRow[], lines: Line[]) => {
  const { clientId: _, ...row } = p
  return { ...row, orders, name: nameOf(p), office: officeOf(p)?.name ?? null, certificates, certificate: certificateState(certificates), lastPaid: lines.filter((l) => l.partyId === p.id).at(-1)?.paidOn ?? null }
}
const lineView = ({ party, certificate, clientId: _, ...l }: Line, periods: Map<string, Period>) => {
  const state = l.key ? (periods.get(l.key)?.state ?? 'open') : null
  return { ...l, party: nameOf(party), partyForm: party.form, certificate: certificate?.number ?? null, state, paidTax: Boolean(l.key && periods.get(l.key)?.filed?.paidOn) }
}
const periodView = ({ lines, ...p }: Period) => ({ ...p, count: lines.length })

const zKey = z.string().regex(/^(ausland-\d{4}-Q[1-4]|anordnung-\d+-\d{4}-(Q[1-4]|\d\d)|bau-\d+-\d{4}-\d\d)$/, 'Diese Anmeldung gibt es nicht.')
const zYear = z.number().int().min(2024).max(2100)

const open = (c: RouteCtx): [Client, Period] => {
  const owner = c.requireClient(Number(c.params.clientId), 'steuern:read')
  return [owner, periodOf(c.db, owner, zKey.parse(c.params.key))]
}
const fileName = (p: Period) => `${{ foreign: 'Steuerabzug § 50a', order: 'Angeordneter Steuerabzug', builder: 'Bauabzugsteuer' }[p.kind]} ${p.title}`

export default defineModule({
  migrations: withholdingSchema,
  api: {
    /** Everything of one year; the register is short. */
    overview: client('steuern:read', { year: zYear }, (c, i) => {
      const lines = linesOf(c.db, c.clientId)
      const periods = periodsOf(c.db, c.client, lines)
      const byKey = new Map(periods.map((p) => [p.key, p]))
      const certificates = certificatesOf(c.db, c.clientId)
      const orders = c.db.all<OrderRow>('SELECT * FROM withholdingOrders WHERE clientId = ? ORDER BY orderedOn DESC', [c.clientId])
      const options = optionsOf(c.db, c.clientId)
      const inYear = (key: string) => key.includes(`-${i.year}-`)
      return {
        options: { ...options, limit: buildingLimit(options.rentOnly) },
        years: [...new Set([yearOf(today()), i.year, ...lines.map((l) => yearOf(l.paidOn))])].sort((a, b) => b - a),
        parties: c.db.all<PartyRow>('SELECT * FROM withholdingParties WHERE clientId = ?', [c.clientId]).map((p) => partyView(p, certificates.get(p.id) ?? [], orders.filter((o) => o.partyId === p.id), lines)).sort((a, b) => a.name.localeCompare(b.name, 'de')),
        payments: lines.filter((l) => yearOf(l.paidOn) === i.year && !(l.free === 'stage' && l.claimedOn)).map((l) => lineView(l, byKey)).reverse(),
        returns: periods.filter((p) => inYear(p.key)).map(periodView),
        suggestions: suggestionsOf(c.db, c.client, i.year),
        abroad: abroadOf(c.db, c.client, i.year),
      }
    }),
    period: client('steuern:read', { key: zKey }, (c, i) => {
      const p = periodOf(c.db, c.client, i.key)
      const byKey = new Map([[p.key, p]])
      return { ...periodView(p), lines: p.lines.map((l) => lineView(l, byKey)), sections: sectionsOf(c.db, c.client, p), gaps: gapsOf(c.db, c.client, p), noSending: noSending[p.kind], pay: p.kind === 'foreign' ? bzstAccount : null }
    }),
    /** Suppliers who may be taken into the register. */
    suppliers: client('steuern:read', {}, (c) =>
      c.db.all<{ id: number; name: string; street: string | null; zip: string | null; city: string | null; country: string; taxNumber: string | null }>("SELECT id, name, street, zip, city, country, taxNumber FROM partners WHERE clientId = ? AND kind = 'supplier' ORDER BY name", [c.clientId])),
    fileReturn: client('steuern:commit', { key: zKey, date: zDate, ticket: z.string().trim().max(60).nullable(), paidOn: zDate.nullable() }, (c, i) => {
      requireStaff(c.user)
      c.db.tx(() => fileReturn(c.db, c.client, i, c.user.id))
      c.audit('file', 'withholdingReturn', i.key, i)
      return true
    }),
    payReturn: client('steuern:write', { key: zKey, paidOn: zDate.nullable() }, (c, i) => {
      requireStaff(c.user)
      const { filed } = periodOf(c.db, c.client, i.key)
      if (filed) c.db.update('withholdingReturns', filed.id, { paidOn: i.paidOn })
      c.audit('pay', 'withholdingReturn', i.key, i)
      return Boolean(filed)
    }),
    reopenReturn: client('steuern:commit', { key: zKey }, (c, i) => {
      requireStaff(c.user)
      c.db.tx(() => reopenReturn(c.db, c.client, i.key))
      c.audit('reopen', 'withholdingReturn', i.key)
      return true
    }),
    ...orderApi,
    ...partyApi,
    ...paymentApi,
  },
  routes: {
    'POST /withholding/:clientId/certificates/:id/file': uploadCertificate,
    'GET /withholding/:clientId/returns/:key/entry-aid.pdf': async (c) => {
      const [owner, period] = open(c)
      return fileResponse(await entryAidPdf(c.db, owner, period), `${fileName(period)}.pdf`, 'application/pdf', true)
    },
    'GET /withholding/:clientId/returns/:key/entry-aid.csv': (c) => {
      const [owner, period] = open(c)
      return fileResponse(entryAidCsv(c.db, owner, period), `${fileName(period)}.csv`, 'text/csv; charset=utf-8')
    },
    'GET /withholding/:clientId/returns/:key/bzst.csv': (c) => {
      const [, period] = open(c)
      return fileResponse(importFile(period), `BZSt-Import ${period.title}.csv`, 'text/csv; charset=utf-8')
    },
    'GET /withholding/:clientId/payments/:id/certificate.pdf': async (c) => {
      const owner = c.requireClient(Number(c.params.clientId), 'steuern:read')
      const id = Number(c.params.id)
      const lines = linesOf(c.db, owner.id)
      const key = lines.findLast((l) => l.id === id)?.key
      const period = key ? periodsOf(c.db, owner, lines).find((p) => p.key === key) : undefined
      return fileResponse(await certificatePdf(c.db, owner, id, period), 'Bescheinigung Steuerabzug.pdf', 'application/pdf', true)
    },
  },
  demo: withholdingDemo,
})
