import { type Cents, formatEuro, round } from '../money.ts'

/** What goes on from the employer while a fund pays (§ 23c Abs. 1 SGB IV). */
export interface ReplacementPay {
  /** Calendar days with the benefit. */
  days: number
  /** Payments and benefits in kind of the employer for these days. */
  paid: Cents
  /** Part of the benefits in kind that is regular pay in the lines and has to leave the base. */
  inKind: Cents
  /** Net pay the days would have, and the net benefit; null: not known. */
  net: Cents
  benefit: Cents | null
  /** What contributions are due on. Then the days count as well. */
  charged: Cents
}
/** Small amounts never count, and an excess of up to 50 euros a month does not either. */
export const SMALL = 50_00

/** `names`: the benefits whose amount has to be entered; `sure`: the insurer pays by law, so it can follow later. A private daily benefit has to be known. */
export function replacementPay(i: { days: number; paid: Cents; inKind: Cents; net: Cents; benefit: Cents | null; sure: boolean; names?: string[] }): { pay: ReplacementPay; note: string | null } {
  const { sure, names = ['Krankengeld'], ...known } = i
  const result = (charged: Cents, note: string | null = null) => ({ pay: { ...known, charged }, note })
  const text = `Zahlungen neben der Leistung der Kasse von ${formatEuro(i.paid)}`
  if (i.paid <= SMALL) return result(0)
  if (i.benefit === null) {
    // Krankengeld is at most 90 percent of the net pay (§ 47 Abs. 1 Satz 2 SGB V).
    if (sure) return result(0, i.paid <= round(i.net * 0.1) + SMALL ? null : `${text}: Sie sind vorerst beitragsfrei. Bitte das ${names.join(' und das ')} am Tag, netto, mit Lohnart 6032 eintragen, dann prüft das Programm die Grenze (§ 23c SGB IV).`)
    return result(i.paid, `${text} sind beitragspflichtig, weil das Krankentagegeld der privaten Versicherung fehlt. Bitte mit Lohnart 6032 eintragen (§ 23c SGB IV).`)
  }
  const over = i.paid + i.benefit - i.net
  if (over <= SMALL) return result(0)
  const charged = Math.min(over, i.paid)
  return result(charged, `${text} und die Leistung von ${formatEuro(i.benefit)} liegen ${formatEuro(over)} über dem Nettoentgelt von ${formatEuro(i.net)}: ${formatEuro(charged)} sind beitragspflichtig (§ 23c SGB IV).`)
}
