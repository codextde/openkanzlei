import { addDays, addMonths, year as yearOf } from '../../../core/dates.ts'
import type { Client } from '../../module.ts'
import type { Reader, Suggestions } from './forms/types.ts'
import type { Hint } from './hints.ts'
import { Filler, putAddress } from './registrationData.ts'

type Add = (level: Hint['level'], topic: string, text: string) => void

export function optionData(c: Client, year: number): Suggestions {
  const f = new Filler()
  f.one('applicant', 'name', c.name)
  putAddress(f, 'applicant', c)
  f.one('applicant', 'taxNumber', c.taxNumber)
  f.one('applicant', 'register', [c.registerCourt, c.registerNumber].filter(Boolean).join(', ') || null)
  f.one('option', 'kind', 'option', 'Üblich')
  f.one('option', 'from', `${year + 1}-01-01`, 'Beginn des nächsten Jahres')
  return f.suggestions
}
/** One month before the start of the fiscal year, § 1a Abs. 1 Satz 2 KStG: for 1 January that is 30 November. */
export const optionDue = (r: Reader): string | null => {
  const from = r.one('option').date('from')
  return from ? addDays(addMonths(from, -1), -1) : null
}
export function optionHints(c: Client, r: Reader, add: Add): void {
  const o = r.one('option')
  const say = (level: Hint['level'], text: string) => add(level, 'antrag', text)
  if (!o.has('from')) say('wrong', 'Das Wirtschaftsjahr fehlt, ab dem die Option gelten soll.')
  if (!o.flag('consent')) say('wrong', 'Die Zustimmung der Gesellschafter fehlt.')
  if (c.legalForm === 'gbr' && !c.registerNumber) say('wrong', 'Eine GbR kann nur optieren, wenn sie im Gesellschaftsregister steht (§ 1a Abs. 1 Satz 1 KStG).')
  if (o.text('kind') === 'back') return
  if (c.profitMethod === 'euer') say('check', 'Nach der Option muss die Gesellschaft bilanzieren. Eine Einnahmenüberschussrechnung ist nicht mehr möglich (§ 1a Abs. 3 Satz 6 KStG).')
  say('check', 'Die Option gilt steuerlich als Formwechsel. Für den Ansatz zu Buchwerten braucht es einen eigenen Antrag (§ 1a Abs. 2 KStG, § 20 Abs. 2 UmwStG); ein begünstigter nicht entnommener Gewinn wird nachversteuert (§ 34a Abs. 6 EStG).')
  if (o.has('from')) say('tip', `Sobald der Antrag als abgegeben vermerkt ist, rechnet das Programm ab ${yearOf(o.date('from')!)} mit Körperschaftsteuer statt mit der Feststellung.`)
}
