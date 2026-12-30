import { z } from 'zod'
import { formatIban } from '../../../core/checks.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { type MoneyState, moneyState } from '../../../core/legal/money.ts'
import { formatEuro } from '../../../core/money.ts'
import { getClient, visibleClients } from '../../access.ts'
import { AppError, type Ctx, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { h2, small, table } from '../advisory/printKit.ts'
import { desk, legalSettings, type MatterRow, openMatter, routeMatter } from './base.ts'
import { creditClaim } from './claims.ts'
import { moneyEntries, type MoneyRow } from './moneyData.ts'
import { trustBooks, tryPostMoney } from './trust.ts'

export interface MoneyLine extends MoneyState {
  matterId: number
  number: string
  title: string
  clientName: string
  received: number
  paid: number
  late: boolean
}

interface NewMoney {
  date: string
  direction: 'in' | 'out'
  amount: number
  party: string
  purpose: string
  claimId?: number
}
/** Enters client money in a matter; never more out than there is. */
export function insertMoney(c: Ctx, matter: MatterRow, { claimId, ...i }: NewMoney): MoneyRow {
  if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
  if (i.direction === 'out') {
    const { balance } = moneyState(moneyEntries(c.db, matter.id), today())
    if (i.amount > balance) throw new AppError(`Für diese Akte liegen nur ${formatEuro(balance)} auf dem Anderkonto. Mehr auszuzahlen hieße, Geld anderer Mandanten zu verwenden.`, 'amount')
  }
  const id = c.db.insert('legalMoney', { matterId: matter.id, ...i, createdAt: new Date().toISOString(), createdBy: c.user.id })
  if (claimId && i.direction === 'in') creditClaim(c, matter.id, claimId, { date: i.date, amount: i.amount, text: i.purpose })
  c.audit('create', 'legalMoney', id, { matterId: matter.id, ...i, claimId })
  return c.db.one<MoneyRow>('SELECT * FROM legalMoney WHERE id = ?', [id])!
}

export const moneyApi = {
  /** Every matter with money on the Anderkonto or movements this year. */
  clientMoney: desk('read', {}, (c) => {
    const { moneyDays, iban, bank } = legalSettings(c.db)
    const matters = c.db.all<{ matterId: number; number: string; title: string; clientName: string }>(
      'SELECT m.id AS matterId, m.number, m.title, c.name AS clientName FROM legalMatters m JOIN clients c ON c.id = m.clientId WHERE m.id IN (SELECT matterId FROM legalMoney) AND m.clientId IN (SELECT value FROM json_each($seen)) ORDER BY m.id', { seen: JSON.stringify(visibleClients(c.db, c.user, 'kanzlei:read')) })
    const lines = matters.map((m): MoneyLine => {
      const entries = moneyEntries(c.db, m.matterId)
      const state = moneyState(entries, today())
      const live = entries.filter((e) => !e.cancels && !entries.some((x) => x.cancels === e.id))
      const total = (d: 'in' | 'out') => live.filter((e) => e.direction === d).reduce((n, e) => n + e.amount, 0)
      return { ...m, ...state, received: total('in'), paid: total('out'), late: state.days > moneyDays }
    })
    return { lines, days: moneyDays, iban, bank, connected: trustBooks(c.db) !== null, balance: lines.reduce((n, l) => n + l.balance, 0) }
  }),
  addMoney: desk('write', { matterId: zId, date: zDate, direction: z.enum(['in', 'out']), amount: zCents.positive('Betrag fehlt'), party: z.string().trim().min(2, 'Name fehlt').max(160), purpose: z.string().trim().min(2, 'Zweck fehlt').max(200), claimId: zId.optional() }, (c, { matterId, ...i }) => {
    const matter = openMatter(c, matterId)
    return c.db.tx(() => {
      const { id } = insertMoney(c, matter, i)
      return { id, notPosted: tryPostMoney(c.db, id, matter.number, c.user.id) }
    })
  }),
  /** Takes an entry back; both stay visible. */
  cancelMoney: desk('write', { id: zId, reason: z.string().trim().min(3, 'Bitte einen Grund nennen').max(200) }, (c, i) => {
    const row = c.db.one<MoneyRow>('SELECT * FROM legalMoney WHERE id = ?', [i.id])
    if (!row) throw new AppError('Diese Buchung gibt es nicht.', undefined, 404)
    const matter = openMatter(c, row.matterId)
    return c.db.tx(() => {
      const entries = moneyEntries(c.db, row.matterId)
      if (row.cancels || entries.some((e) => e.cancels === row.id)) throw new AppError('Diese Buchung ist schon storniert.')
      const id = c.db.insert('legalMoney', { matterId: row.matterId, date: row.date, direction: row.direction === 'in' ? 'out' : 'in', amount: row.amount, party: row.party, purpose: `Storno: ${i.reason}`, cancels: row.id, createdAt: new Date().toISOString(), createdBy: c.user.id })
      if (moneyState(moneyEntries(c.db, row.matterId), today()).balance < 0) throw new AppError('Das Geld ist schon ausgezahlt. Bitte zuerst die Auszahlung stornieren.')
      c.audit('cancel', 'legalMoney', row.id, { reason: i.reason })
      return { id, notPosted: tryPostMoney(c.db, id, matter.number, c.user.id) }
    })
  }),
}

export const moneyRoutes = {
  'GET /legal/matters/:id/money/pdf': async (c: RouteCtx) => {
    const matter = routeMatter(c)
    const entries = moneyEntries(c.db, matter.id)
    const state = moneyState(entries, today())
    const { iban, bank } = legalSettings(c.db)
    let balance = 0
    const taken = new Set(entries.flatMap((e) => (e.cancels ? [e.cancels] : [])))
    const rows = entries.map((e) => {
      balance += e.direction === 'in' ? e.amount : -e.amount
      return [formatDate(e.date), e.party, `${e.purpose}${taken.has(e.id) ? ' (storniert)' : ''}`, e.direction === 'in' ? e.amount : null, e.direction === 'out' ? e.amount : null, balance]
    })
    const bytes = await reportPdf(c.db, getClient(c.db, matter.clientId), {
      title: 'Abrechnung über Fremdgeld', subtitle: `Akte ${matter.number}, ${matter.title}`,
      content: [
        table(['Datum', 'Von, an', 'Zweck', 'Eingang', 'Auszahlung', 'Stand'], rows, { widths: ['auto', '*', '*', 'auto', 'auto', 'auto'] }),
        h2(state.balance ? `Auf dem Anderkonto liegen ${formatEuro(state.balance)}` : 'Alles Fremdgeld ist ausgezahlt'),
        ...(iban ? [small(`Anderkonto ${formatIban(iban)}${bank ? `, ${bank}` : ''}. Fremdes Geld wird unverzüglich weitergeleitet oder auf ein Anderkonto eingezahlt (§ 43a Abs. 7 BRAO).`)] : []),
      ],
    })
    return fileResponse(bytes, `Fremdgeld ${matter.number.replace(/\W+/g, '-')} ${today()}.pdf`, 'application/pdf', true)
  },
}
