import { today } from '../dates.ts'
import { a1Countries, a1Kinds } from './a1Kinds.ts'
import { agencyKinds } from './agencyKinds.ts'
import { childHistoryKind } from './childCount.ts'
import { exceptionKind } from './exceptionKind.ts'
import { institutionNames } from './institutions.ts'
import { hindrancesOf, usualVersion } from './payDataRequest.ts'
import { svaKinds } from './svaKinds.ts'

/** Certificates the insurers and offices want in single cases, apart from the running notices. No calculation: also for the browser. */
export type Answer = string | number | boolean | null | Answers[]
export interface Answers {
  [key: string]: Answer
}
export interface Question {
  key: string
  label: string
  /** `list`: several entries with questions of their own. `month`: its first day. */
  type: 'yes' | 'date' | 'month' | 'text' | 'number' | 'hours' | 'money' | 'choice' | 'list'
  hint?: string
  options?: Record<string, string>
  /** Asked only then. */
  when?: (a: Answers) => boolean
  optional?: boolean
  /** Of a list: what one entry is called, what is asked about it, how many there may be. */
  item?: string
  questions?: Question[]
  most?: number
}
export interface RequestKind {
  /** Official reason, when there is one. */
  code: string
  title: string
  to: string
  /** What the user picks as the time: whole months, one month, a range of days, or a single day. */
  period: 'months' | 'month' | 'range' | 'day'
  label: string
  /** Of a range, where the words for both ends are prescribed. */
  until?: string
  about: string
  questions: Question[]
}

export const payTypes = { '1': 'Stundenlohn', '2': 'Festes Monatsentgelt', '3': 'Sonstiges, zum Beispiel Akkord oder Provision' }

const firstDay: Question = { key: 'workedFirstDay', label: 'Am ersten Tag noch gearbeitet', type: 'yes' }
const payType: Question = { key: 'payType', label: 'Entgeltart', type: 'choice', options: payTypes }
const direct = (a: Answers) => a.direct === true
const endGiven: Question = { key: 'endGiven', label: 'Kündigung oder Aufhebungsvertrag vom', hint: 'Nur wenn die Beschäftigung endet', type: 'date', optional: true }
const permitted: Question = { key: 'permitted', label: 'Die Behörde hat der Kündigung zugestimmt (§ 17 MuSchG, § 18 BEEG)', type: 'yes', when: (a) => Boolean(a.endGiven) }
const base: Question = { key: 'base', label: 'Abrechnungszeitraum', hint: 'Leer: der letzte Monat mit Entgelt, der vor dem ersten Tag abgeschlossen war', type: 'month', optional: true }
/** What only the payroll program used before knows. */
const earlier = (once: boolean): Question[] => [
  { key: 'earlier', label: 'Angaben aus dem früheren Lohnprogramm eintragen', type: 'yes' },
  ...(once ? [['earlierOnceKv', 'Krankenversicherung'], ['earlierOnceRv', 'Rentenversicherung'], ['earlierOnceAlv', 'Arbeitslosenversicherung']].map(([key, branch]): Question => ({ key: key!, label: `Einmalzahlungen dort in den zwölf Monaten, ${branch}`, hint: 'Beitragspflichtiger Teil, sonst 0', type: 'money', when: (a) => a.earlier === true })) : []),
  ...(once ? [{ key: 'earlierConverted', label: 'Dort beitragsfrei umgewandelt in den zwölf Monaten', hint: 'Laufendes Entgelt, sonst 0', type: 'money', when: (a) => a.earlier === true } satisfies Question] : []),
  {
    key: 'earlierPay', label: 'Zeiträume vor dem Wechsel', type: 'list', item: 'Zeitraum', most: 3, optional: true, when: (a) => a.earlier === true,
    questions: [
      { key: 'from', label: 'Beginn', type: 'date' }, { key: 'to', label: 'Ende', type: 'date' }, { key: 'gross', label: 'Laufendes SV-Brutto', type: 'money' }, { key: 'net', label: 'Netto daraus', type: 'money' },
      { key: 'hours', label: 'Bezahlte Stunden', type: 'hours', hint: 'Beim Stundenlohn', optional: true }, { key: 'extra', label: 'Davon Mehrarbeit', type: 'hours', optional: true }, { key: 'off', label: 'Tage ohne Entgelt', type: 'number', optional: true },
    ],
  },
]
/** Wage compensation of the scaffolding trade in Berlin; asked only there. */
const scaffolding: Question[] = [
  { key: 'scaffolding', label: 'Lohnausgleich im Gerüstbau', type: 'yes', when: (a) => a.scaffolding !== undefined },
  ...[['lagFrom1', 'Lohnausgleich von'], ['lagTo1', 'Lohnausgleich bis'], ['lagFrom2', 'Zweiter Zeitraum von'], ['lagTo2', 'Zweiter Zeitraum bis']].map(([key, label], n): Question => ({ key: key!, label: label!, type: 'date', optional: n > 1, when: (a) => a.scaffolding === true })),
]
const amount: Question = { key: 'amount', label: 'Höhe der Leistung anfordern, für einen Zuschuss des Betriebs', type: 'yes' }
/** What every certificate about the pay asks at its end. */
const ending = [endGiven, permitted, ...scaffolding, base, ...earlier(true)]
const goesOn = (benefit: string): Question[] => [
  { key: 'during', label: `Brutto im Monat, das während des ${benefit}s weiterläuft`, hint: `Nur wenn es zusammen mit dem ${benefit} das Netto um mehr als 50 € übersteigt`, type: 'money', optional: true },
  { key: 'duringUntil', label: 'Weiter gezahlt bis', hint: 'Leer: laufend', type: 'date', optional: true, when: (a) => Number(a.during) > 0 },
  amount,
]
const accident: Question[] = [
  { key: 'direct', label: 'Die Unfallversicherung hat die Angaben selbst angefordert', type: 'yes' },
  { key: 'accident', label: 'Unfalltag oder Beginn der Berufskrankheit', type: 'date' },
  { key: 'fileNumber', label: 'Unfallaktenzeichen', type: 'text', optional: true },
]
const institution: Question = { key: 'institution', label: 'Unfallversicherungsträger', hint: 'Neunstelliges Institutionskennzeichen, steht im Schreiben der Berufsgenossenschaft. Leer: wie unter „Dateien“', type: 'choice', options: institutionNames(today()), optional: true }
const childLeave: Question[] = [
  { key: 'workedFirstDay', label: 'Am ersten Tag gearbeitet und voll bezahlt', type: 'yes' },
  { key: 'paidLeave', label: 'Anspruch auf bezahlte Freistellung (§ 616 BGB)', type: 'choice', options: { '3': 'Im Arbeitsvertrag ausgeschlossen', '1': 'Im Tarifvertrag ausgeschlossen', '2': 'In einer Betriebsvereinbarung ausgeschlossen', '0': 'Besteht für einen Teil der Tage', '4': 'Besteht für alle Tage' } },
  { key: 'paidDays', label: 'Bezahlte Arbeitstage in diesem Zeitraum', hint: 'Leer: wie bei der Abwesenheit', type: 'number', optional: true, when: (a) => a.paidLeave === '0' },
  { key: 'paidDaysYear', label: 'Bezahlte Tage für dieses Kind vorher im Jahr', hint: 'Leer: aus den Abwesenheiten, wenn dort das Kind steht', type: 'number', optional: true },
  { key: 'once', label: 'Einmalzahlungen in den letzten zwölf Monaten', hint: 'Leer: aus den Abrechnungen hier', type: 'choice', options: { J: 'Ja', N: 'Nein' }, optional: true },
]
const stillPaid: Question[] = [
  { key: 'savings', label: 'Weitergezahlte vermögenswirksame Leistungen im Monat', hint: 'Leer: wie in der letzten Abrechnung', type: 'money', optional: true },
  { key: 'kindGross', label: 'Weitergezahlte Sachbezüge im Monat, brutto', hint: 'Leer: wie in der letzten Abrechnung', type: 'money', optional: true },
  { key: 'kindNet', label: 'Davon netto', type: 'money', optional: true, when: (a) => Number(a.kindGross) > 0 },
]
const paidUntil: Question = { key: 'paidUntil', label: 'Entgelt gezahlt bis', hint: 'Leer: bis zum Tag vor Beginn', type: 'date', optional: true }
const job: Question = { key: 'job', label: 'Beschäftigt als', hint: 'Leer: Tätigkeitsschlüssel, Stellen 1 bis 5', type: 'text', optional: true }

export const payers = { insurer: 'Krankenkasse', pension: 'Deutsche Rentenversicherung', accident: 'Unfallversicherung' } as const
const payer: Question = { key: 'payer', label: 'Wer zahlt die Leistung', type: 'choice', options: payers }
/** For answers to rvBEA: which request, and why there is nothing to report. */
const payData = (use: string): Question[] => [
  { key: 'reference', label: 'Kennung der Anforderung', hint: 'Steht nach dem Einlesen schon da. Sonst die Ds_Id aus dem SV-Meldeportal', type: 'text', optional: true },
  { key: 'version', label: 'Version der Anforderung', hint: `Anfgr_Vers, leer: ${usualVersion[use]}`, type: 'text', optional: true, when: (a) => !a.reference },
  { key: 'refuse', label: 'Statt der Werte ein Grund für die ganze Anforderung', hint: 'Leer: Die Werte werden gemeldet', type: 'choice', options: hindrancesOf(use), optional: true },
  { key: 'reasons', label: 'Monate, für die es nichts zu melden gibt', type: 'list', item: 'Monat', most: 48, optional: true, when: (a) => !a.refuse, questions: [{ key: 'month', label: 'Monat', type: 'month' }, { key: 'reason', label: 'Grund', type: 'choice', options: hindrancesOf(use) }] },
]

export const requestKinds = {
  sick: {
    code: '01', title: 'Krankengeld', to: 'Krankenkasse', period: 'day', label: 'Krank seit', about: 'Sobald die Entgeltfortzahlung endet (§ 107 SGB IV)',
    questions: [
      firstDay, payType, ...goesOn('Krankengeld'), ...ending,
    ],
  },
  childSick: {
    code: '02', title: 'Kinderkrankengeld', to: 'Krankenkasse', period: 'range', label: 'Freigestellt', about: 'Nach der Abrechnung des Monats, für jede Freistellung eine Meldung (§ 107 SGB IV)',
    questions: childLeave,
  },
  companion: {
    code: '04', title: 'Krankengeld bei Mitaufnahme', to: 'Krankenkasse', period: 'day', label: 'Mitaufnahme ab', about: 'Begleitung eines Menschen mit Behinderung im Krankenhaus (§ 44b SGB V)',
    questions: [firstDay, payType, paidUntil, ...goesOn('Krankengeld'), ...ending],
  },
  injury: {
    code: '21', title: 'Verletztengeld', to: 'Krankenkasse, bei Berufskrankheiten Unfallversicherung', period: 'day', label: 'Krank seit', about: 'Nach einem Arbeitsunfall oder bei einer Berufskrankheit, sobald die Entgeltfortzahlung endet (§ 107 SGB IV)',
    questions: [firstDay, ...accident, institution, payType, ...goesOn('Verletztengeld'), ...ending],
  },
  childInjury: {
    code: '23', title: 'Kinderverletztengeld', to: 'Krankenkasse oder Unfallversicherung', period: 'range', label: 'Freigestellt', about: 'Kind auf dem Weg zur Kita oder Schule oder dort verletzt, nach der Abrechnung des Monats (§ 45 Abs. 4 SGB VII)',
    questions: [...childLeave, ...accident, { ...institution, when: direct }, { key: 'lostExtra', label: 'Ausgefallene steuer- und beitragsfreie Zuschläge', type: 'money', optional: true }],
  },
  rehab: {
    code: '11', title: 'Übergangsgeld, medizinische Reha', to: 'Deutsche Rentenversicherung', period: 'day', label: 'Reha ab', about: 'Kur oder Anschlussbehandlung über die Rentenversicherung (§ 107 SGB IV)',
    questions: [firstDay, payType, job, ...goesOn('Übergangsgeld'), ...ending],
  },
  retraining: {
    code: '12', title: 'Übergangsgeld, Teilhabe am Arbeitsleben', to: 'Deutsche Rentenversicherung', period: 'day', label: 'Maßnahme ab', about: 'Umschulung oder Weiterbildung über die Rentenversicherung (§ 107 SGB IV)',
    questions: [firstDay, payType, paidUntil, job, ...stillPaid, ...goesOn('Übergangsgeld'), ...ending],
  },
  retrainingAccident: {
    code: '22', title: 'Übergangsgeld der Unfallversicherung', to: 'Unfallversicherung', period: 'day', label: 'Maßnahme ab', about: 'Teilhabe am Arbeitsleben nach einem Arbeitsunfall oder einer Berufskrankheit (§ 49 SGB VII)',
    questions: [firstDay, ...accident.slice(1).map((q) => ({ ...q, optional: false })), institution, payType, paidUntil, ...stillPaid, ...goesOn('Übergangsgeld'), ...ending],
  },
  retrainingAgency: {
    code: '31', title: 'Übergangsgeld der Arbeitsagentur', to: 'Bundesagentur für Arbeit', period: 'day', label: 'Maßnahme ab', about: 'Teilhabe am Arbeitsleben über die Arbeitsagentur (§ 119 SGB III)',
    questions: [firstDay, payType, paidUntil, job, ...stillPaid, ...goesOn('Übergangsgeld'), ...ending],
  },
  maternity: { code: '03', title: 'Mutterschaftsgeld', to: 'Krankenkasse', period: 'day', label: 'Beginn der Schutzfrist', about: 'Zu Beginn der Schutzfrist (§ 107 SGB IV)', questions: [
    payType, { key: 'lastDay', label: 'Letzter Tag mit Entgelt', hint: 'Leer: der Tag vor der Schutzfrist. Sonst, wenn sie weiterarbeitet oder der Monat voll bezahlt wird', type: 'date', optional: true },
    { key: 'duringNet', label: 'Beitragspflichtiges Netto im Monat, das während des Mutterschaftsgelds weiterläuft', hint: 'Nicht der Zuschuss nach § 20 MuSchG', type: 'money', optional: true },
    { key: 'duringUntil', label: 'Weiter gezahlt bis', hint: 'Leer: laufend', type: 'date', optional: true, when: (a) => Number(a.duringNet) > 0 },
    endGiven, permitted, ...earlier(true),
  ] },
  prior: { code: '41', title: 'Anfrage zu Vorerkrankungen', to: 'Krankenkasse', period: 'day', label: 'Krank seit', about: 'Wenn frühere Krankheiten auf die sechs Wochen angerechnet werden könnten (§ 3 EFZG)', questions: [] },
  benefitEnd: { code: '42', title: 'Anfrage zum Ende der Leistung', to: 'Krankenkasse, Rentenversicherung oder Unfallversicherung', period: 'day', label: 'Leistung seit', about: 'Nur wenn die Kasse das Ende nicht von selbst meldet und Sie es für den Lohn oder eine Meldung brauchen', questions: [payer] },
  contributable: {
    code: '51', title: 'Beitragspflichtige Einnahmen neben der Leistung', to: 'Krankenkasse oder Unfallversicherung', period: 'day', label: 'Zahlung ab', about: 'Wenn weitergezahltes Entgelt gemeldet war und die Kasse die Höhe der Leistung genannt hat, auch mit 0 € (§ 23c SGB IV)',
    questions: [payer, { key: 'gross', label: 'Beitragspflichtiges Brutto im Monat', hint: 'Leer: aus der Abrechnung', type: 'money', optional: true }, { key: 'net', label: 'Netto daraus', hint: 'Leer: aus der Abrechnung', type: 'money', optional: true }],
  },
  childDays: {
    code: '73', title: 'Freigestellte Arbeitstage', to: 'Krankenkasse', period: 'range', label: 'Angefragt', about: 'Antwort auf die Frage der Krankenkasse nach den Tagen der häuslichen Betreuung (Grund 72)',
    questions: [{ key: 'days', label: 'Freigestellte Arbeitstage', hint: 'Leer: aus den Abwesenheiten', type: 'number', optional: true }, { key: 'reference', label: 'Datensatz-ID der Anfrage', type: 'text' }],
  },
  changeover: { code: '99', title: 'Wechsel des Lohnprogramms', to: 'Krankenkasse, Rentenversicherung oder Unfallversicherung', period: 'day', label: 'Leistung seit', about: 'Einmal für jede Person, die beim Wechsel schon eine Leistung bezieht, damit die Kasse ihre Antworten hierher schickt', questions: [payer] },
  multi: {
    code: '58', title: 'GKV-Monatsmeldung', to: 'Krankenkasse', period: 'months', label: 'Monate', about: 'Nur auf Anforderung der Krankenkasse. Für jeden abgerechneten Monat steht danach eine Meldung unter „Meldungen“, ändert sich der Lohn, auch die Berichtigung (§ 11b DEÜV)',
    questions: [{ key: 'asked', label: 'Angefordert am', type: 'date' }],
  },
  parental: { code: 'rvBEA', title: 'Entgeltdaten für das Elterngeld', to: 'Elterngeldstelle', period: 'months', label: 'Monate', about: 'Auf Anforderung der Elterngeldstelle über die Rentenversicherung (§ 108a SGB IV)', questions: payData('BEEG') },
  copay: {
    code: 'rvBEA', title: 'Entgeltdaten für die Zuzahlung zur Reha', to: 'Deutsche Rentenversicherung', period: 'months', label: 'Monate', about: 'Auf Anforderung der Rentenversicherung, wenn jemand von der Zuzahlung befreit werden will (§ 108 Abs. 2 SGB IV, § 32 SGB VI)', questions: payData('ZUZA'),
  },
  payData: {
    code: 'rvBEA', title: 'Entgeltdaten auf Anforderung', to: 'Deutsche Rentenversicherung', period: 'months', label: 'Monate', about: 'Für eine Rente der Landwirtschaftlichen Alterskasse oder eine andere Stelle, die über die Rentenversicherung fragt (§ 108 Abs. 2 SGB IV)', questions: payData('LAKRV'),
  },
  ...agencyKinds,
  membership: {
    code: 'GKV', title: 'Abfrage der Krankenkasse', to: 'GKV-Spitzenverband', period: 'day', label: 'Krankenkasse gesucht ab', about: 'Welche Krankenkasse zuständig ist, sagt der GKV-Spitzenverband innerhalb von 24 Stunden. Senden geht montags bis freitags (§ 28a Abs. 3e SGB IV)',
    questions: [
      { key: 'reason', label: 'Gebraucht für', type: 'choice', options: { '1': 'Eine Meldung zur Sozialversicherung', '2': 'Den Abruf einer Krankschreibung' } },
      { key: 'asked', label: 'Der Mitarbeiter wurde gefragt und hat keine oder nur unvollständige Angaben gemacht', type: 'yes', when: (a) => a.reason === '1' },
    ],
  },
  childHistory: childHistoryKind,
  fundRest: {
    code: 'RAMEL', title: 'Resturlaub an SOKA-BAU', to: 'SOKA-BAU', period: 'month', label: 'Übertragen in das Jahr ab', about: 'Urlaub, der nach dem Ende der Ausbildung oder aus dem Jahr des 18. Geburtstags in das neue Jahr mitgeht. Nur wenn die Meldungen als Datei an SOKA-BAU gehen (§ 110 SGB IV)',
    questions: [{ key: 'days', label: 'Resturlaub in Tagen', type: 'number' }, { key: 'pay', label: 'Urlaubsvergütung dafür', type: 'money' }],
  },
  exception: exceptionKind(a1Countries),
  ...a1Kinds,
  ...svaKinds,
} satisfies Record<string, RequestKind>
export type RequestKindName = keyof typeof requestKinds
export const requestKind = (k: RequestKindName): RequestKind => requestKinds[k]
/** Goes to the insurers in the EEL procedure, where a wrong one is withdrawn (reason 88). */
export const isBenefit = (k: RequestKindName): boolean => k !== 'multi' && /^\d\d$/.test(requestKind(k).code)

/** Answers about the firm, kept for the next A1. */
export const firmAnswers = ['turnover', 'staff', 'legalForm', 'sector', 'email'] as const
export const firstAnswers = (kind: RequestKindName, person: { payType: string; activity: string | null; status?: string | null; german?: boolean; ended?: Answers; end?: string | null; manager?: boolean; amount?: boolean }, firm: Answers): Answers => {
  const all: Answers =
    kind === 'work' || kind === 'workAbroad' ? { ...person.ended, left: person.end ?? null, waived: '0' }
    : kind === 'partialBenefit' ? { endKnown: person.end ?? null, manager: person.manager === true }
    : kind === 'a1' ? { noFixed: false, earlier: false, leased: false, replaces: false, insuredBefore: false, bound: false, turnover: false, staff: false, activity: person.activity, ...firm }
    : kind === 'exception' ? { contract: '1', activity: person.activity, insuredBefore: true, duties: true, ...firm }
    : kind in svaKinds ? { limit: '1', claim: '1', service: '4', before12: '1', contract: '1', charging: '3', included: true, insuredBefore: true, insured2: true, duties: true, german: person.german === true, activity: person.activity, ...firm }
    : kind in a1Kinds ? { status: person.status ?? null, leave: '1', active: true, insuredBefore: true, ...firm }
    : { workedFirstDay: false, payType: person.payType, direct: false, endGiven: person.ended?.endGiven ?? null, amount: person.amount === true, earlier: false, payer: 'insurer', ...('scaffolding' in firm ? { scaffolding: false } : {}) }
  return Object.fromEntries(Object.entries(all).filter(([k]) => requestKind(kind).questions.some((q) => q.key === k)))
}
/** What is asked with these answers. */
export const askedOf = (questions: Question[], a: Answers): Question[] => questions.filter((q) => q.when?.(a) ?? true)
export const asked = (kind: RequestKindName, a: Answers): Question[] => askedOf(requestKind(kind).questions, a)
/** Only the answers to what is asked. */
export const answered = (questions: Question[], a: Answers): Answers =>
  Object.fromEntries(askedOf(questions, a).map((q) => [q.key, q.type === 'list' ? ((a[q.key] as Answers[] | null) ?? []).map((entry) => answered(q.questions!, entry)) : (a[q.key] ?? null)]))
/** Required answers that are missing, by their label; those of an entry with its name and place. */
export const missing = (questions: Question[], a: Answers): string[] =>
  askedOf(questions, a).flatMap((q) => {
    const v = a[q.key]
    if (q.type === 'yes') return []
    if (q.type === 'list') return Array.isArray(v) && v.length ? v.flatMap((entry, n) => missing(q.questions!, entry).map((label) => `${q.item} ${n + 1}: ${label}`)) : q.optional ? [] : [q.label]
    return q.optional || (v !== undefined && v !== null && v !== '') ? [] : [q.label]
  })
