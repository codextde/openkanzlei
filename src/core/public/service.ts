import { addDays, type IsoDate } from '../dates.ts'
import { deemedDelivery, type Place } from '../tax/deadlines.ts'

/** Ways to serve a document and what proves it (§§ 3 to 5, 9 and 10 VwZG). */
export const serviceWays = {
  deed: { name: 'Post mit Zustellungsurkunde', proof: 'Tag auf der Zustellungsurkunde' },
  receipt: { name: 'Einschreiben mit Rückschein', proof: 'Tag auf dem Rückschein' },
  registered: { name: 'Einschreiben mit Übergabe', proof: 'Tag, an dem es angekommen ist' },
  person: { name: 'Übergabe durch die Gemeinde', proof: 'Tag auf dem Empfangsbekenntnis' },
  office: { name: 'Behörde oder Kanzlei, gegen Empfangsbekenntnis', proof: 'Tag auf dem Empfangsbekenntnis' },
  electronic: { name: 'Elektronisch, außerhalb des Programms gesendet', proof: 'Tag der Bestätigung' },
  abroad: { name: 'Im Ausland', proof: 'Tag auf dem Rückschein oder dem Zeugnis der Behörde' },
  public: { name: 'Öffentliche Zustellung', proof: 'Tag der Bekanntmachung' },
} as const
export type ServiceWay = keyof typeof serviceWays
/** § 10 Abs. 1 VwZG. */
export const publicReasons = {
  unknown: 'Der Aufenthaltsort ist unbekannt, und an einen Vertreter kann nicht zugestellt werden',
  company: 'Die Firma ist weder unter der eingetragenen noch unter einer anderen bekannten Anschrift in Deutschland erreichbar',
  partnership: 'Die eingetragene Personengesellschaft ist unter keiner bekannten Anschrift in der Europäischen Union erreichbar',
  abroad: 'Die Zustellung im Ausland ist nicht möglich oder verspricht keinen Erfolg',
} as const
export type PublicReason = keyof typeof publicReasons

/** Day a letter counts as served without a proof: registered mail the fourth day after posting, a public notice once two weeks have passed. */
export const servedWithoutProof = (way: ServiceWay, on: IsoDate, place: Place): IsoDate | null => (way === 'registered' ? deemedDelivery(on, 'post', place) : way === 'public' ? addDays(on, 15) : null)

/** Own laws of some states; the others apply the federal one. */
const own: Record<string, Partial<Record<'registered' | 'public', string>>> = {
  NW: { registered: '§ 4 des Landeszustellungsgesetzes', public: '§ 10 des Landeszustellungsgesetzes' },
  BW: { registered: '§ 4 des Landesverwaltungszustellungsgesetzes', public: '§ 11 des Landesverwaltungszustellungsgesetzes' },
  BY: { registered: 'Art. 4 des Bayerischen Verwaltungszustellungs- und Vollstreckungsgesetzes', public: 'Art. 15 des Bayerischen Verwaltungszustellungs- und Vollstreckungsgesetzes' },
}
/** Taxes are served by the federal law everywhere (§ 122 Abs. 5 AO). */
export const serviceLaw = (state: string, way: 'registered' | 'public'): string => own[state]?.[way] ?? `§ ${way === 'public' ? 10 : 4} des Verwaltungszustellungsgesetzes`
