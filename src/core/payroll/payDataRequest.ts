import { addDays, type IsoDate } from '../dates.ts'
import { nextWorkday, type Place } from '../tax/deadlines.ts'

/** Requests of the pension insurance for pay data (rvBEA, record DXAR; Grundsätze rvBEA nach § 108 Abs. 2 SGB IV and BEEG nach § 108a SGB IV, valid from 1 January 2026) and for the notice 57 (GML57). */

export interface PayDataRequest {
  kind: 'payData'
  /** Reason of the request: BEEG, ZUZA, LAKRV, GML57 or one we do not know yet. */
  use: string
  version: string
  /** Betriebsnummer the answer has to repeat. */
  company: string
  /** Names of the values asked for: all of them go back, whatever the annexes say. */
  values: string[]
  months: string[]
  /** What the user answers for the whole request, when nobody here fits. */
  refused?: string | undefined
}

/** Reasons why there is nothing to report (Hinderungsgründe), in our words. */
export const hindrances: Record<string, string> = {
  '11': 'Kein Beschäftigungsverhältnis', '12': 'Angaben für den Zeitraum fehlen', '13': 'Meldung nach einer früheren Anforderung schon abgegeben', '14': 'Beschäftigung vorher beendet, alles ist gemeldet', '15': 'Beschäftigt, aber ohne Arbeitsentgelt', '16': 'Alle Zeiträume sind schon gemeldet',
  '17': 'Fehler in der Anforderung', '18': 'Nicht elektronisch vorhanden, zum Beispiel nach einem Wechsel des Programms', '52': 'Betrieb wird hier nicht abgerechnet', '99': 'Sonstiger Grund',
}
const some = (...codes: string[]) => Object.fromEntries(codes.map((c) => [c, hindrances[c]!]))
/** What each use allows; the Elterngeldstelle takes no 52. */
export const hindrancesOf = (use: string): Record<string, string> => (use === 'GML57' ? hindrances : use === 'BEEG' ? some('11', '15', '17', '18', '99') : some('11', '15', '17', '18', '52', '99'))

export const useNames: Record<string, string> = { BEEG: 'Elterngeld', ZUZA: 'Zuzahlung zur Reha', LAKRV: 'Rente der Landwirtschaftlichen Alterskasse', GML57: 'Gesonderte Meldung für die Rente' }
/** The certificate that answers it. */
export const requestKindOf = (use: string): 'parental' | 'copay' | 'payData' => (use === 'BEEG' ? 'parental' : use === 'ZUZA' ? 'copay' : 'payData')

/** Due one working day after it was fetched, for the Elterngeld at the latest with the next payroll; after `until` the office turns every answer away. */
export function payDataDue(use: string, fetched: IsoDate, place: Place): { due: IsoDate; until: IsoDate } {
  return { due: nextWorkday(addDays(fetched, 1), place), until: addDays(fetched, use === 'BEEG' ? 42 : 30) }
}

/** Values asked for as a rule (annexes 1), when nobody has read the request itself. */
export const usualValues: Record<string, string[]> = {
  BEEG: 'Eb_Bbegtag Eb_Bendtag Persgr Bygr Kennzmidi Stkl Fkt Kinfrb Kzkist Svtg Ebv_Brutto Ebv_Stbrlf Ebv_Stbrso Pst37b Pst40_1 Pst40_2 Pst40a Pst40b Pst_Sonst'.split(' '),
  ZUZA: 'Eb_Bbegtag Svtg Ebv_Svbrlf Lstlf Solilf Kistlf Kvlf Rvlf Avlf Pvlf Anbfkv Agzbv Anbfpv'.split(' '),
  LAKRV: 'Eb_Bbegtag Eb_Bendtag Persgr Bygr Svtg Ebv_Brutto Ebv_Svbrlf Ebv_Svbre Ebv_Netto'.split(' '),
}
export const usualVersion: Record<string, string> = { BEEG: '2.0.0', ZUZA: '1.0.0', LAKRV: '2.0.0' }
