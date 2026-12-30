import { parseTaxKey } from '../../src/core/ledger/taxkeys.ts'
import type { Db } from '../../src/server/db.ts'
import type { Client } from '../../src/server/module.ts'
import { getChart } from '../../src/server/modules/ledger/chart.ts'

/** The VAT rule a line would post with. */
export const rules = (client: Client, db: Db, line: { account: string; taxKey: string | null }): string => String(parseTaxKey(line.taxKey)?.code ?? getChart(db, client).get(line.account)?.auto ?? '')
