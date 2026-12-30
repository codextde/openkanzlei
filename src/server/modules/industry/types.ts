import type { Check, PackId } from '../../../core/industry/types.ts'
import type { Db } from '../../db.ts'
import type { Client, Module } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'

/** Switches a pack on. Handed over, because the packs cannot import what knows all of them. */
export type Activate = (db: Db, client: Client, pack: PackId, userId?: number | null) => void

/** Server side of a pack. Names of procedures and tables start with a word of the pack, because all packs share one module. */
export interface PackServer {
  api: Module['api']
  routes?: Module['routes']
  /** Runs when the pack is switched on for a client, after its accounts are there. */
  activated?: (db: Db, client: Client) => void
  /** Looks at the books of a year. Only called while the pack is on. */
  checks?: (db: Db, client: Client, fy: FiscalYear) => Check[]
  demo?: (db: Db, activate: Activate) => void | Promise<void>
}
