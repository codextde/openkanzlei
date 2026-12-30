import { type Cents, formatEuro } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { only, pathOf, type Reader, type Suggestions } from './forms/types.ts'
import { lossAt } from './store.ts'

/**
 * Loss carried into `year`: assessed or from a filed return, otherwise what our own calculation of the year before leaves.
 * That one is provisional until the tax office has assessed it.
 */
export function suggestLoss(list: Suggestions, db: Db, clientId: number, kind: 'est' | 'kst' | 'gewst', year: number, own: () => Cents, keep: (amount: Cents) => Cents = (amount) => amount): void {
  const path = pathOf('loss', only, 'forward')
  const known = lossAt(db, clientId, kind, year - 1)
  const amount = keep(known ? known.amount : own())
  if (amount) list[path] = known ? { value: amount, source: known.source } : { value: amount, source: `Eigene Berechnung ${year - 1}, vorläufig`, provisional: true }
}

/** The result rests on a loss that nobody has assessed yet. */
export function lossWarnings(r: Reader, year: number): string[] {
  const { kind } = r.form
  const loss = kind === 'fest' || kind === 'other' ? null : r.one('loss')
  if (!loss?.provisional('forward')) return []
  // Trade tax knows no carry-back (§ 10a GewStG).
  return [`Der Verlustvortrag von ${formatEuro(loss.money('forward'))} ist vorläufig: eigene Berechnung für ${year - 1}, noch nicht festgestellt.${kind === 'gewst' ? '' : ' Ein Rücktrag in frühere Jahre ist nicht abgezogen.'}`]
}
