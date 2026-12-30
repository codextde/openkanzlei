import { createHash } from 'node:crypto'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import type { DocumentRow } from '../files/service.ts'
import type { Chart } from '../ledger/chart.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import type { ChartView } from '../../../core/exchange/taxKeyBridge.ts'

export interface ExchangeSettings {
  /** How the receiving firm knows us and the client. Without a number of its own the one of the firm counts. */
  consultant: number | null
  clientNumber: number | null
  /** here: rows of locked batches go out locked. open: the receiving firm decides. */
  lock: 'here' | 'open'
  /** Hand over entries that only move VAT from "nicht fällig" to due. */
  vatTransfers: boolean
}
const defaults: ExchangeSettings = { consultant: null, clientNumber: null, lock: 'here', vatTransfers: false }

export function exchangeSettings(db: Db, client: Client): ExchangeSettings & { consultantUsed: number | null } {
  const own = clientSetting(client, 'exchange', defaults)
  const used = own.consultant ?? getSetting<FirmProfile>(db, 'firm', { name: '' }).consultantNumber ?? 0
  return { ...own, consultantUsed: used >= lowest ? used : null }
}
/** Consultant numbers have four to seven digits. */
export const lowest = 1001

/** The two numbers decide in whose books a file lands. So they are asked for, never guessed. */
export function receiverNumbers(db: Db, client: Client): { consultant: number; client: number } {
  const { consultantUsed, clientNumber } = exchangeSettings(db, client)
  if (consultantUsed && clientNumber) return { consultant: consultantUsed, client: clientNumber }
  const missing = consultantUsed ? 'fehlt die Mandantennummer' : clientNumber ? 'fehlt die Beraternummer' : 'fehlen die Beraternummer und die Mandantennummer'
  throw new AppError(`Für die Übergabe ${missing} beim Empfänger. Bitte unter „Import und Export“ eintragen.`, consultantUsed ? 'clientNumber' : 'consultant')
}

export const chartView = (chart: Chart): ChartView => ({ chart: chart.name, std: chart.std, account: chart.get })

/** The same document always gets the same GUID, so that postings and files find each other on the other side. */
export function documentGuid(doc: Pick<DocumentRow, 'id' | 'clientId' | 'sha'>): string {
  const hex = createHash('sha256').update(`${doc.clientId}:${doc.id}:${doc.sha}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export const parts = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))
export const count = (n: number, one: string, many: string): string => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`
