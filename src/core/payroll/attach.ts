import table from '../../data/lohn/pfaendung.json' with { type: 'json' }
import type { Cents } from '../money.ts'
import type { ClaimKind } from './record.ts'

const period = (month: string) => {
  const day = `${month}-01`
  return table.perioden.find((p) => p.ab <= day && p.bis >= day) ?? (day < table.perioden[0]!.ab ? table.perioden[0]! : table.perioden.at(-1)!)
}
/** Part of the Christmas bonus that cannot be attached (§ 850a Nr. 4 ZPO). */
export const exemptBonus = (month: string): Cents => period(month).weihnachtsgeldMax

/** Attachable part of a monthly net pay (§ 850c ZPO). */
export function attachable(net: Cents, dependants: number, month: string): Cents {
  const p = period(month).monat
  const above = Math.max(0, net - p.hoechstbetrag)
  const x = Math.floor(Math.min(net, p.hoechstbetrag) / p.rundung) * p.rundung
  const n = Math.min(dependants, 5)
  const free = p.grundbetrag + (n >= 1 ? p.ersteperson : 0) + Math.max(0, n - 1) * p.weitereperson
  const tenths = 7 - (n >= 1 ? 2 : 0) - Math.max(0, n - 1)
  return Math.floor((Math.max(0, x - free) * tenths) / 10 + 0.5) + above
}

export interface Claim {
  id: number
  kind: ClaimKind
  creditor: string
  reference: string | null
  /** Day it reached the employer; the earlier one goes first. */
  served: string
  dependants: number
  /** What is still owed; null for claims without an end. */
  open: Cents | null
  /** Fixed monthly amount, when agreed. */
  monthly: Cents | null
  /** Support (§ 850d ZPO): what the court leaves the debtor. */
  exempt: Cents | null
  iban: string | null
  bic: string | null
}
export interface ClaimShare {
  claim: Claim
  amount: Cents
  how: string[]
}

/** Shares the attachable pay between creditors: first come, first served; support reaches further. */
export function shareClaims(net: Cents, cash: Cents, claims: Claim[], month: string, euro: (c: Cents) => string): ClaimShare[] {
  let taken = 0
  return [...claims]
    .sort((a, b) => a.served.localeCompare(b.served) || a.id - b.id)
    .flatMap((claim) => {
      const support = claim.kind === 'support' && claim.exempt !== null
      const limit = support ? Math.max(0, net - claim.exempt!) : attachable(net, claim.dependants, month)
      const free = Math.max(0, Math.min(limit, cash) - taken)
      const amount = Math.min(free, claim.open ?? free, claim.monthly ?? free)
      if (amount <= 0) return []
      const how = [
        support ? `Pfändbares Netto ${euro(net)}, dem Schuldner bleiben ${euro(claim.exempt!)}` : `Pfändbares Netto ${euro(net)}, ${claim.dependants} Unterhaltspflichten: ${euro(limit)} nach der Tabelle zu § 850c ZPO`,
        ...(taken ? [`Davon gehen ${euro(taken)} an Gläubiger, die früher zugestellt haben`] : []),
        ...(claim.open !== null ? [`Offene Forderung ${euro(claim.open)}`] : []),
      ]
      taken += amount
      return [{ claim, amount, how }]
    })
}
