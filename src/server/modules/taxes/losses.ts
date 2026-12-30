import { z } from 'zod'
import { today, year as yearOf } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zCents, zId } from '../../module.ts'
import { getClient, makeCtx } from '../../access.ts'
import { fiscalYears } from '../clients/index.ts'
import { requireStaff } from '../portal/service.ts'
import { isPartnership } from './books.ts'
import { figuresOf } from './figures.ts'
import { taxedAs } from './formChange.ts'
import type { IncomeKind } from './forms/fest.ts'
import { type Data, groupKey, type Item } from './forms/types.ts'
import { festFigures } from './fest.ts'
import type { PartnerShare } from './partners.ts'
import { change, ensureReturn, kindsFor, kindsIn, zTaxYear } from './returns.ts'
import { dataOf, findReturn, getReturn, isDone, logReturn, type ReturnRow } from './store.ts'

const zLossKind = z.enum(['est', 'kst', 'gewst'])
type LossKind = z.infer<typeof zLossKind>
export interface LossLine {
  year: number
  /** From our return: start of the year and end of the year. */
  opening: number | null
  closing: number | null
  /** What is on file for the end of the year. */
  amount: number | null
  assessed: boolean
  note: string | null
  /** The figure on file differs from the return. */
  differs: boolean
}
const kindsOf = (db: Db, c: Client): LossKind[] => [...new Set([...kindsFor(db, c), ...kindsIn(db, c, yearOf(today()))])].filter((k) => k !== 'fest')

/** Where the share of a partner goes in the personal return: one entry for each kind of income, capital income and its taxes on their own annex. */
function placesOf(share: PartnerShare): { key: string; kind: IncomeKind | null }[] {
  const key = (id: string) => groupKey({ id, perPerson: true }, share.person)
  const capital = share.capital || share.capitalTax || share.soli
  return [...share.incomes.filter((x) => x.kind !== 'capital').map(({ kind }) => ({ key: key('partnership'), kind })), ...(capital ? [{ key: key('sharedCapital'), kind: null }] : [])]
}
const at = (item: Item, clientId: number, share: PartnerShare, kind: IncomeKind | null) => item.values.client === clientId && item.values.partner === share.id && (kind === null || (item.values.kind ?? 'trade') === kind)
const hasArrived = (data: Data, clientId: number, share: PartnerShare): boolean => placesOf(share).every(({ key, kind }) => data[key]?.some((item) => at(item, clientId, share, kind)))

export const lossApi = {
  /** Loss carried forward at the end of each year, by tax. */
  losses: client('steuern:read', {}, (c) =>
    kindsOf(c.db, c.client).map((kind) => {
      const stored = new Map(c.db.all<{ year: number; amount: number; assessed: number; note: string | null }>('SELECT year, amount, assessed, note FROM taxLosses WHERE clientId = ? AND kind = ?', [c.clientId, kind]).map((r) => [r.year, r]))
      const returns = new Map(c.db.all<ReturnRow>('SELECT * FROM taxReturns WHERE clientId = ? AND kind = ?', [c.clientId, kind]).map((r) => [r.year, r]))
      const years = [...new Set([...stored.keys(), ...returns.keys()])].sort((a, b) => b - a)
      return {
        kind,
        years: years.map((year): LossLine => {
          const row = returns.get(year)
          const own = stored.get(year)
          const figures = row && figuresOf(c.db, c.client, row)
          const closing = figures?.outcome?.lossForward ?? null
          return { year, opening: figures ? figures.reader.one('loss').money('forward') : null, closing, amount: own?.amount ?? null, assessed: Boolean(own?.assessed), note: own?.note ?? null, differs: closing !== null && own !== undefined && own.amount !== closing }
        }),
      }
    }),
  ),
  saveLoss: client('steuern:write', { kind: zLossKind, year: zTaxYear, amount: zCents.nonnegative(), assessed: z.boolean(), note: z.string().trim().max(300).nullable() }, (c, i) => {
    requireStaff(c.user)
    if (!kindsOf(c.db, c.client).includes(i.kind)) throw new AppError('Diese Steuer gibt es bei dieser Rechtsform nicht.', 'kind')
    if (!i.amount && !i.assessed) c.db.run('DELETE FROM taxLosses WHERE clientId = ? AND kind = ? AND year = ?', [c.clientId, i.kind, i.year])
    else c.db.run('INSERT INTO taxLosses (clientId, kind, year, amount, assessed, note) VALUES ($clientId, $kind, $year, $amount, $assessed, $note) ON CONFLICT DO UPDATE SET amount = excluded.amount, assessed = excluded.assessed, note = excluded.note', { clientId: c.clientId, ...i })
    c.audit('save', 'taxLoss', c.clientId, i)
    return true
  }),

  /** § 15a EStG: what every limited partner can only set off against later profits of this partnership, newest year first. */
  limitedAccounts: client('steuern:read', {}, (c) => {
    if (!isPartnership(c.client)) return []
    const rows = new Map(c.db.all<ReturnRow>("SELECT * FROM taxReturns WHERE clientId = ? AND kind = 'fest'", [c.clientId]).map((r) => [r.year, r]))
    const years = new Set([...rows.keys(), ...fiscalYears(c.db, c.clientId).filter((fy) => fy.start <= today()).map((fy) => yearOf(fy.end))])
    const lines = [...years].filter((year) => isPartnership(taxedAs(c.db, c.client, year))).sort((a, b) => b - a).flatMap((year) => {
      const row = rows.get(year)
      const partners = row ? (figuresOf(c.db, c.client, row).outcome?.partners ?? []) : festFigures(c.db, c.client, year, null).result.partners
      return partners.flatMap(({ id, name, limited }) => {
        if (!limited) return []
        const { closing, restricted, offset, attributed, forward } = limited
        return [{ id, name, year, closing, deducted: limited.deductible + limited.extended, restricted, offset, attributed, forward, before: forward - restricted - attributed + offset, assessed: Boolean(row && isDone(row)), returnId: row?.id ?? null }]
      })
    })
    return [...Map.groupBy(lines, (l) => l.id)].map(([id, list]) => ({ id, name: list[0]!.name, years: list.map(({ id: _, name: _name, ...line }) => line) }))
  }),

  /** Puts the share of a partner into the partner's own income tax return. From then on it follows the Feststellung by itself. */
  handOver: client('steuern:write', { id: zId, partner: z.string().max(40) }, (c, i) => {
    requireStaff(c.user)
    const row = getReturn(c.db, c.clientId, i.id)
    if (row.kind !== 'fest') throw new AppError('Übergeben lässt sich nur eine Feststellung.')
    const { result } = festFigures(c.db, c.client, row.year, row)
    const share = result.partners.find((p) => p.id === i.partner)
    if (!share?.clientId) throw new AppError('Bitte zuerst bei dieser Person den Mandanten eintragen.')
    if (!c.can('steuern:write', share.clientId)) throw new AppError('Für diesen Mandanten fehlt Ihnen das Recht.', undefined, 403)
    const partner = getClient(c.db, share.clientId)
    if (!kindsFor(c.db, partner).includes('est')) throw new AppError(`${partner.name} gibt keine Einkommensteuererklärung ab.`)
    const target = getReturn(c.db, partner.id, ensureReturn(c.db, partner, row.year, 'est', { userId: c.user.id }))
    if (isDone(target)) throw new AppError(`Die Einkommensteuererklärung ${row.year} von ${partner.name} ist schon abgegeben. Bitte dort zuerst eine berichtigte Erklärung anfangen.`)
    const known = hasArrived(dataOf(target), c.clientId, share)
    change({ ...makeCtx(c.db, c.user, partner.id), client: partner, clientId: partner.id }, target, (data) => {
      for (const { key, kind } of placesOf(share)) {
        const items = (data[key] ??= [])
        const values = { name: c.client.name, taxNumber: c.client.taxNumber, client: c.clientId, partner: share.id, ...(kind ? { kind } : {}) }
        const item = items.find((x) => at(x, c.clientId, share, kind))
        if (item) Object.assign(item.values, values)
        else items.push({ id: `p${c.clientId}${kind === result.kind || !kind ? '' : `-${kind}`}`, values })
      }
    }, { from: c.clientId, partner: share.id })
    if (!known) {
      logReturn(c.db, target.id, 'handedOver', c.user.id, `Anteil an ${c.client.name}`)
      logReturn(c.db, row.id, 'handedOver', c.user.id, `Anteil an ${partner.name} übergeben`)
    }
    return { clientId: partner.id, returnId: target.id, already: Boolean(known) }
  }),
  /** Where the shares of a Feststellung already arrived. */
  handedOver: client('steuern:read', { id: zId }, (c, i) => {
    const row = getReturn(c.db, c.clientId, i.id)
    if (row.kind !== 'fest') return []
    return festFigures(c.db, c.client, row.year, row).result.partners.flatMap((p) => {
      if (!p.clientId || !c.can('steuern:read', p.clientId)) return []
      const target = findReturn(c.db, p.clientId, row.year, 'est')
      const arrived = target && hasArrived(dataOf(target), c.clientId, p)
      return [{ partner: p.id, clientId: p.clientId, name: getClient(c.db, p.clientId).name, returnId: arrived ? target.id : null, status: target?.status ?? null }]
    })
  }),
}
