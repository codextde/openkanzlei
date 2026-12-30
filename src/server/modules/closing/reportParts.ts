import { entityOf, hasSizes } from '../../../core/closing/entity.ts'
import type { SizeClass } from '../../../core/closing/size.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { legalGroup } from '../reports/data.ts'
import { publicityDuty, type PublicityFacts } from './publicity.ts'
import { clientOf, closingData, saveClosingData } from './store.ts'

export const partNames = {
  bericht: 'Erstellungsbericht', grafik: 'Zahlen im Bild', bescheinigung: 'Bescheinigung', bilanz: 'Bilanz', guv: 'Gewinn- und Verlustrechnung', eur: 'Einnahmenüberschussrechnung', unterBilanz: 'Angaben unter der Bilanz', anlage: 'Anlage zur Bilanz', anlagen: 'Anlagenspiegel', aveuer: 'Anlage AVEÜR',
  verbindlichkeiten: 'Verbindlichkeitenspiegel', rueckstellungen: 'Rückstellungsspiegel', ruecklagen: 'Rücklagen für neue Anlagen', kapital: 'Kapitalkontenentwicklung', partner: 'Sonder- und Ergänzungsbilanzen', anhang: 'Anhang', lage: 'Lagebericht', nachweis: 'Kontennachweis',
} as const
export type PartKey = keyof typeof partNames
export type Assurance = 'none' | 'without' | 'plausibility' | 'comprehensive'
export const assuranceNames: Record<Assurance, string> = { none: 'ohne Bescheinigung', without: 'Bescheinigung ohne Beurteilungen', plausibility: 'Bescheinigung mit Plausibilitätsbeurteilungen', comprehensive: 'Bescheinigung mit umfassenden Beurteilungen' }

export interface ReportSettings {
  method: 'gkv' | 'ukv'
  /** Rows 1 to 5 as Rohergebnis (§ 276 HGB). */
  gross: boolean
  /** Show every row although the size class allows less. */
  full: boolean
  assurance: Assurance
  parts: Partial<Record<PartKey, boolean>>
}
/** With what the Publizitätsgesetz asks of this year; null for nearly everybody. */
export interface ReportRules extends ReportSettings {
  publicity: PublicityFacts | null
}
export const reportSettings = (db: Db, fy: FiscalYear): ReportRules => ({ ...closingData<ReportSettings>(db, fy, 'report', { method: 'gkv', gross: false, full: false, assurance: 'without', parts: {} }), publicity: publicityDuty(db, clientOf(db, fy), fy) })
export const saveReportSettings = (db: Db, fy: FiscalYear, settings: ReportSettings) => saveClosingData(db, fy, 'report', settings)

/** Parts that this client and size class needs, and the ones it could add. */
export function partsOf(client: Client, size: SizeClass | null, settings: ReportRules): Record<PartKey, { on: boolean; possible: boolean; must: boolean }> {
  const balance = client.profitMethod === 'bilanz'
  const legal = legalGroup(client)
  const big = size === 'mittel' || size === 'gross'
  const company = balance && hasSizes(entityOf(client)) && size !== null
  // Nobody asks these for notes or a management report, but their statutes or a grant may.
  const voluntary = balance && ['verein', 'stiftung', 'bga'].includes(client.legalForm)
  // § 5 Abs. 2, 2a PublG: merchants only when they are on the capital market.
  const { publicity } = settings
  const merchant = entityOf(client).law === 'merchant'
  const wide = publicity !== null && (!merchant || publicity.listed)
  const needs: Record<PartKey, [possible: boolean, must: boolean, usual: boolean]> = {
    bericht: [true, false, true], grafik: [balance, false, true], bescheinigung: [true, false, settings.assurance !== 'none'],
    bilanz: [balance, balance, true], guv: [balance, balance, true], eur: [!balance, !balance, true],
    unterBilanz: [company && size === 'kleinst', company && size === 'kleinst' && !settings.parts.anhang, true],
    // § 5 Abs. 5 Satz 3 PublG: instead of the income statement in the register.
    anlage: [Boolean(publicity?.shortIncome && merchant), true, true],
    anlagen: [true, company && big, balance], aveuer: [!balance, !balance, true], verbindlichkeiten: [balance, false, true], rueckstellungen: [balance, false, true], ruecklagen: [balance, false, true],
    kapital: [legal !== 'kapges' && client.legalForm !== 'kommune' && balance, false, true], partner: [legal === 'persges' && balance, false, true], anhang: [company || voluntary || wide, wide || (company && size !== 'kleinst'), company && size !== 'kleinst'], lage: [company || voluntary || wide, wide || (company && big), false], nachweis: [balance, false, true],
  }
  return Object.fromEntries(Object.entries(needs).map(([key, [possible, must, usual]]) => [key, { possible, must: possible && must, on: possible && (must || (key === 'bescheinigung' ? settings.assurance !== 'none' : (settings.parts[key as PartKey] ?? usual))) }])) as never
}
