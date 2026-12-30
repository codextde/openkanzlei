import data from '../../../data/steuer/zulagen-pflichten.json' with { type: 'json' }
import { addDays, addMonths, endOfMonth, formatDate, type IsoDate, makeDate, month, monthNames, startOfMonth } from '../../dates.ts'
import { type Cents, formatWhole } from '../../money.ts'
import { isWorkday } from '../deadlines.ts'

export const dutyIds = ['cbcr', 'pricing', 'dac6', 'foreign', 'mintax', 'platform', 'packaging', 'plastic', 'owners', 'intrastat'] as const
export type DutyId = (typeof dutyIds)[number]
export interface DutyInfo {
  id: DutyId
  title: string
  short: string
  law: string
  /** State of the law that was read. */
  version: string
  threshold: string
  authority: string
  form: string
  /** What is already published for later. */
  ahead?: string
}
const list = data.duties as (DutyInfo & { asks: string[] })[]
export const dutyInfo = (id: DutyId): DutyInfo => list.find((d) => d.id === id)!
export const dutiesChecked = data.checked

interface Question {
  label: string
  type: 'yesno' | 'choice' | 'money' | 'number' | 'date'
  hint?: string
  options?: Record<string, string>
  /** Asked only when this holds. */
  when?: (a: Answers) => boolean
}
type Answers = Record<string, unknown>
const abroad = (a: Answers) => a.relatedAbroad === true
const inGroup = (a: Answers) => a.group === 'parent' || a.group === 'member'
const shares = (a: Answers) => a.foreign === 'corporation'
const packs = (a: Answers) => a.packaging === 'system'
export const questions = {
  group: { label: 'Gehört das Unternehmen zu einem Konzern?', type: 'choice', options: { none: 'Nein', parent: 'Ja, als Konzernspitze', member: 'Ja, unter einer anderen Konzernspitze' } },
  foreignUnit: { label: 'Gehört ein Unternehmen oder eine Betriebsstätte im Ausland dazu?', type: 'yesno', when: inGroup },
  groupTurnover: { label: 'Konsolidierter Konzernumsatz im Vorjahr', type: 'money', when: inGroup },
  groupTwoYears: { label: 'Hatte der Konzern in zwei der vier Vorjahre mindestens 750 Mio. € Umsatz?', type: 'yesno', when: inGroup },
  minTaxFirst: { label: 'Ist es das erste Jahr mit einem Mindeststeuer-Bericht?', type: 'yesno', when: (a) => inGroup(a) && a.groupTwoYears === true },
  relatedAbroad: { label: 'Gab es Geschäfte mit Nahestehenden im Ausland?', type: 'yesno', hint: 'Gesellschafter ab 25 %, Schwester- und Tochterfirmen, eigene Betriebsstätten' },
  relatedGoods: { label: 'Entgelte für Waren mit Nahestehenden', type: 'money', when: abroad },
  relatedServices: { label: 'Entgelte für andere Leistungen mit Nahestehenden', type: 'money', when: abroad },
  turnoverBefore: { label: 'Eigener Umsatz im Vorjahr', type: 'money', when: (a) => abroad(a) && inGroup(a) },
  auditOrder: { label: 'Prüfungsanordnung oder Anforderung vom', type: 'date', when: abroad },
  arrangement: { label: 'Gab es eine Steuergestaltung über die Grenze?', type: 'yesno', hint: 'Beteiligte oder Betriebsstätten in mehr als einem Staat, darunter ein EU-Staat' },
  hallmark: { label: 'Kennzeichen nach § 138e AO', type: 'choice', when: (a) => a.arrangement === true, options: { a: 'Absatz 1: Vertraulichkeit, Erfolgsvergütung, Standardmodell, Verlustkauf, Umwandlung von Einkünften, Kreislauf, Zahlung in Niedrigsteuerländer', b: 'Absatz 2: Empfänger ohne Ansässigkeit, doppelte Abschreibung oder Entlastung, verschleierte Berechtigte, Verrechnungspreise', none: 'Keines' } },
  mainBenefit: { label: 'War ein steuerlicher Vorteil der Hauptzweck oder einer davon?', type: 'yesno', when: (a) => a.arrangement === true && a.hallmark === 'a' },
  arrangementOn: { label: 'Bereitgestellt, umsetzungsbereit oder erster Schritt am', type: 'date', hint: 'Das früheste der drei Ereignisse', when: (a) => a.arrangement === true && (a.hallmark === 'a' || a.hallmark === 'b') },
  foreign: { label: 'Was ist im Ausland neu oder verändert?', type: 'choice', options: { none: 'Nichts', business: 'Betrieb oder Betriebsstätte gegründet oder erworben', partnership: 'Beteiligung an einer Personengesellschaft', corporation: 'Anteile an einer Kapitalgesellschaft gekauft oder verkauft', control: 'Erstmals bestimmender Einfluss auf eine Gesellschaft außerhalb von EU und EFTA' } },
  foreignShare: { label: 'Beteiligung in Prozent', type: 'number', hint: 'Mit mittelbaren Anteilen', when: shares },
  foreignCost: { label: 'Anschaffungskosten aller Beteiligungen', type: 'money', when: shares },
  foreignListed: { label: 'Werden die Aktien regelmäßig an einer anerkannten Börse gehandelt?', type: 'yesno', when: shares },
  platform: { label: 'Betreibt das Unternehmen eine Plattform, auf der andere gegen Entgelt anbieten?', type: 'yesno', hint: 'Waren, persönliche Dienste, Vermietung von Räumen oder Fahrzeugen' },
  packaging: { label: 'Bringt das Unternehmen verpackte Ware erstmals in Deutschland auf den Markt?', type: 'choice', options: { none: 'Nein', system: 'Ja, Verpackungen landen bei privaten Haushalten oder ähnlichen Stellen', other: 'Ja, nur Transport- oder Gewerbeverpackungen' } },
  packGlass: { label: 'Glas in Tonnen', type: 'number', when: packs },
  packPaper: { label: 'Papier, Pappe, Karton in Tonnen', type: 'number', when: packs },
  packOther: { label: 'Kunststoff, Metall, Verbunde in Tonnen', type: 'number', when: packs },
  plastic: { label: 'Bringt das Unternehmen Einwegprodukte aus Kunststoff erstmals auf den Markt?', type: 'yesno', hint: 'Essensbehälter, Becher, Getränkebehälter, leichte Tüten, Feuchttücher, Luftballons, Tabakfilter, Feuerwerk' },
  plasticKg: { label: 'Menge im Jahr in Kilogramm', type: 'number', when: (a) => a.plastic === true },
  registered: { label: 'Ist die GbR im Gesellschaftsregister eingetragen?', type: 'yesno' },
  ownersReported: { label: 'Sind die Berechtigten gemeldet und die Angaben aktuell?', type: 'yesno' },
  arrivals: { label: 'Wareneingänge aus der EU im Jahr', type: 'money' },
  arrivalsBefore: { label: 'Wareneingänge aus der EU im Vorjahr', type: 'money' },
  dispatches: { label: 'Versendungen in die EU im Jahr', type: 'money' },
  dispatchesBefore: { label: 'Versendungen in die EU im Vorjahr', type: 'money' },
} as const satisfies Record<string, Question>
export type QuestionKey = keyof typeof questions
export type DutyFacts = Partial<Record<QuestionKey, string | number | boolean | null>>
export const questionsOf = (id: DutyId, legalForm: string): (Question & { key: QuestionKey })[] =>
  [...(id === 'owners' && legalForm === 'gbr' ? ['registered'] : []), ...list.find((d) => d.id === id)!.asks].map((key) => ({ key: key as QuestionKey, ...(questions as Record<string, Question>)[key]! }))

/** duty: something has to be done. light: lighter duties, or done already. ask: answers are missing. */
export type DutyState = 'duty' | 'light' | 'none' | 'ask'
export interface DutyResult {
  id: DutyId
  state: DutyState
  why: string
  dates: { title: string; due: IsoDate }[]
}
export interface DutyInput {
  /** Calendar year in which the fiscal year ends. */
  year: number
  fyEnd: IsoDate
  legalForm: string
  answers: DutyFacts
  today: IsoDate
}

const limit = data.limits
const cents = (euro: number): Cents => euro * 100
const amount = (v: DutyFacts[QuestionKey]) => (typeof v === 'number' ? v : null)
const zero = (v: DutyFacts[QuestionKey]) => amount(v) ?? 0
/** Months after the end of a month, on its last day. */
const monthsAfter = (end: IsoDate, months: number): IsoDate => endOfMonth(addMonths(startOfMonth(end), months))
const none = (why: string) => ({ state: 'none' as const, why, dates: [] })
const ask = (why = 'Bitte die Fragen beantworten.') => ({ state: 'ask' as const, why, dates: [] })
type Outcome = Omit<DutyResult, 'id'>

/** Tenth working day after the month, in Hesse, where the statistical office sits. */
function tenthWorkday(anyDay: IsoDate): IsoDate {
  let day = startOfMonth(anyDay)
  for (let left = 10; ; day = addDays(day, 1)) if (isWorkday(day, 'HE') && --left === 0) return day
}

const rules: Record<DutyId, (i: DutyInput, a: DutyFacts) => Outcome> = {
  cbcr(i, a) {
    if (a.group === 'none') return none('Das Unternehmen gehört zu keinem Konzern.')
    if (!inGroup(a) || typeof a.foreignUnit !== 'boolean') return ask()
    if (!a.foreignUnit) return none('Der Konzern hat keine Einheit im Ausland.')
    const turnover = amount(a.groupTurnover)
    if (turnover === null) return ask('Es fehlt der Konzernumsatz des Vorjahres.')
    if (turnover < cents(limit.groupTurnover)) return none(`Der Konzernumsatz des Vorjahres liegt mit ${formatWhole(turnover)} unter 750 Mio. €.`)
    if (a.group === 'member') return { state: 'light', why: 'Den Bericht gibt die Konzernspitze ab. In die Steuererklärung gehört, welches Unternehmen ihn bei welcher Behörde abgibt (§ 138a Abs. 5 AO). Fehlt die Angabe oder kommt kein Bericht an, muss das Unternehmen selbst berichten.', dates: [] }
    return { state: 'duty', why: `Konzernspitze mit Einheit im Ausland und ${formatWhole(turnover)} Umsatz im Vorjahr.`, dates: [{ title: 'Länderbezogener Bericht', due: monthsAfter(i.fyEnd, 12) }] }
  },
  pricing(_, a) {
    if (a.relatedAbroad === false) return none('Keine Geschäfte mit Nahestehenden im Ausland.')
    const [goods, services] = [amount(a.relatedGoods), amount(a.relatedServices)]
    if (a.relatedAbroad !== true || goods === null || services === null) return ask()
    const dates = typeof a.auditOrder === 'string' ? [{ title: 'Verrechnungspreise vorlegen', due: addDays(a.auditOrder, 30) }] : []
    if (goods <= cents(limit.smallGoods) && services <= cents(limit.smallServices)) return { state: 'light', why: 'Kleineres Unternehmen nach § 6 GAufzV: Auskünfte und vorhandene Unterlagen genügen. Vorzulegen sind sie auf Verlangen innerhalb von 30 Tagen.', dates }
    if (!a.group) return ask('Es fehlt, ob das Unternehmen zu einem Konzern gehört.')
    const turnover = amount(a.turnoverBefore)
    if (inGroup(a) && turnover === null) return ask('Es fehlt der eigene Umsatz des Vorjahres.')
    const master = inGroup(a) && turnover! >= cents(limit.masterFileTurnover)
    return { state: 'duty', why: `Zu führen sind Transaktionsmatrix, Sachverhalts- und Angemessenheitsdokumentation${master ? ' und die Stammdokumentation der Gruppe' : ''}. Bei einer Außenprüfung sind Matrix${master ? ', Stammdokumentation' : ''} und außergewöhnliche Geschäfte ohne Aufforderung binnen 30 Tagen vorzulegen.`, dates }
  },
  dac6(_, a) {
    if (a.arrangement === false) return none('Keine Gestaltung über die Grenze.')
    if (a.arrangement !== true || !a.hallmark) return ask()
    if (a.hallmark === 'none') return none('Kein Kennzeichen nach § 138e AO.')
    if (a.hallmark === 'a' && typeof a.mainBenefit !== 'boolean') return ask('Es fehlt, ob der steuerliche Vorteil ein Hauptzweck war.')
    if (a.hallmark === 'a' && !a.mainBenefit) return none('Kennzeichen des Absatzes 1 zählen nur, wenn ein steuerlicher Vorteil ein Hauptzweck ist (§ 138d Abs. 2 Satz 1 Nr. 3 Buchst. a AO).')
    if (typeof a.arrangementOn !== 'string') return ask('Es fehlt der Tag des ersten Ereignisses.')
    return { state: 'duty', why: `Es meldet, wer die Gestaltung vermarktet oder umsetzt, sonst der Nutzer selbst. 30 Tage nach dem ${formatDate(a.arrangementOn)}. Die Nummern gehören auch in die Steuererklärung.`, dates: [{ title: 'Steuergestaltung melden (DAC6)', due: addDays(a.arrangementOn, 30) }] }
  },
  foreign(i, a) {
    if (a.foreign === 'none') return none('Nichts Neues im Ausland.')
    if (!a.foreign) return ask()
    const dates = [{ title: 'Auslandsbeteiligungen mitteilen', due: monthsAfter(makeDate(i.year, 12, 31), 14) }]
    const late = 'Abzugeben mit der Steuererklärung, spätestens 14 Monate nach dem Jahr.'
    if (a.foreign === 'corporation') {
      const [share, cost] = [amount(a.foreignShare), amount(a.foreignCost)]
      if (share === null || cost === null) return ask()
      if (share < limit.exchangeShare && a.foreignListed === true) return none('Börsengehandelte Anteile unter 1 % sind ausgenommen.')
      if (share < limit.foreignShare && cost <= cents(limit.foreignCost)) return none('Unter 10 % und höchstens 150.000 € Anschaffungskosten.')
      return { state: 'duty', why: `${share >= limit.foreignShare ? 'Die Beteiligung erreicht 10 %.' : 'Die Anschaffungskosten liegen über 150.000 €.'} ${late}`, dates }
    }
    return { state: 'duty', why: `${a.foreign === 'business' ? 'Betriebe und Betriebsstätten im Ausland sind immer mitzuteilen.' : a.foreign === 'partnership' ? 'Erwerb, Aufgabe und Änderung sind bei Personengesellschaften immer mitzuteilen.' : 'Der erste beherrschende oder bestimmende Einfluss ist mitzuteilen.'} ${late}`, dates }
  },
  mintax(i, a) {
    if (a.group === 'none') return none('Das Unternehmen gehört zu keinem Konzern.')
    if (!inGroup(a) || typeof a.groupTwoYears !== 'boolean') return ask()
    if (!a.groupTwoYears) return none('Der Konzern erreicht 750 Mio. € nicht in zwei der vier Vorjahre.')
    const report = [monthsAfter(i.fyEnd, a.minTaxFirst ? 18 : 15), '2026-06-30'].sort().at(-1)!
    return {
      state: 'duty', why: 'Der Gruppenträger meldet sich beim Bundeszentralamt und gibt Bericht und Steuererklärung ab. Die Steuer ist einen Monat nach der Erklärung fällig. Für den Bericht genügt es, wenn eine Einheit der Gruppe ihn übermittelt.',
      dates: [{ title: 'Gruppenträger mitteilen (MinStG)', due: monthsAfter(makeDate(i.year, 12, 31), 2) }, { title: 'Mindeststeuer-Bericht', due: report }, { title: 'Mindeststeuer-Erklärung', due: report }],
    }
  },
  platform(i, a) {
    if (a.platform === false) return none('Keine Plattform mit fremden Anbietern.')
    if (a.platform !== true) return ask()
    return { state: 'duty', why: 'Zu melden sind die Anbieter, ihre Vergütungen und die Zahl der Geschäfte. Wer nachweist, dass keine meldepflichtigen Anbieter teilnehmen können, kann sich freistellen lassen (§ 11 PStTG).', dates: [{ title: 'Plattform-Meldung', due: makeDate(i.year + 1, 1, 31) }] }
  },
  packaging(i, a) {
    if (a.packaging === 'none') return none('Das Unternehmen bringt keine Verpackungen erstmals auf den Markt.')
    if (!a.packaging) return ask()
    if (a.packaging === 'other') return { state: 'duty', why: 'Die Registrierung ist Pflicht, die Beteiligung an einem System nicht.', dates: [] }
    const [glass, paper, other] = [amount(a.packGlass), amount(a.packPaper), amount(a.packOther)]
    if (glass === null || paper === null || other === null) return ask('Es fehlen die Mengen.')
    const statement = glass >= limit.glass || paper >= limit.paper || other >= limit.otherPackaging
    const small = glass + paper + other < limit.smallPackagingTonnes
    return {
      state: 'duty',
      why: `Registrierung und Vertrag mit einem System sind Pflicht, bevor die erste Verpackung auf den Markt kommt. ${statement ? 'Die Mengen erfordern eine geprüfte Vollständigkeitserklärung.' : small ? 'Unter 10 Tonnen genügt eine Datenmeldung im Jahr.' : 'Mengen sind dem Register zugleich mit jeder Meldung an das System mitzuteilen. Eine Vollständigkeitserklärung ist nicht nötig.'}`,
      dates: statement ? [{ title: 'Vollständigkeitserklärung Verpackungen', due: makeDate(i.year + 1, 5, 15) }] : small ? [{ title: 'Datenmeldung Verpackungen', due: makeDate(i.year + 1, 6, 1) }] : [],
    }
  },
  plastic(i, a) {
    if (a.plastic === false) return none('Keine Einwegprodukte aus Kunststoff.')
    const kg = amount(a.plasticKg)
    if (a.plastic !== true || kg === null) return ask()
    return { state: 'duty', why: `Registrierung vor dem ersten Verkauf und eine Meldung im Jahr. ${kg < limit.plasticAuditKg ? 'Unter 100 kg geht sie ohne Prüfung.' : 'Die Meldung muss geprüft und bestätigt sein.'} Danach setzt das Umweltbundesamt die Abgabe fest, fällig einen Monat nach dem Bescheid.`, dates: [{ title: 'Meldung Einwegkunststoff', due: makeDate(i.year + 1, 5, 15) }] }
  },
  owners(i, a) {
    if (['einzelunternehmen', 'freiberufler', 'privat'].includes(i.legalForm)) return none('Einzelunternehmen und Privatpersonen sind nicht betroffen.')
    if (i.legalForm === 'gbr' && a.registered === false) return none('Eine GbR ist nur betroffen, wenn sie im Gesellschaftsregister steht.')
    if (i.legalForm === 'gbr' && a.registered !== true) return ask()
    if (a.ownersReported === true) return { state: 'light', why: 'Gemeldet. Jede Änderung ist unverzüglich nachzutragen.', dates: [] }
    if (i.legalForm === 'verein') return { state: 'light', why: 'Eingetragene Vereine trägt das Register selbst ein (§ 20a GwG). Selbst zu melden ist, wenn die Angaben nicht stimmen, etwa weil jemand mehr als 25 % der Stimmen kontrolliert.', dates: [] }
    return { state: 'duty', why: 'Die wirtschaftlich Berechtigten sind unverzüglich zu melden und aktuell zu halten. Einen festen Termin gibt es nicht.', dates: [] }
  },
  intrastat(i, a) {
    if (amount(a.arrivals) === null || amount(a.dispatches) === null) return ask()
    const inbound = Math.max(zero(a.arrivals), zero(a.arrivalsBefore)) > cents(limit.arrivals)
    const outbound = Math.max(zero(a.dispatches), zero(a.dispatchesBefore)) > cents(limit.dispatches)
    if (!inbound && !outbound) return none('Eingänge höchstens 3 Mio. €, Versendungen höchstens 1 Mio. €.')
    const now = tenthWorkday(i.today)
    const due = now >= i.today ? now : tenthWorkday(addMonths(startOfMonth(i.today), 1))
    return { state: 'duty', why: `Monatlich zu melden: ${[inbound && 'Eingänge', outbound && 'Versendungen'].filter(Boolean).join(' und ')}. Die Pflicht beginnt mit dem Monat, in dem die Schwelle überschritten ist, und gilt auch im Jahr darauf.`, dates: [{ title: `Intrastat ${monthNames[(month(due) + 10) % 12]}`, due }] }
  },
}

export function duties(i: DutyInput): DutyResult[] {
  return dutyIds.map((id) => ({ id, ...rules[id](i, i.answers) }))
}
