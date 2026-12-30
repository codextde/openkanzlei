import { z } from 'zod'
import { formatDate, today } from '../../../../core/dates.ts'
import { type Animal, animalOf, animals, herdUses, type HerdUse, speciesOf } from '../../../../core/industry/farming/data.ts'
import { classify, unitsOf } from '../../../../core/industry/farming/livestock.ts'
import { averageStock, countOf, effect, type Move, moveKinds, type MoveKind, producedOf, stockOn } from '../../../../core/industry/farming/register.ts'
import { round } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, zDate, zId } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { areaDay, landSums, ownRow, parcelsOf, saveRow } from './land.ts'

const zAnimal = z.string().refine((k) => animals.some((a) => a.key === k), 'Tierart fehlt')
export const zHerd = z.object({ name: z.string().trim().min(1, 'Name fehlt').max(60), animal: zAnimal, boughtAs: zAnimal.nullable(), use: z.enum(Object.keys(herdUses) as [HerdUse, ...HerdUse[]]), active: z.boolean() })
export const zMove = z.object({ herdId: zId, date: zDate, kind: z.enum(Object.keys(moveKinds) as [MoveKind, ...MoveKind[]]), count: z.number().int().positive('Anzahl fehlt').max(10_000_000), toHerdId: zId.nullable(), notes: z.string().trim().max(200).nullable() })

export interface Herd extends z.infer<typeof zHerd> {
  id: number
}
export interface MoveRow extends Move {
  id: number
  notes: string | null
}
export const herdsOf = (db: Db, clientId: number): Herd[] => db.all<Herd>('SELECT * FROM farmHerds WHERE clientId = ? ORDER BY active DESC, id', [clientId]).map((h) => ({ ...h, active: Boolean(h.active) }))
export const movesOf = (db: Db, clientId: number): MoveRow[] => db.all<MoveRow>('SELECT * FROM farmMoves WHERE clientId = ? ORDER BY date, id', [clientId])

export function saveHerd(db: Db, client: Client, id: number | undefined, herd: z.infer<typeof zHerd>): number {
  if (herd.boughtAs) {
    const [sold, bought] = [animalOf(herd.animal), animalOf(herd.boughtAs)]
    const pigs = (a: Animal) => a.species === 'pigs' && a.per === 'produced'
    if (!pigs(sold) || !pigs(bought) || bought.units >= sold.units) throw new AppError('Eine Zukaufsstufe gibt es nur bei Schweinen, und sie muss leichter sein als die verkauften Tiere.', 'boughtAs')
  }
  return saveRow(db, 'farmHerds', client.id, id, herd)
}
export function removeHerd(db: Db, client: Client, id: number): void {
  ownRow(db, 'farmHerds', client.id, id)
  if (db.value('SELECT 1 FROM farmMoves WHERE herdId = ? OR toHerdId = ? LIMIT 1', [id, id])) throw new AppError('Zu dieser Gruppe gibt es schon Bewegungen. Sie lässt sich auf „nicht mehr geführt“ stellen.')
  db.remove('farmHerds', id)
}

/** No day may end with fewer than zero animals. */
function checkStock(moves: Move[], herds: number[]): void {
  for (const id of herds) {
    const days = [...new Set(moves.filter((m) => effect(m, id) < 0).map((m) => m.date))].sort()
    const bad = days.find((d) => stockOn(moves, id, d) < 0)
    if (bad) throw new AppError(`Am ${formatDate(bad)} gingen mehr Tiere ab, als da sind.`, 'count')
  }
}
export function saveMove(db: Db, client: Client, id: number | undefined, move: z.infer<typeof zMove>): number {
  return db.tx(() => {
    ownRow(db, 'farmHerds', client.id, move.herdId)
    if (move.kind === 'move') {
      if (!move.toHerdId || move.toHerdId === move.herdId) throw new AppError('Bitte die Gruppe wählen, in die die Tiere wechseln.', 'toHerdId')
      ownRow(db, 'farmHerds', client.id, move.toHerdId)
    }
    const before = id === undefined ? null : ownRow<MoveRow>(db, 'farmMoves', client.id, id)
    const saved = saveRow(db, 'farmMoves', client.id, id, { ...move, toHerdId: move.kind === 'move' ? move.toHerdId : null })
    const touched = [move.herdId, move.toHerdId, before?.herdId, before?.toHerdId].filter((h): h is number => Boolean(h))
    checkStock(movesOf(db, client.id), [...new Set(touched)])
    return saved
  })
}
export function removeMove(db: Db, client: Client, id: number): void {
  db.tx(() => {
    const move = ownRow<MoveRow>(db, 'farmMoves', client.id, id)
    db.remove('farmMoves', id)
    checkStock(movesOf(db, client.id), [move.herdId, ...(move.toHerdId ? [move.toHerdId] : [])])
  })
}

export function herdView(db: Db, client: Client, fy: FiscalYear) {
  const all = herdsOf(db, client.id)
  const moves = movesOf(db, client.id)
  const to = fy.end < today() ? fy.end : today() < fy.start ? fy.start : today()
  const herds = all
    .map((h) => {
      const average = round(averageStock(moves, h.id, fy.start, to), 1)
      const produced = producedOf(moves, h.id, fy.start, to)
      return {
        ...h, species: animalOf(h.animal).species, animalLabel: animalOf(h.animal).label, per: animalOf(h.animal).per,
        now: stockOn(moves, h.id, to), average, produced, losses: countOf(moves, h.id, ['loss'], fy.start, to), units: unitsOf({ ...h, average, produced }),
      }
    })
    .filter((h) => h.active || h.average > 0 || h.produced > 0)
  const hectares = landSums(parcelsOf(db, client.id), areaDay(fy)).counted
  const result = classify(herds, hectares)
  return {
    to, hectares, herds,
    result: { ...result, branches: result.branches.map((b) => ({ ...b, label: `${speciesOf(b.species).label}, ${herdUses[b.use]}`, names: b.herds.map((id) => herds.find((h) => h.id === id)!.name) })) },
    moves: moves.filter((m) => m.date >= fy.start && m.date <= fy.end).reverse(),
  }
}
