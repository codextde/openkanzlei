import type { Client } from '../../src/server/module.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type Actor, person } from '../admin/actors.ts'
import { testClient, type World, world } from '../helpers.ts'

export interface LegalWorld {
  w: World
  mine: Client
  other: Client
  /** Sees only `mine`. */
  clerk: Actor
  id: number
  /** Matter of the other client, with a party and a fee calculation. */
  foreign: number
  foreignFee: number
}
export const refused = /gibt es nicht|fehlt das Recht/
export const legalSettings = { enabled: true, pattern: 'NNN/YY', iban: 'DE89370400440532013000', bank: 'Testbank', moneyDays: 14 }

export async function legalWorld(): Promise<LegalWorld> {
  const w = await world()
  const address = { street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall' }
  setSetting(w.db, 'firm', { name: 'Testkanzlei', owner: 'Test Admin', ...address, taxNumber: '84/123/45678', state: 'BW' })
  const mine = testClient(w.db, { name: 'Meine GmbH', ...address })
  const other = testClient(w.db, { name: 'Fremde AG' })
  const clerk = await person(w, { kind: 'staff', role: 'staff', email: 'clerk@test.example', clients: [{ clientId: mine.id, perms: {} }], perms: { kanzlei: 'write', belege: 'write' } })
  await w.call('legal.saveSettings', legalSettings)
  const { id } = await clerk.call('legal.addMatter', { clientId: mine.id, title: 'Kaufpreis', area: 'civil', value: 1_864_000, court: 'Landgericht Hamburg', courtRef: '3 O 1/26', parties: [{ role: 'opponent', name: 'Holzwerk Nord GmbH', street: 'Weg 1', zip: '20095', city: 'Hamburg' }] })
  const { id: foreign } = await w.call('legal.addMatter', { clientId: other.id, title: 'Geheime Sache', area: 'civil', parties: [{ role: 'opponent', name: 'Karl Gegner' }] })
  const { id: foreignFee } = await w.call('legal.saveFee', { matterId: foreign, title: 'Fremd', calculation: { kind: 'rvg', input: { value: 100_000, positions: [{ no: 3100 }] } } })
  return { w, mine, other, clerk, id, foreign, foreignFee }
}
/** Every call has to end in "does not exist" or "no right". */
export async function allRefused(a: Actor, calls: [string, object][]): Promise<string[]> {
  const open: string[] = []
  for (const [name, input] of calls) {
    const message = await a.call(name, input).then(() => 'went through', (e: Error) => e.message)
    if (!refused.test(message)) open.push(`${name}: ${message}`)
  }
  return open
}
