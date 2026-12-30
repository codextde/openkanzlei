import { formatEuro, percentOf, sum } from '../../../core/money.ts'
import { type VatCode, vatRules } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { accountCheck } from '../vat/annual.ts'

/** Every invoice rounds its tax to the cent; over a year that stays below this. */
const tolerance = 1_00
/** Sales that carry no VAT by their nature; the farm module takes the tax of § 24 UStG out of the sales by itself. */
const exempt = /\(§ 24\)|ohne USt|nicht steuerbar|Umsatzsteuervergütungen|Sonderbetriebseinnahmen|verbundene Steuern/i

/** Where revenue and VAT of a fiscal year do not fit together, one line per tax code; empty when everything does. */
export function vatFindings(db: Db, client: Client, fy: FiscalYear): string[] {
  const chart = getChart(db, client)
  const rows = accountCheck(db, client, Number(fy.end.slice(0, 4)), () => false, { from: fy.start, to: fy.end })
  // Ist-Versteuerung: tax on invoices nobody has paid yet waits on its own account.
  const waiting = new Map(
    db
      .all<{ code: VatCode; tax: number }>("SELECT vatCode AS code, SUM(credit - debit) AS tax FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> 'open' AND vatRole = 'pending' AND book IN ('all','hgb') GROUP BY vatCode", [client.id, fy.id])
      .map((r) => [r.code, r.tax]),
  )
  return [...Map.groupBy(rows, (r) => r.code as VatCode | null)].flatMap(([code, list]) => {
    if (!code) return list.filter((r) => chart.get(r.account)?.hgb === 'guv.1' && !exempt.test(r.name)).map((r) => `${r.account} ${r.name}: ${formatEuro(r.balance)} ohne Steuerschlüssel`)
    const { label, rate } = vatRules[code]
    const [expected, booked, gap] = [percentOf(sum(list.map((r) => r.base)), rate), sum(list.map((r) => r.booked)), sum(list.map((r) => r.difference))]
    const unexplained = client.vatMethod === 'ist' && rate ? Math.abs(percentOf(gap, rate) - (waiting.get(code) ?? 0)) > tolerance : gap !== 0
    return [
      ...(Math.abs(expected - booked) > tolerance ? [`${label}: ${formatEuro(booked)} Steuer gebucht, ${formatEuro(expected)} erwartet`] : []),
      ...(unexplained ? [code === 'OSS' ? `${label}: ${formatEuro(gap)} ausländische Steuer steht noch im Erlös` : `${label}: ${formatEuro(Math.abs(gap))} Erlöse ohne passende Bemessungsgrundlage`] : []),
    ]
  })
}
