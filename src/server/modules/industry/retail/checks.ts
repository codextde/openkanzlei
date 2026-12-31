import type { Check } from '../../../../core/industry/types.ts'
import { rateAt } from '../../../../core/industry/rates.ts'
import { retail as pack } from '../../../../core/industry/packs/retail.ts'
import { feeTaxOn } from '../../../../core/industry/retail/feeTax.ts'
import { type Platform, platforms, type SettlementRow } from '../../../../core/industry/retail/types.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import { thresholdLaw } from '../../../../core/vat/oss.ts'
import { type Db, json } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { balances } from '../../ledger/service.ts'
import { euSale, settlementsOf, waivedSales } from './settlements.ts'
import { type Shop, shopOf } from './settings.ts'

/** Net sales to consumers in other EU countries out of the settlements of a calendar year. */
function euSales(db: Db, clientId: number, shop: Shop, year: string): { row: SettlementRow; net: number }[] {
  const rows = db.all<{ rows: string }>('SELECT rows FROM retailSettlements WHERE clientId = ? AND end >= ? AND start <= ?', [clientId, `${year}-01-01`, `${year}-12-31`]).flatMap((s) => json<SettlementRow[]>(s.rows, []))
  return rows.filter((r) => euSale(r) && r.date.startsWith(year)).map((row) => ({ row, net: (row.amount * 100) / (100 + (row.rate ?? shop.rate)) }))
}

const totalOf = (list: { net: number }[]) => Math.round(sum(list.map((s) => s.net)))

export function checks(db: Db, client: Client, fy: FiscalYear): Check[] {
  const shop = shopOf(db, client)
  const result: Check[] = []
  const list = settlementsOf(db, client.id, fy)
  const open = list.filter((s) => s.status === 'open')
  if (open.length) result.push({ id: 'open', tone: 'warn', tab: 'abrechnungen', title: open.length === 1 ? 'Eine Abrechnung ist noch nicht gebucht' : `${open.length} Abrechnungen sind noch nicht gebucht`, text: [...new Set(open.map((s) => platforms[s.platform]))].join(', ') })
  const books = balances(db, client.id, fy)
  // PayPal keeps money of its own; the others only pass it on.
  for (const p of ['amazon', 'ebay', 'shopify'] as Platform[]) {
    const left = books.get(shop.clearing[p])?.balance ?? 0
    if (left !== 0) result.push({ id: `clearing.${p}`, tone: 'warn', tab: 'abrechnungen', title: `Das Verrechnungskonto ${platforms[p]} geht nicht auf`, text: `Auf Konto ${shop.clearing[p]} stehen noch ${formatEuro(Math.abs(left))} im ${left > 0 ? 'Soll' : 'Haben'}.` })
  }
  const wrong = db.all<{ platform: Platform; date: string; account: string }>(
    `SELECT DISTINCT substr(origin, 8, instr(substr(origin, 8), ':') - 1) AS platform, date, CASE WHEN account IN ($fee, $shipping, $ads) THEN account ELSE contra END AS account FROM entries e
     WHERE clientId = $clientId AND fiscalYearId = $fy AND origin LIKE 'retail:%' AND (account IN ($fee, $shipping, $ads) OR contra IN ($fee, $shipping, $ads)) AND reversalOf IS NULL AND NOT EXISTS (SELECT 1 FROM entries r WHERE r.reversalOf = e.id)`,
    { clientId: client.id, fy: fy.id, fee: shop.accounts.fee, shipping: shop.accounts.shipping, ads: shop.accounts.ads })
    .filter((e) => feeTaxOn(e.platform, (['fee', 'shipping', 'ads'] as const).find((k) => shop.accounts[k] === e.account)!, e.date, shop.feeRules).tax === 'shown')
  if (wrong.length) result.push({ id: 'feeTax', tone: 'bad', tab: 'abrechnungen', title: 'Gebühren nach § 13b gebucht, Rechnung mit Umsatzsteuer', text: `${[...new Set(wrong.map((e) => platforms[e.platform]))].join(' und ')}: In diesem Zeitraum weisen die Rechnungen deutsche Umsatzsteuer aus. Nehmen Sie die Abrechnungen zurück und buchen Sie sie neu, sonst fehlt die Vorsteuer.` })
  if (shop.oss === false && client.vatMethod !== 'none') {
    const year = fy.end.slice(0, 4)
    const limit = rateAt(pack.rates!, 'euThreshold', fy.end)
    const { waived } = waivedSales(db, client)
    const last = String(Number(year) - 1)
    const now = euSales(db, client.id, shop, year)
    const net = totalOf(now)
    const before = totalOf(euSales(db, client.id, shop, last))
    // Only the sales the registration does not cover carry German tax.
    if ((net > limit || before > limit) && now.some((s) => !waived(s.row))) {
      const [amount, when, then] = net > limit ? [net, year, 'Darüber gilt'] : [before, last, `Deshalb gilt ${year} vom ersten Verkauf an`]
      result.push({ id: 'eu', tone: 'bad', tab: 'abrechnungen', title: 'Verkäufe in andere EU-Länder über der Schwelle', text: `${formatEuro(amount)} netto in ${when}, erlaubt sind ${formatEuro(limit)}. ${then} die Steuer des Ziellandes (${thresholdLaw(fy.end)}).` })
    }
  }
  return result
}
