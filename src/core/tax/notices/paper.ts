import { rowsOf } from './rows.ts'

export const papers = { assessment: 'Steuerbescheid', prepayment: 'Vorauszahlungsbescheid', interest: 'Zinsbescheid', late: 'Säumniszuschläge', reminder: 'Mahnung', statement: 'Kontoauszug' } as const
export type Paper = keyof typeof papers

/** What kind of paper it is, by its title. Null: none that belongs to the taxes. */
export function paperOf(text: string): Paper | null {
  const rows = rowsOf(text).slice(0, 60).map((r) => r.text)
  const title = (r: RegExp) => rows.some((t) => t.length < 90 && r.test(t))
  const all = rows.join('\n')
  if (title(/^((letzte|1\.|2\.) )?mahnung\b|zahlungserinnerung|^erinnerung\b|ankündigung der (zwangs)?vollstreckung|vollstreckungsankündigung/i)) return 'reminder'
  if (title(/bescheid/i)) {
    if (title(/^zinsbescheid/i) || /Bescheid[^\n]{0,60}\n?[^\n]{0,40}über (?:die )?(?:Festsetzung (?:der|von) )?Zinsen/i.test(all)) return 'interest'
    const advance = title(/vorauszahlungsbescheid|bescheid über (die )?(festsetzung (der|von) )?vorauszahlungen|^festsetzung der vorauszahlungen/i)
    return advance && !/verbleibende|Abzug vom Lohn|zu versteuerndes Einkommen|Hebesatz/i.test(all) ? 'prepayment' : 'assessment'
  }
  if (title(/abfragedatum|kontoauszug|steuerkonto|kontoabfrage|buchungsübersicht/i)) return 'statement'
  return title(/säumniszuschl/i) ? 'late' : null
}
