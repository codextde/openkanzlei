import { hasChildBenefit, isThirdState, letterOf, quartersOf, stateName } from '../../../core/tax/est/states.ts'
import { spouseAbroad } from './est.ts'
import type { Entry, Reader, Value } from './forms/types.ts'
import type { Hint } from './hints.ts'

type Add = (level: Hint['level'], topic: string, text: string) => void
const shares = { 4: 'ganz', 3: 'zu drei Vierteln', 2: 'zur Hälfte', 1: 'zu einem Viertel' } as const
const sameChild = (a: Entry, b: Entry) => a.id !== b.id && a.has('birthDate') && a.date('birthDate') === b.date('birthDate') && a.name.trim().toLowerCase() === b.name.trim().toLowerCase()

/** Children and supported people in other states. */
export function familyHints(r: Reader, year: number, spouse: boolean, previous: Record<string, Value> | null, add: Add): void {
  const children = r.list('child')
  const apart = spouse && r.one('couple').text('assessment') === 'single' && !spouseAbroad(r)
  if (apart && children.some((c) => c.text('share') === 'full' || isThirdState(c.text('state')))) add('check', 'familie', 'Bei zwei Erklärungen bekommt jeder den halben Freibetrag. Wohnt der Ehepartner im Ausland, steht der ganze zu: Dann unter „Veranlagung“ angeben „Ehepartner nicht unbeschränkt steuerpflichtig“ (§ 32 Abs. 6 Satz 3 Nr. 1 EStG).')
  // 80 % of 6,000 (2024: two thirds) and 30 % of 16,666.67 reach the maximum of a child (§ 10 Abs. 1 Nr. 5, 9 EStG).
  if (apart) for (const c of children.filter((x) => x.money('childcare') > 600_000 || x.money('schoolFees') * 3 > 5_000_000)) add('check', 'familie', `${c.name || 'Kind'}: Der Höchstbetrag für Betreuung und Schulgeld gilt je Kind und Elternpaar nur einmal. Bei zwei Erklärungen zählt für jeden die Hälfte.${year <= 2026 ? ' Früher hat das Programm ihn zweimal angesetzt. Ist die Erklärung schon abgegeben, bitte prüfen und berichtigen.' : ''}`)
  for (const c of children.filter((x) => x.has('state') && x.text('state') !== 'DE')) {
    childAbroad(c, children, year, spouse, add)
    if (previous?.[c.path('monthsThere')] && !c.has('monthsThere')) add('check', 'familie', `${c.name || 'Kind'} ist ${year - 1} umgezogen. Bitte prüfen, ob es ${year} das ganze Jahr dort lebt (${stateName(c.text('state'))}); sonst den Staat ändern.`)
  }
  for (const s of r.list('support')) {
    const name = s.name || 'Unterstützte Person'
    const quarters = quartersOf(s.text('state'), year)
    if (quarters < 4) add('tip', 'belastungen', `${name}: Der Höchstbetrag zählt ${shares[quarters]} (${stateName(s.text('state'))}, ${letterOf(year)}).`)
    else if (!s.has('state') && ['1', '2', '3'].includes(s.text('country'))) add('check', 'belastungen', `${name}: Bitte den Staat wählen. Dann richtet sich der Höchstbetrag nach der Liste für ${year}; bis dahin gilt der frühere Eintrag.`)
  }
}

function childAbroad(c: Entry, children: Entry[], year: number, spouse: boolean, add: Add): void {
  const state = c.text('state')
  const quarters = quartersOf(state, year)
  const from = `${stateName(state)}, ${letterOf(year)}`
  const name = c.name || 'Kind'
  const all = c.has('months') ? c.number('months') : 12
  const there = c.has('monthsThere') ? Math.min(all, c.number('monthsThere')) : all
  const moved = there < all
  if (children.some((x) => sameChild(c, x))) add('check', 'familie', `${name} ist zweimal eingetragen. Freibetrag und Kindergeld werden je Kind und Jahr verglichen: Bitte nur einen Eintrag behalten und dort „Monate dort“ ausfüllen.`)
  if (isThirdState(state)) {
    const before = quarters < 4 ? 'Früher hat das Programm sie nicht gekürzt und das deutsche Kindergeld gegengerechnet.' : hasChildBenefit(state) ? '' : 'Früher hat das Programm das deutsche Kindergeld gegengerechnet.'
    add('tip', 'familie', `${name}: Die Freibeträge zählen für ${moved ? `${there} von ${all} Monaten` : 'ein Kind in diesem Staat'} ${shares[quarters]} (${from}).${year <= 2026 && before ? ` ${before} Ist die Erklärung schon abgegeben, bitte prüfen und berichtigen.` : ''}`)
    if (!c.has('familyBenefit')) {
      if (hasChildBenefit(state)) add('tip', 'familie', `${name}: Das deutsche Kindergeld ist gegengerechnet, denn es wird auch für Kinder in der Schweiz gezahlt. Besteht kein Anspruch darauf, bitte die Familienleistung von dort eintragen, sonst 0.`)
      else add('check', 'familie', `${name}: Deutsches Kindergeld ist ${moved ? 'für die Monate dort ' : ''}nicht gegengerechnet, weil es für Kinder außerhalb von EU, EWR und der Schweiz meist keines gibt (§ 63 Abs. 1 Satz 6 EStG). Familienleistungen von dort oder nach einem Abkommen bitte eintragen, sonst 0.`)
    }
    if (!spouse && !c.has('share')) add('check', 'familie', `${name}: Gerechnet ist der halbe Freibetrag. Ist der andere Elternteil nicht in Deutschland steuerpflichtig, steht der ganze zu (§ 32 Abs. 6 Satz 3 Nr. 1 EStG).`)
    if (!moved && (c.number('degree') || c.flag('helpless'))) add('check', 'familie', `${name}: Der Pauschbetrag für Behinderung zählt nicht mit. Übertragen kann ihn nur ein Kind, das in Deutschland als unbeschränkt steuerpflichtig behandelt wird (R 33b Abs. 3 EStR).`)
    if (moved && c.number('training')) add('tip', 'familie', `${name}: Von den Monaten auswärts in Ausbildung sind zuerst die Monate dort gerechnet und gekürzt.`)
  }
  if (quarters < 4 && c.money('childcare')) add(moved ? 'check' : 'tip', 'familie', `${name}: Der Höchstbetrag für Kinderbetreuung zählt ${shares[quarters]} (${from}).${moved ? ` Gekürzt sind nur die ${there} Monate dort; für einen Umzug im Jahr gibt es dazu keine Regel des Ministeriums.` : ''}`)
  if (c.number('alone') > 12 - there) add('check', 'familie', `${name}: Den Entlastungsbetrag für Alleinerziehende gibt es nur für Monate, in denen das Kind zu Ihrem Haushalt gehört (§ 24b Abs. 1 EStG). Bitte prüfen, ob das für ein Kind im Ausland stimmt.`)
}
