import own from '../../data/ablaeufe.json'
import checklists from '../../data/checklists.json'
import { type Facts, holds } from '../closing/conditions.ts'
import { entityOf, fits, legalFormKeys } from '../closing/entity.ts'
import type { LegalForm } from '../../server/module.ts'

export interface ProcedureStep {
  title: string
  hint?: string
  /** lead, clerk, payroll, office. */
  role?: string
  /** Page in the app; ":clientId" is filled in: "/m/:clientId/ustva". */
  link?: string
  /** false: may stay open when the task is ticked off. */
  required?: boolean
  /** Legal forms the step is for; all when missing. */
  forms?: LegalForm[]
}
export interface Procedure {
  key: string
  name: string
  /** Kind of engagement it belongs to. */
  area: string
  description: string
  steps: ProcedureStep[]
}

interface Item {
  title: string
  detail: string
  who: string
  condition: string
  frequency?: string
  law?: string
  auto?: string
}
/** Legal forms a condition allows; what depends on the books counts as true, so the clerk decides. */
function formsOf(condition: string): LegalForm[] | undefined {
  if (!condition.includes('legal(')) return undefined
  const yes = () => true
  const facts = (form: LegalForm): Facts => ({ pos: yes, value: yes, flag: yes, size: yes, legal: (name) => fits(entityOf({ legalForm: form }), [name]) })
  return legalFormKeys.filter((form) => holds(condition, facts(form)))
}
const onlyLegal = /^(not )?legal\([^)]*\)$/

/** Pages where a check of the lists is done. */
const pages: Record<string, string> = {
  belege_erwartet: 'belege', erechnung_validierung: 'belege', bank_gleich_auszug: 'bank', unbestaetigte_vorschlaege: 'bank', opos_gleich_sammelkonto: 'op', frist_ustva: 'umsatzsteuer', zm_gleich_ustva: 'zm', afa_gebucht: 'anlagen/abschreibung', festgeschrieben: 'buchen', abweichung_vorjahr: 'bwa',
  kasse_negativ: 'kasse', lohn_gleich_fibu: 'lohn', offene_rueckfragen: 'anfragen', ust_verprobung: 'umsatzsteuer', verrechnungskonten_null: 'konten', anlagen_gleich_fibu: 'anlagen', steuerberechnung: 'steuern', ustid_geprueft: 'adressen', iban_geaendert: 'adressen', doppelte_rechnungen: 'belege',
  rechnung_pflichtangaben: 'belege', fehlende_dauerbuchung: 'wiederkehrend', steuerschluessel_konto: 'journal', rechnungen_um_stichtag: 'journal', rohgewinn_abweichung: 'kennzahlen', saldenvortrag_identisch: 'susa',
}
const step = (item: Item): ProcedureStep => {
  const forms = formsOf(item.condition)
  return {
    title: item.title,
    hint: [item.detail, item.law].filter(Boolean).join(' '),
    role: item.who === 'mandant' ? 'client' : 'clerk',
    link: item.auto && pages[item.auto] ? `/m/:clientId/${pages[item.auto]}` : undefined,
    required: (item.condition === 'always' || onlyLegal.test(item.condition)) && item.frequency !== 'quartal',
    forms,
  }
}

export const standardProcedures: Procedure[] = [
  { key: 'buchfuehrung', area: 'bookkeeping', name: 'Monatsbuchführung', description: 'Ein Monat von den Unterlagen bis zur Auswertung.', steps: (checklists.monthly as Item[]).map(step) },
  { key: 'jahresabschluss', area: 'accounts', name: 'Jahresabschluss', description: 'Von der Auftragsklärung bis zu Versand und Archiv.', steps: (checklists.yearEnd as Item[]).map(step) },
  ...own.procedures.map((p) => ({ ...p, steps: p.steps.map(({ title, hint, role, link, optional }: { title: string; hint?: string; role?: string; link?: string; optional?: boolean }) => ({ title, hint, role, link, required: !optional })) })),
]

export const stepsFor = (p: Pick<Procedure, 'steps'>, legalForm: LegalForm | null): ProcedureStep[] => p.steps.filter((s) => !s.forms || !legalForm || s.forms.includes(legalForm))
