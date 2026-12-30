import law from '../../data/closing.json' with { type: 'json' }
import type { LegalForm } from '../../server/module.ts'
import type { Cents } from '../money.ts'
import type { Entity } from './entity.ts'

/** Accounts of very large undertakings outside the company law (PublG as read on 29 December 2026). */
export interface PublicityFigures {
  /** Without excise duties owed (§ 1 Abs. 2 Satz 1). */
  total: Cents
  /** Of the twelve months before the date, without excise duties. */
  revenue: Cents
  /** A twelfth of the month-end numbers, with trainees and people abroad. */
  employees: number
}
export const publicityLimits = law.publicity.value as PublicityFigures
/** Marks of § 1 Abs. 1 that are exceeded on one date. */
export const publicityMarks = (f: PublicityFigures): number => (['total', 'revenue', 'employees'] as const).filter((k) => f[k] > publicityLimits[k]).length

export interface PublicityDate {
  marks: number
  /** A whole business came over in the year that had two marks on its last two dates (§ 2 Abs. 1 Satz 2). */
  takeover: boolean
  /** Capital-market oriented (§ 1 Abs. 3). */
  listed: boolean
}
/** What was so before the first date in the books: 1 or 2 dates in a row with two marks, 3: the duty was there. */
export type Earlier = 0 | 1 | 2 | 3
export interface PublicityResult {
  duty: boolean
  /** Dates in a row with two marks. */
  met: number
  /** The register has to be told (§ 2 Abs. 2). */
  declare: boolean
}

/** Begins with the third date in a row and ends with the third in a row without two marks (§ 2 Abs. 1). */
export function publicityDates(dates: PublicityDate[], earlier: Earlier): PublicityResult[] {
  let [duty, met, off] = [earlier === 3, earlier as number, 0]
  let fresh = earlier !== 3
  return dates.map((d) => {
    if (d.marks >= 2) {
      if (met === 0) fresh = !duty
      met++
      off = 0
      if (met >= 3 || d.takeover) duty = true
    } else {
      met = 0
      if (++off >= 3) duty = false
    }
    return { duty: duty || d.listed, met, declare: d.marks >= 2 && fresh && met <= 3 && !d.listed }
  })
}

export type Coverage = { kind: 'always' | 'never' } | { kind: 'if'; question: string }
const questions: Partial<Record<LegalForm, string>> = {
  verein: 'Ist der Zweck des Vereins auf einen wirtschaftlichen Geschäftsbetrieb gerichtet?',
  stiftung: 'Betreibt die Stiftung ein Gewerbe?',
  bga: 'Ist der Träger Kaufmann und weder Gemeinde noch Gemeinde- oder Zweckverband?',
}
/** § 3: companies and cooperatives have rules of their own; a GbR, a partnership of professionals and a free profession are no merchants. */
export function publicityCoverage(form: LegalForm): Coverage {
  if (['einzelunternehmen', 'ohg', 'kg'].includes(form)) return { kind: 'always' }
  const question = questions[form]
  return question ? { kind: 'if', question } : { kind: 'never' }
}

export interface PublicityRule {
  title: string
  law: string
  text: string
}
/** What the duty means for this client. */
export function publicityRules(e: Entity, o: { listed: boolean }): PublicityRule[] {
  const merchant = e.law === 'merchant'
  const sole = e.form === 'einzelunternehmen'
  const months = o.listed ? 'vier Monate' : 'ein Jahr'
  const elects = sole ? 'Den Abschlussprüfer bestellt die Inhaberin oder der Inhaber selbst.' : merchant ? 'Den Abschlussprüfer wählen die Gesellschafter, wenn Gesetz oder Vertrag nichts anderes vorsehen.' : `Den Abschlussprüfer wählt der Aufsichtsrat. Gibt es keinen, bestellt ihn ${e.organ.nom}.`
  return [
    { title: 'Abschluss in drei Monaten', law: '§ 5 Abs. 1 PublG', text: `Gegliedert wie bei einer großen Kapitalgesellschaft, ohne Erleichterungen nach der Größe und mit latenten Steuern.${merchant ? ' Die Gewinn- und Verlustrechnung darf den eigenen Regeln des Unternehmens folgen (§ 5 Abs. 5 PublG).' : ''}` },
    ...(merchant ? [{ title: 'Kein Privatvermögen', law: '§ 5 Abs. 4 PublG', text: `Was ${sole ? 'der Inhaberin oder dem Inhaber' : 'den Gesellschaftern'} privat gehört, steht nicht in der Bilanz, und Erträge und Aufwendungen daraus nicht in der Gewinn- und Verlustrechnung.` }] : []),
    ...(!merchant ? [{ title: 'Anhang und Lagebericht', law: '§ 5 Abs. 2 PublG', text: 'Beide sind Pflicht, der Anhang mit fast allen Angaben einer großen Kapitalgesellschaft.' }]
      : o.listed ? [{ title: 'Anhang, Lagebericht, Kapitalflussrechnung und Eigenkapitalspiegel', law: '§ 5 Abs. 2a PublG', text: 'Wer am Kapitalmarkt auftritt, braucht sie auch als Kaufmann.' }] : []),
    { title: 'Abschlussprüfung', law: '§ 6, § 10 PublG', text: `${elects} Ohne Prüfung ist der Abschluss nichtig.` },
    { title: 'Offenlegung', law: '§ 9 Abs. 1 PublG, § 325 HGB', text: `Spätestens ${months} nach dem Stichtag beim Unternehmensregister, ohne Kürzungen nach der Größe. Sonst droht ein Ordnungsgeld (§ 21 PublG).` },
    ...(merchant ? [{ title: 'Was im Haus bleiben darf', law: sole ? '§ 9 Abs. 2 PublG' : '§ 9 Abs. 2, § 9 Abs. 3 PublG', text: `Die Gewinn- und Verlustrechnung und der Beschluss über das Ergebnis, wenn eine Anlage zur Bilanz Umsatz, Erträge aus Beteiligungen, Personalaufwand, Methoden und Arbeitnehmerzahl nennt.${sole ? '' : ' Das Eigenkapital darf in einem Posten stehen.'}` }] : []),
  ]
}
