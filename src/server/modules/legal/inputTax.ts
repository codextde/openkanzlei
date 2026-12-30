import { suggested } from '../../../core/industry/packs.ts'
import { today, year } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { activePacks } from '../industry/store.ts'
import { vatSettings } from '../vat/service.ts'
import { splitView } from '../vat/split.ts'
import type { MatterRow } from './base.ts'

export interface InputTax {
  /** The client deducts the VAT on the costs, so the other side pays them net (§ 104 Abs. 2 S. 3 ZPO). */
  deducts: boolean
  /** Why a person should decide; null when it is clear. */
  doubt: string | null
}
const clear = (deducts: boolean): InputTax => ({ deducts, doubt: null })
/** A few percent of the other kind of turnover change nothing for the costs of a lawsuit. */
const minor = 5

/** Percent of the turnover with input tax deduction, this year and the last; null without turnover. */
function shareInBooks(db: Db, client: Client): number | null {
  const now = year(today())
  const turnover = [now - 1, now].map((y) => splitView(db, client, `${y}-12`).suggested)
  const [taxed, free] = [turnover.reduce((s, t) => s + t.withDeduction, 0), turnover.reduce((s, t) => s + t.without, 0)]
  return taxed + free > 0 ? (Math.max(0, taxed) / (Math.max(0, taxed) + Math.max(0, free))) * 100 : null
}

/** § 15 UStG: normal VAT means deduction, except for private matters, exempt turnover (§ 4 UStG) and what a town or an association does outside its business. What the matter says goes first. The VAT ID says nothing, many businesses have none. */
export function inputTaxOf(db: Db, client: Client, matter: Pick<MatterRow, 'inputTax' | 'area'>): InputTax {
  if (matter.inputTax !== null) return clear(matter.inputTax === 1)
  if (['einzelunternehmen', 'freiberufler', 'privat'].includes(client.legalForm) && ['family', 'inheritance'].includes(matter.area)) return clear(false)
  if (client.legalForm === 'kommune') return { deducts: false, doubt: 'Eine Kommune zieht Vorsteuer nur für ihre Betriebe ab (§ 2b, § 15 UStG).' }
  if (client.vatMethod === 'none') return clear(false)
  const { share } = vatSettings(client)
  const key = share[year(today())] ?? share[year(today()) - 1]
  const percent = key ?? shareInBooks(db, client)
  if (client.legalForm === 'verein' || client.legalForm === 'stiftung') return { deducts: percent === null || percent >= 50, doubt: `${client.legalForm === 'verein' ? 'Ein Verein' : 'Eine Stiftung'} zieht Vorsteuer nur für den steuerpflichtigen Betrieb ab, nicht für den ideellen Bereich (§ 15 UStG).` }
  if (percent !== null) {
    if (percent <= minor || percent >= 100 - minor) return clear(percent > 50)
    return { deducts: percent >= 50, doubt: `${key === undefined ? 'Nach den Umsätzen in den Büchern' : 'Nach dem Vorsteuerschlüssel'} zieht der Mandant ${Math.round(percent)} % der Vorsteuer ab (§ 15 Abs. 4 UStG).` }
  }
  const packs = new Set([...activePacks(db, client.id), ...suggested(client)])
  if (packs.has('health') && !/apotheke|tier(arzt|ärzt)|sanitätshaus/i.test(`${client.industry ?? ''} ${client.name}`)) return { deducts: false, doubt: 'Heilbehandlung und Pflege sind meist steuerfrei (§ 4 Nr. 14 und 16 UStG), und in den Büchern stehen noch keine Umsätze.' }
  if (packs.has('estate')) return { deducts: false, doubt: 'Vermietung ist ohne Option steuerfrei (§ 4 Nr. 12, § 9 UStG), und in den Büchern stehen noch keine Umsätze.' }
  return clear(true)
}
