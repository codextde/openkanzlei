import { formatEuro } from '../../../core/money.ts'
import { type ClassResult, compareClasses, type Earner, isPapYear } from '../../../core/tax/taxClass.ts'
import type { Client } from '../../module.ts'
import type { Outcome } from './figures.ts'
import { type ClassPair, classPairs } from './forms/taxClass.ts'
import type { Person, Reader } from './forms/types.ts'
import type { Hint } from './hints.ts'

type Add = (level: Hint['level'], topic: string, text: string) => void

function earner(r: Reader, p: Person, c: Client): Earner {
  const e = r.one('income', p)
  const pension = e.money('pension')
  return {
    gross: e.money('gross'), insured: !e.flag('noPensionScheme'), supplement: e.number('supplement'), childless: e.flag('childless'), saxony: c.state === 'SN',
    private: e.text('health') === 'private' ? { premium: e.money('premium'), subsidy: e.money('subsidy') } : null,
    ...(pension && e.number('pensionYear') ? { pension: { amount: pension, year: e.number('pensionYear'), month: e.money('pensionMonth'), extra: e.money('pensionExtra') } } : {}),
  }
}
function compared(r: Reader, c: Client, year: number): ClassResult | null {
  if (!isPapYear(year) || (['A', 'B'] as const).some((p) => !r.one('income', p).money('gross'))) return null
  return compareClasses(year, earner(r, 'A', c), earner(r, 'B', c))
}
const order = Object.keys(classPairs) as ClassPair[]

/** Wage tax of the year for every combination; what counts in the end is the income tax return. */
export function taxClassOutcome(r: Reader, c: Client, year: number): Outcome | null {
  const result = compared(r, c, year)
  if (!result) return null
  const label = (p: ClassPair) => (p === 'factor' ? `Lohnsteuer mit IV und IV, Faktor ${result.factor!.toLocaleString('de-DE', { minimumFractionDigits: 3 })}` : `Lohnsteuer mit ${classPairs[p]}`)
  return {
    steps: [], warnings: [], total: null, payable: null, lossForward: 0,
    headline: [...order.filter((p) => p !== 'factor' || result.factor).map((p) => ({ label: label(p), amount: result.pairs[p].total })), { label: 'Einkommensteuer auf beide Löhne, geschätzt', amount: result.splitting }],
  }
}

export function taxClassHints(r: Reader, c: Client, year: number, add: Add): void {
  const wish = r.one('wish')
  const want = wish.text('want') as ClassPair | ''
  if (!want) add('wrong', 'person', 'Die gewünschten Steuerklassen fehlen.')
  if (want && want === wish.text('now')) add('check', 'person', 'Bisherige und gewünschte Steuerklassen sind gleich.')
  if (wish.flag('alone') && !(want === 'four-four' && ['three-five', 'five-three'].includes(wish.text('now')))) add('wrong', 'person', 'Allein geht nur der Wechsel von III und V nach IV und IV. Sonst unterschreiben beide (§ 38b Abs. 3 EStG).')
  if (want === 'three-five' || want === 'five-three') add('check', 'person', 'Mit III und V müssen beide eine Einkommensteuererklärung abgeben (§ 46 Abs. 2 Nr. 3a EStG). Klasse V senkt auch Elterngeld, Krankengeld und Arbeitslosengeld dieser Person.')
  if (want === 'factor') add('check', 'person', 'Der Faktor gilt höchstens zwei Jahre und führt zur Pflicht, eine Einkommensteuererklärung abzugeben (§ 39f Abs. 1, § 46 Abs. 2 Nr. 3a EStG).')
  const result = compared(r, c, year)
  if (!result) return add(want === 'factor' ? 'wrong' : 'check', 'faktor', want === 'factor' ? 'Für den Faktor braucht das Finanzamt den Jahreslohn beider Personen.' : 'Mit dem Jahreslohn beider Personen zeigt das Programm, was jede Verbindung kostet.')
  if (want === 'factor' && !result.factor) add('wrong', 'faktor', 'Ein Faktor unter 1 ergibt sich nicht. Dann bleibt es bei IV und IV (§ 39f Abs. 1 Satz 1 EStG).')
  const best = order.reduce((a, b) => (result.pairs[b].total < result.pairs[a].total ? b : a))
  if (want && result.pairs[want].total > result.pairs[best].total) add('tip', 'faktor', `Am wenigsten Lohnsteuer kostet ${classPairs[best]}: ${formatEuro(result.pairs[want].total - result.pairs[best].total)} weniger im Jahr. Die Steuer am Jahresende bleibt gleich.`)
}
