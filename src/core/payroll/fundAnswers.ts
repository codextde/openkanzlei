import { isDate, type IsoDate } from '../dates.ts'
import { type Cents, round } from '../money.ts'
import type { HolidayCarry } from './constructionHoliday.ts'
import type { AnswerError, SvAnswer } from './svAnswers.ts'
import { below, textBelow, type XmlRead } from './xmlSchema.ts'

/** What SOKA-BAU sends back (procedure UKR, schemas 1.2.1; Grundsätze der ULAK, Anlage 4, 4 and 5): the number it has given, values it has changed, the holiday account of somebody who was registered, and records it cannot use. */
export interface FundAccount {
  /** Last month reported by anybody, YYYY-MM. */
  month: string
  days: number
  gross: Cents
  /** Earned this year, with the minimum pay for lost hours. */
  earned: { days: number; pay: Cents }
  minimum: Cents
  taken: { days: number; pay: Cents }
  open: { days: number; pay: Cents }
  last: { days: number; pay: Cents }
  older: { days: number; pay: Cents }
  left: IsoDate | null
}
export type FundAnswer = { kind: 'fund'; number: string | null } & (
  | { result: 'changed'; changes: { field: string; value: string }[] }
  | { result: 'account'; account: FundAccount }
  | { result: 'refused'; errors: AnswerError[]; all: boolean })
export const fundFields: Record<string, string> = { ARBEITNEHMERNUMMER: 'Arbeitnehmernummer', GEWAEHRTE_URLAUBSTAGE: 'Gewährte Urlaubstage', GEWAEHRTE_URLAUBSVERGUETUNG: 'Gewährte Urlaubsvergütung', BETRAG_MUV_KRANK: 'Mindesturlaubsvergütung Krankheit', BETRAG_MUV_SAISON_KUG: 'Mindesturlaubsvergütung Saison-Kurzarbeit' }

/** The names of the fields leave open what is a claim and what was granted. When the open amount is the earned less the granted one, the others are claims too; otherwise nobody takes them over. */
export function carryOf(a: FundAccount): HolidayCarry | null {
  if (Math.abs(a.earned.pay - a.taken.pay - a.open.pay) > 1 || a.last.pay < 0 || a.days < 0) return null
  return { lastDays: a.last.days, lastPay: a.last.pay, days: a.days, gross: a.gross, minimum: a.minimum, takenDays: a.taken.days, takenPay: a.taken.pay }
}

const cents = (raw: string | null): Cents => round(Number(raw ?? 0) * 100) || 0
const uuid = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i
const day = (raw: string | null): IsoDate | null => {
  const iso = raw && `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`
  return iso && isDate(iso) ? iso : null
}
type Read = Pick<SvAnswer, 'key' | 'place' | 'reference' | 'company' | 'person'> & { data: FundAnswer }
const person = (number: string | null, e?: XmlRead) => ({ number: number?.replace(/^0+/, '') || null, svNumber: null, firstName: e?.attrs.VORNAME ?? null, lastName: e?.attrs.FAMILIENNAME ?? null, birthDate: null })

function account(e: XmlRead): FundAccount {
  const text = (name: string) => textBelow(e, name)
  const pair = (days: string, pay: string) => ({ days: Number(text(days) ?? 0), pay: cents(text(pay)) })
  const last = below(e, 'LETZTERGEMELDETERMONAT')[0]?.attrs ?? {}
  return {
    month: `${last.JAHR}-${last.MONAT}`, days: Number(text('BESCHAEFTIGUNGSTAGE') ?? 0), gross: cents(text('BRUTTOLOHN')), earned: pair('ANSPRUCHURLAUBSTAGEKUMULIERT', 'ANSPRUCHURLAUBSVERGUETUNGKUMULIERT'),
    minimum: cents(text('ANSPRUCHAUSFALLSTUNDENKRANKLJ')) + cents(text('ANSPRUCHAUSFALLSKUGLJ')) + cents(text('ANSPRUCHAUSFALLKUGLJ')), taken: pair('GEWAEHRTEURLAUBSTAGELJ', 'GEWAEHRTEURLAUBSVERGUETUNGLJ'),
    open: pair('URLAUBSTAGELJ', 'URLAUBSVERGUETUNGLJ'), last: pair('URLAUBSTAGEVJ', 'URLAUBSVERGUETUNGVJ'), older: pair('URLAUBSTAGEVVJ', 'URLAUBSVERGUETUNGVVJ'), left: day(text('AUSTRITTSDATUM')),
  }
}
export function fundAnswers(root: XmlRead, file: string): Read[] {
  const places = new Map(['meldung', 'VOMEL'].flatMap((name) => below(root, name).map((e, n) => [e, `${name}:${n}`] as const)))
  const changed = below(root, 'ergebnisBPF').flatMap((e, n) => below(e, 'meldung').map((m, i): Read => {
    const changes = below(m, 'aenderung').map((c) => ({ field: textBelow(c, 'aenderungsFeld') ?? '', value: textBelow(c, 'neuerWert') ?? '' }))
    return {
      place: places.get(m)!, key: `fund:${file}:changed:${n}:${i}`, reference: e.attrs.meldung_uuid ?? null, company: textBelow(m, 'fuerBetrieb'), person: person(textBelow(m, 'personalNr')),
      data: { kind: 'fund', result: 'changed', number: changes.find((c) => c.field === 'ARBEITNEHMERNUMMER')?.value ?? null, changes },
    }
  }))
  const refused = below(root, 'ergebnisFFI').flatMap((e, n) => below(e, 'datengruppe').flatMap((g, k) => below(g, 'meldung').map((m, i): Read => ({
    place: places.get(m)!, key: `fund:${file}:refused:${n}:${k}:${i}`, reference: uuid.exec(textBelow(m, 'meldesatz') ?? '')?.[0] ?? null, company: textBelow(m, 'fuerBetrieb'), person: person(textBelow(m, 'personalNr')),
    data: { kind: 'fund', result: 'refused', number: null, all: g.attrs.statusCode === '002', errors: below(m, 'fehler').map((f) => ({ code: textBelow(f, 'fehlernummer'), text: [textBelow(f, 'fehlertext'), below(f, 'feldName').map((x) => x.text.trim()).join(', ')].filter(Boolean).join(': ') })) },
  }))))
  const accounts = below(root, 'DATENGRUPPE').flatMap((g, n) => below(g, 'VOMEL').map((v, i): Read => {
    const who = below(v, 'ARBEITNEHMER')[0]
    return { place: places.get(v)!, key: `fund:${v.attrs.DATENSATZ_UUID ?? `${file}:account:${n}:${i}`}`, reference: null, company: g.attrs.BKN ?? null, person: person(textBelow(v, 'PERSONALNUMMER'), who), data: { kind: 'fund', result: 'account', number: who?.attrs.ANNR ?? null, account: account(v) } }
  }))
  return [...changed, ...refused, ...accounts]
}
