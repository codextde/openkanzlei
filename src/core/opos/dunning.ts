import { diffDays, type IsoDate } from '../dates.ts'
import type { Cents } from '../money.ts'

export interface DunItem {
  id: number
  dueDate: IsoDate
  open: Cents
  /** Level reached so far. */
  level: number
  /** Day of the letter for that level. */
  lastLetter: IsoDate | null
  blocked: boolean
}
export interface DunRule {
  days: number
}
export type Skip = 'partner' | 'item' | 'collection' | 'early' | 'waiting' | 'done' | 'small' | 'credit'

export interface DunLine {
  id: number
  level: number
  /** Goes up with this letter; the others are listed because they are still open. */
  raised: boolean
}

/** Which overdue items go into a letter and to which level. Above level 3 nothing follows. */
export function dunningLines(items: DunItem[], rules: DunRule[], asOf: IsoDate): DunLine[] {
  return items.flatMap((item) => {
    if (item.blocked || item.open <= 0 || item.dueDate >= asOf) return []
    const next = rules[item.level]
    const waited = item.level === 0 ? diffDays(item.dueDate, asOf) : item.lastLetter ? diffDays(item.lastLetter, asOf) : Number.POSITIVE_INFINITY
    const raised = next !== undefined && waited >= next.days
    if (!raised && item.level === 0) return []
    return [{ id: item.id, level: raised ? item.level + 1 : item.level, raised }]
  })
}

const legalForms = /\b(gmbh|ggmbh|ug|ag|kg|ohg|gbr|eg|se|kgaa|partg|partgmbb|ltd|limited|inc|llc|bv|srl|sa)\b|\b(e\.\s?v|e\.\s?k|s\.\s?r\.\s?l|b\.\s?v|s\.\s?a)\.|&/i
const trades = /büro|praxis|hotel|gasthof|restaurant|café|handel|werkstatt|betrieb|service|verlag|kanzlei|notariat|apotheke|autohaus|schule|gemeinde|stadt|landkreis|landratsamt|verein|stiftung|klinik/i
/** Rates and the flat fee depend on it. Without a sign of a business we take the lower rate. */
export const looksLikeConsumer = (name: string, vatId: string | null | undefined): boolean => !vatId && !legalForms.test(name) && !trades.test(name)
