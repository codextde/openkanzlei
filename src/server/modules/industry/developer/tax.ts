import { formatDate, today } from '../../../../core/dates.ts'
import { inputTax, type TaxResult } from '../../../../core/industry/developer/vat.ts'
import { round } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zId } from '../../../module.ts'
import { getChart } from '../../ledger/chart.ts'
import { deleteEntry, getEntry, post } from '../../ledger/service.ts'
import { annualOnly } from '../../vat/service.ts'
import { requirePack } from '../store.ts'
import { getSite, getUnit, pack, sites, units } from './sites.ts'

/** Input tax already deducted for a building project: from its entries, divided ones by their share. */
export function deductedTax(db: Db, clientId: number, nr: string): number {
  const rows = db.all<{ amount: number; share: number }>(
    `SELECT SUM(p.debit - p.credit) AS amount, COALESCE(a.share, 1.0) / COALESCE((SELECT SUM(x.share) FROM costAssignments x WHERE x.entryId = p.entryId AND x.clientId = p.clientId), 1.0) AS share
     FROM postings p JOIN entries e ON e.id = p.entryId LEFT JOIN costAssignments a ON a.entryId = p.entryId AND a.clientId = p.clientId
     WHERE p.clientId = ? AND p.vatRole = 'in' AND p.phase <> 'open' AND p.book IN ('all','hgb') AND COALESCE(a.cost2, CASE WHEN a.id IS NULL THEN e.cost2 END) = ? GROUP BY p.id, a.id`, [clientId, nr])
  return round(rows.reduce((n, r) => n + r.amount * r.share, 0))
}

export interface UnitTax extends Omit<TaxResult, 'id'> {
  unitId: number
  site: string
  unit: string
  planned: 'exempt' | 'option'
  sold: 'exempt' | 'option'
  handoverOn: string | null
  entryId: number | null
}
export function unitTaxes(db: Db, c: Client): UnitTax[] {
  return sites(db, c.id).flatMap((s) => {
    const list = units(db, c.id, s.id)
    const deducted = deductedTax(db, c.id, s.nr)
    const byDay = (day: string) => inputTax(list.map((u) => ({ id: u.id, share: u.share, planned: u.planned, sold: u.sale })), { deducted, open: s.openTax }, day)
    return list.map((u, i): UnitTax => {
      const { id: unitId, ...r } = byDay(u.handoverOn ?? today())[i]!
      return { unitId, site: `${s.nr} ${s.name}`, unit: `${u.nr} ${u.name}`, planned: u.planned, sold: u.sale, handoverOn: u.handoverOn, entryId: u.taxEntryId, ...r }
    })
  })
}

const accounts = { skr03: { more: '1528', back: '1529', income: '2700', expense: '4900' }, skr04: { more: '1376', back: '1377', income: '4830', expense: '6300' } } as const

export const taxApi = {
  devTaxes: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, pack)
    return unitTaxes(c.db, c.client)
  }),
  /** § 15a Abs. 2 UStG: one correction, in the period of the handover. Up to 6,000 euros only in the annual return. */
  devBookTax: client('rewe:write', { unitId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const unit = getUnit(c.db, c.clientId, i.unitId)
    const row = unitTaxes(c.db, c.client).find((r) => r.unitId === unit.id)!
    if (!unit.handoverOn) throw new AppError('Die Berichtigung gehört in den Monat der Übergabe. Bitte zuerst ihren Tag eintragen.', 'handoverOn')
    if (unit.taxEntryId) throw new AppError('Diese Berichtigung ist schon gebucht.')
    if (!row.correction) throw new AppError('Hier ist nichts zu berichtigen.')
    const chart = getChart(c.db, c.client)
    const t = accounts[c.client.chart]
    const more = row.correction > 0
    const site = getSite(c.db, c.clientId, unit.siteId)
    return c.db.tx(() => {
      const [entryId] = post(c.db, c.clientId, [{
        date: unit.handoverOn!, amount: Math.abs(row.correction), side: more ? 'S' : 'H', account: chart.std(more ? t.more : t.back), contra: chart.std(more ? t.income : t.expense), taxKey: '40',
        text: `§ 15a UStG ${site.nr} ${unit.nr}, Übergabe ${formatDate(unit.handoverOn!)}`.slice(0, 60), origin: `${row.annual ? annualOnly : 'vat:15a:advance:'}dev:${unit.id}`,
      }], { userId: c.user.id, origin: 'vat' })
      c.db.update('devUnits', unit.id, { taxEntryId: entryId! })
      c.audit('book', 'devTax', unit.id, { amount: row.correction })
      return { entryId: entryId! }
    })
  }),
  devUndoTax: client('rewe:write', { unitId: zId }, (c, i) => {
    const unit = getUnit(c.db, c.clientId, i.unitId)
    if (!unit.taxEntryId) throw new AppError('Hier ist nichts gebucht.')
    const e = getEntry(c.db, c.clientId, unit.taxEntryId)
    c.db.tx(() => {
      c.db.update('devUnits', unit.id, { taxEntryId: null })
      if (e.journalNo === null) deleteEntry(c.db, c.clientId, e.id, c.user.id)
      // Same origin as the entry it takes back, so that both count for the same return.
      else post(c.db, c.clientId, [{ date: e.date, amount: e.amount, side: e.side, account: e.account, contra: e.contra, taxKey: '40', text: `Storno ${e.text ?? ''}`.slice(0, 60), origin: e.origin, reversal: true }], { userId: c.user.id, origin: 'vat' })
    })
    c.audit('undo', 'devTax', unit.id)
  }),
}
