import { type Cents, formatEuro } from '../../money.ts'

/** Way out of § 8c Abs. 1 Satz 1 KStG somebody claims after more than half of the shares have changed hands. */
export type Rescue = 'none' | 'group' | 'reserves' | 'restructuring' | 'continued'
export interface ShareChange {
  /** Per cent that went to one acquirer or group within five years; up to 50 nothing happens. */
  percent?: number
  /** Part of the year's result up to the acquisition, 0 to 1. */
  part: number
  /** The same as an amount from accounts of their own; goes before `part`. */
  until?: Cents
  rescue: Rescue
  /** Satz 4: which of the three chains with 100 % it is. */
  chain?: 'buyer' | 'seller' | 'same'
  /** Satz 5 to 8. With negative equity the fair value of the assets counts instead of the shares. */
  reserves?: { shares: Cents; assets: Cents; equity: Cents; untaxed: Cents }
  /** Abs. 1a */
  restructuring?: { kept?: 'agreement' | 'wages' | 'assets'; stopped: boolean }
  /** § 8d Abs. 1 */
  continued?: { sameBusiness: boolean; noEvent: boolean; independent: boolean }
}
/** Loss of an earlier application under § 8d KStG and what happened to it this year. */
export interface ContinuedLoss {
  forward: Cents
  ended: boolean
  /** Hidden reserves at the end of the year before. */
  reserves: Cents
}

export function hiddenReserves(r: NonNullable<ShareChange['reserves']>): Cents {
  return Math.max(0, (r.equity < 0 ? r.assets : r.shares) - r.equity - r.untaxed)
}

/** Whether the way holds, and why not. */
function claim(c: ShareChange): { keeps: 'all' | 'reserves' | 'nothing'; law: string; note: string | null } {
  if (c.rescue === 'group') return c.chain ? { keeps: 'all', law: '§ 8c Abs. 1 Satz 4 KStG', note: null } : { keeps: 'nothing', law: '', note: 'Konzernklausel: Es fehlt, wer an wem zu 100 % beteiligt ist. Schon ein fremder Anteil schließt sie aus (§ 8c Abs. 1 Satz 4 KStG).' }
  if (c.rescue === 'reserves') return { keeps: 'reserves', law: '§ 8c Abs. 1 Satz 5 bis 8 KStG', note: null }
  if (c.rescue === 'restructuring') {
    const { kept, stopped } = c.restructuring ?? { stopped: false }
    if (stopped) return { keeps: 'nothing', law: '', note: 'Sanierungsklausel: Sie gilt nicht, wenn der Betrieb schon eingestellt war oder in den fünf Jahren danach die Branche wechselt (§ 8c Abs. 1a Satz 4 KStG).' }
    if (!kept) return { keeps: 'nothing', law: '', note: 'Sanierungsklausel: Es fehlt, wodurch die Betriebsstrukturen erhalten bleiben (§ 8c Abs. 1a Satz 3 KStG).' }
    const later = { agreement: 'Die Betriebsvereinbarung muss befolgt werden.', wages: 'Die Lohnsumme der fünf Jahre danach darf 400 % der Ausgangslohnsumme nicht unterschreiten.', assets: 'Leistungen der Gesellschaft in den drei Jahren danach mindern die Zuführung.' }[kept]
    return { keeps: 'all', law: '§ 8c Abs. 1a KStG', note: `Sanierungsklausel: ${later} Sonst fällt der Verlust rückwirkend weg.` }
  }
  if (c.rescue === 'continued') {
    const { sameBusiness, noEvent, independent } = c.continued ?? { sameBusiness: false, noEvent: false, independent: false }
    if (sameBusiness && noEvent && independent) return { keeps: 'all', law: '§ 8d Abs. 1 KStG', note: 'Der Antrag nach § 8d KStG gehört in die Erklärung dieses Jahres. Der ganze Verlust am Jahresende wird fortführungsgebunden und fällt bei einem Ereignis nach Abs. 2 weg.' }
    return { keeps: 'nothing', law: '', note: 'Fortführungsgebundener Verlustvortrag: Nicht alle Voraussetzungen sind bestätigt (§ 8d Abs. 1 KStG).' }
  }
  return { keeps: 'nothing', law: '', note: null }
}

export interface LossInput {
  forward: Cents
  /** Income of the year before the loss deduction. */
  income: Cents
  /** Most that may be deducted (§ 10d Abs. 2 EStG, § 10a GewStG). */
  limit: Cents
  change?: ShareChange
  continued?: ContinuedLoss
}
export interface LossResult {
  used: Cents
  /** Loss brought forward that is gone, and the part of this year's loss that is. */
  lost: Cents
  lostCurrent: Cents
  /** At the end of the year, the loss of the year included. */
  closing: Cents
  /** Part of it that is bound to the business (§ 8d KStG). */
  bound: Cents
  /** Hidden reserves that no loss has used, for the interest carried forward; null when everything stays. */
  reservesLeft: Cents | null
  laws: string[]
  warnings: string[]
}

/** Loss deduction of a corporation, also when its shares change hands or its business ends (§§ 8c, 8d KStG, § 10a Satz 10, 11 GewStG). */
export function lossDeduction({ forward, income, limit, change, continued }: LossInput): LossResult {
  const warnings: string[] = []
  const laws: string[] = []
  let bound = Math.min(continued?.forward ?? 0, forward)
  let lost = 0
  if (bound && continued!.ended) {
    lost = Math.max(0, bound - continued!.reserves)
    bound -= lost
    laws.push('§ 8d Abs. 2 KStG')
    if (lost) warnings.push(`Der fortführungsgebundene Verlustvortrag geht mit ${formatEuro(lost)} unter. Erhalten bleibt er nur bis zu den stillen Reserven am Ende des Vorjahrs (§ 8d Abs. 2 Satz 1 KStG).`)
  }
  const open = forward - lost
  const year = Math.max(0, -income)
  const harmful = change !== undefined && !(change.percent !== undefined && change.percent <= 50)
  if (change && !harmful) warnings.push('Bis zu 50 % der Anteile in fünf Jahren bleibt der Verlust erhalten (§ 8c Abs. 1 Satz 1 KStG).')
  if (!harmful) {
    const used = Math.min(open, limit)
    return { used, lost, lostCurrent: 0, closing: open - used + year, bound: Math.max(0, bound - used), reservesLeft: null, laws, warnings }
  }

  const { keeps, law, note } = claim(change)
  if (note) warnings.push(note)
  // Profit earned until the acquisition still takes up the old loss, a loss of these months goes with it (BMF of 28.11.2017, Rn. 33 to 35).
  const part = change.until === undefined || !income ? change.part : Math.min(1, Math.max(0, change.until / income))
  if (change.until && income && change.until > 0 !== income > 0) warnings.push('Bis zum Erwerb war das Ergebnis anders als im ganzen Jahr. Ein Verlust dieser Monate erhöht dann das Einkommen des Rests; das bitte von Hand prüfen (BMF vom 28.11.2017, Rn. 33).')
  const before = Math.min(open, limit, Math.round(Math.max(0, income) * part))
  const current = Math.round(year * part)
  const unused = open - before + current
  const reserves = keeps === 'reserves' ? hiddenReserves(change.reserves ?? { shares: 0, assets: 0, equity: 0, untaxed: 0 }) : 0
  const kept = keeps === 'all' ? unused : Math.min(unused, reserves)
  const keptCurrent = Math.min(current, kept)
  const gone = open - before - (kept - keptCurrent)
  laws.push(...(law ? [law] : []), ...(kept < unused ? ['§ 8c Abs. 1 Satz 1 KStG'] : []))
  if (keeps === 'reserves') warnings.push(`Stille Reserven von ${formatEuro(reserves)} erhalten ${formatEuro(kept)} des Verlusts (§ 8c Abs. 1 Satz 5 bis 8 KStG).${(change.reserves?.equity ?? 0) < 0 ? ' Bei negativem Eigenkapital zählt der gemeine Wert des Betriebsvermögens, nicht der Kaufpreis.' : ''}`)
  if (kept < unused && change.rescue === 'none') warnings.push(`Es gehen ${formatEuro(unused - kept)} Verlust unter. Vorher prüfen: Konzernklausel, stille Reserven, Sanierung und den Antrag nach § 8d KStG.`)
  const usable = before + kept - keptCurrent
  const used = Math.min(usable, limit)
  const closing = usable - used + year - (current - keptCurrent)
  const all = keeps === 'all' && change.rescue === 'continued'
  return { used, lost: lost + gone, lostCurrent: current - keptCurrent, closing, bound: all ? closing : Math.min(closing, Math.max(0, bound - gone - used)), reservesLeft: keeps === 'all' ? null : reserves - kept, laws, warnings }
}
