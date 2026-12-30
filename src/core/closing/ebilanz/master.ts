import type { OwnKind } from '../../tax/legalForms.ts'
import type { ReportForm } from './taxonomy.ts'

export type Revision = 'E' | 'B' | 'G' | 'BG' | 'I'
export const revisions: Record<Revision, string> = { E: 'erstmalig', B: 'berichtigt', G: 'geändert', BG: 'berichtigt und geändert', I: 'gleiche Werte, genauer aufgegliedert' }
export type IncomeKind = 'trade' | 'selfEmployment' | 'forestryAndAgriculture'
export const incomeKinds: Record<IncomeKind, string> = { trade: 'Einkünfte aus Gewerbebetrieb', selfEmployment: 'Einkünfte aus selbständiger Arbeit', forestryAndAgriculture: 'Einkünfte aus Land- und Forstwirtschaft' }
/** The kinds of income of the tax returns that have a profit, and so an E-Bilanz (§ 2 Abs. 2 Satz 1 Nr. 1, § 5b EStG). */
export const profitKinds: Record<IncomeKind, OwnKind> = { trade: 'trade', selfEmployment: 'free', forestryAndAgriculture: 'farm' }
export const incomeKindOf = (kind: OwnKind | null | undefined): IncomeKind | null => (Object.keys(profitKinds) as IncomeKind[]).find((k) => profitKinds[k] === kind) ?? null

export interface MasterPartner {
  key: string
  /** Number in the annex FB of the Feststellung. */
  number: number | null
  name: string
  firstName: string | null
  person: 'natural' | 'corporation' | 'partnership'
  liability: 'unlimited' | 'limited' | 'none'
  taxNumber: string | null
  taxId: string | null
  businessId: string | null
  numerator: number
  denominator: number
  specialBalance: boolean
  supplementaryBalance: boolean
}
/** Master data of the GCD module. */
export interface Master {
  /** Only a final report fulfils the duty to file (§ 5b EStG). */
  final: boolean
  revision: Revision
  created: string
  start: string
  end: string
  previous: { start: string; end: string } | null
  name: string
  legal: { code: string; label: string }
  street: string
  houseNo: string
  zip: string
  city: string
  taxNumber: string
  taxId: string | null
  businessId: string | null
  taxOffice: string
  business: string
  income: IncomeKind
  option1a: boolean
  partners: MasterPartner[]
  /** The partnership a partner's own balance sheet belongs to. */
  partnership?: { kind: 'SB' | 'EB'; name: string; taxNumber: string; businessId: string | null; taxOffice: string; end: string }
}

/** Legal form in the code list of the taxonomy. */
export const legalCodes: Record<string, { code: string; label: string }> = {
  einzelunternehmen: { code: 'EUN', label: 'Einzelunternehmen' }, freiberufler: { code: 'FB', label: 'Angehöriger der freien Berufe' },
  gbr: { code: 'GBR', label: 'Gesellschaft bürgerlichen Rechts' }, ohg: { code: 'OHG', label: 'Offene Handelsgesellschaft' }, kg: { code: 'KG', label: 'Kommanditgesellschaft' },
  gmbh_co_kg: { code: 'GKG', label: 'GmbH & Co. Kommanditgesellschaft' }, partg: { code: 'PG', label: 'Partnerschaftsgesellschaft' },
  gmbh: { code: 'GMBH', label: 'Gesellschaft mit beschränkter Haftung' }, ug: { code: 'UG', label: 'Unternehmergesellschaft (haftungsbeschränkt)' }, ag: { code: 'AG', label: 'Aktiengesellschaft' },
  eg: { code: 'EG', label: 'Eingetragene Genossenschaft' }, verein: { code: 'EV', label: 'Eingetragener Verein' }, stiftung: { code: 'ST', label: 'Stiftung bürgerlichen Rechts' }, bga: { code: 'GK', label: 'Gebietskörperschaft' },
}

function missingPartner(m: Master): { field: string; text: string }[] {
  const [p, group] = [m.partners[0]!, m.partnership!]
  return [
    ...(/^\d{13}$/.test(group.taxNumber) ? [] : [{ field: 'taxNumber', text: 'Die Steuernummer der Gesellschaft fehlt oder passt nicht zum Bundesland.' }]),
    ...(p.taxNumber || p.taxId || p.businessId ? [] : [{ field: 'partners', text: `${p.name}: Steuernummer oder Identifikationsnummer fehlt.` }]),
    ...(p.taxNumber && p.taxNumber === group.taxNumber ? [{ field: 'partners', text: `${p.name}: Das ist die Steuernummer der Gesellschaft. Hier steht die eigene.` }] : []),
    ...(p.number ? [] : [{ field: 'partners', text: `${p.name}: Die Nummer laut Anlage FB fehlt.` }]),
    ...(m.business ? [] : [{ field: 'business', text: 'Der Gegenstand des Unternehmens fehlt.' }]),
  ]
}

/** What is missing before a report can be final, as field and sentence. */
export function missingMaster(m: Master, form: ReportForm): { field: string; text: string }[] {
  if (m.partnership) return missingPartner(m)
  const out: { field: string; text: string }[] = []
  const need = (ok: unknown, field: string, text: string) => void (ok || out.push({ field, text }))
  need(m.name, 'name', 'Der Name des Unternehmens fehlt.')
  need(/^\d{13}$/.test(m.taxNumber), 'taxNumber', 'Die Steuernummer fehlt oder passt nicht zum Bundesland.')
  need(/^\d{4}$/.test(m.taxOffice), 'taxOffice', 'Das Finanzamt fehlt.')
  need(m.street, 'street', 'Die Straße fehlt.')
  need(m.houseNo, 'houseNo', 'Die Hausnummer fehlt.')
  need(/^\d{5}$/.test(m.zip), 'zip', 'Die Postleitzahl fehlt.')
  need(m.city, 'city', 'Der Ort fehlt.')
  need(m.business, 'business', 'Der Gegenstand des Unternehmens fehlt.')
  if (form === 'EU') return out
  need(m.partners.length || m.legal.code === 'GK', 'partners', 'Es sind keine Gesellschafter erfasst.')
  for (const p of m.partners) need(p.taxNumber || p.taxId || p.businessId, 'partners', `${p.name}: Steuernummer oder Identifikationsnummer fehlt.`)
  return out
}
