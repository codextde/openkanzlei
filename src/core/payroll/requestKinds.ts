/** Certificates the insurers and offices want in single cases, apart from the running notices. No calculation: also for the browser. */
export type Answers = Record<string, string | number | boolean | null>
export interface Question {
  key: string
  label: string
  type: 'yes' | 'date' | 'text' | 'number' | 'money' | 'choice'
  hint?: string
  options?: Record<string, string>
  /** Asked only then. */
  when?: (a: Answers) => boolean
  optional?: boolean
}
export interface RequestKind {
  /** Official reason, when there is one. */
  code: string
  title: string
  to: string
  /** What the user picks as the time: whole months, a range of days, or the first day only. */
  period: 'months' | 'range' | 'day'
  label: string
  about: string
  questions: Question[]
}

export const payTypes = { '1': 'Stundenlohn', '2': 'Festes Monatsentgelt', '3': 'Sonstiges, zum Beispiel Akkord oder Provision' }
/** Area of the Regulation (EC) 883/2004 and the United Kingdom. */
export const a1Countries: Record<string, string> = Object.fromEntries(
  'AT BE BG HR CY CZ DK EE FI FR GR HU IE IT LV LT LU MT NL PL PT RO SE SI SK ES IS LI NO CH GB'.split(' ').map((c) => [c, new Intl.DisplayNames('de', { type: 'region' }).of(c)!] as const).sort((a, b) => a[1].localeCompare(b[1], 'de')),
)
const sectors = ['Land- und Forstwirtschaft, Fischerei', 'Bergbau, Steine und Erden', 'Verarbeitendes Gewerbe', 'Energieversorgung', 'Wasser, Abwasser, Abfall', 'Baugewerbe', 'Groß- und Einzelhandel', 'Verkehr und Lagerei, ohne Güter auf der Straße', 'Güterbeförderung auf der Straße', 'Gastgewerbe', 'Information und Kommunikation', 'Finanzen und Versicherungen', 'Grundstücke und Wohnungen', 'Freiberuflich, wissenschaftlich, technisch', 'Sonstige wirtschaftliche Dienstleistungen', 'Überlassung von Arbeitskräften', 'Öffentliche Verwaltung', 'Erziehung und Unterricht', 'Gesundheit und Soziales', 'Kunst, Unterhaltung, Erholung', 'Sonstige Dienstleistungen', 'Private Haushalte']

const payType: Question = { key: 'payType', label: 'Entgeltart', type: 'choice', options: payTypes }
const replaced = (a: Answers) => a.replaces === true
const fixed = (a: Answers) => a.noFixed !== true

export const requestKinds = {
  sick: {
    code: '01', title: 'Krankengeld', to: 'Krankenkasse', period: 'day', label: 'Krank seit', about: 'Sobald die Entgeltfortzahlung endet (§ 107 SGB IV)',
    questions: [
      { key: 'workedFirstDay', label: 'Am ersten Tag noch gearbeitet', type: 'yes' }, payType,
      { key: 'during', label: 'Brutto im Monat, das während des Krankengelds weiterläuft', hint: 'Nur wenn es zusammen mit dem Krankengeld das Netto um mehr als 50 € übersteigt', type: 'money', optional: true },
      { key: 'duringUntil', label: 'Weiter gezahlt bis', hint: 'Leer: laufend', type: 'date', optional: true, when: (a) => Number(a.during) > 0 },
    ],
  },
  childSick: {
    code: '02', title: 'Kinderkrankengeld', to: 'Krankenkasse', period: 'range', label: 'Freigestellt', about: 'Nach der Abrechnung des Monats, für jede Freistellung eine Meldung (§ 107 SGB IV)',
    questions: [
      { key: 'workedFirstDay', label: 'Am ersten Tag gearbeitet und voll bezahlt', type: 'yes' },
      { key: 'paidLeave', label: 'Anspruch auf bezahlte Freistellung (§ 616 BGB)', type: 'choice', options: { '3': 'Im Arbeitsvertrag ausgeschlossen', '1': 'Im Tarifvertrag ausgeschlossen', '2': 'In einer Betriebsvereinbarung ausgeschlossen', '0': 'Besteht für einen Teil der Tage', '4': 'Besteht für alle Tage' } },
      { key: 'paidDays', label: 'Bezahlte Arbeitstage in diesem Zeitraum', type: 'number', when: (a) => a.paidLeave === '0' },
      { key: 'paidDaysYear', label: 'Bezahlte Tage für dieses Kind vorher im Jahr', type: 'number', optional: true },
    ],
  },
  maternity: { code: '03', title: 'Mutterschaftsgeld', to: 'Krankenkasse', period: 'day', label: 'Beginn der Schutzfrist', about: 'Zu Beginn der Schutzfrist (§ 107 SGB IV)', questions: [payType] },
  prior: { code: '41', title: 'Anfrage zu Vorerkrankungen', to: 'Krankenkasse', period: 'day', label: 'Krank seit', about: 'Wenn frühere Krankheiten auf die sechs Wochen angerechnet werden könnten (§ 3 EFZG)', questions: [] },
  multi: {
    code: '58', title: 'GKV-Monatsmeldung', to: 'Krankenkasse', period: 'months', label: 'Monate', about: 'Nur auf Anforderung der Krankenkasse, mit der nächsten Abrechnung, spätestens nach sechs Wochen (§ 11b DEÜV)',
    questions: [{ key: 'asked', label: 'Angefordert am', type: 'date' }],
  },
  parental: { code: 'rvBEA', title: 'Entgeltdaten für das Elterngeld', to: 'Elterngeldstelle', period: 'months', label: 'Monate', about: 'Auf Anforderung der Elterngeldstelle über die Rentenversicherung (§ 108a SGB IV)', questions: [] },
  a1: {
    code: 'A1', title: 'A1-Bescheinigung', to: 'Krankenkasse, Rentenversicherung oder Versorgungswerk', period: 'range', label: 'Einsatz im Ausland', about: 'Vor jedem Einsatz in EU, EWR, Schweiz oder Vereinigtem Königreich (§ 106 SGB IV)',
    questions: [
      { key: 'country', label: 'Land', type: 'choice', options: a1Countries },
      { key: 'activity', label: 'Tätigkeit im Ausland', hint: 'Tätigkeitsschlüssel, Stellen 1 bis 5', type: 'text' },
      { key: 'noFixed', label: 'Keine feste Beschäftigungsstelle', type: 'yes' },
      { key: 'place', label: 'Name der Beschäftigungsstelle', type: 'text', when: fixed },
      { key: 'street', label: 'Straße und Hausnummer', type: 'text', when: fixed, optional: true },
      { key: 'zip', label: 'Postleitzahl', type: 'text', when: fixed },
      { key: 'city', label: 'Ort', type: 'text', when: fixed },
      { key: 'earlier', label: 'In den letzten zwei Monaten schon dort im Einsatz', type: 'yes' },
      { key: 'earlierFrom', label: 'Früherer Einsatz von', type: 'date', when: (a) => a.earlier === true },
      { key: 'earlierTo', label: 'Früherer Einsatz bis', type: 'date', when: (a) => a.earlier === true },
      { key: 'leased', label: 'Wird dort an ein anderes Unternehmen überlassen', type: 'yes' },
      { key: 'replaces', label: 'Löst eine zuvor entsandte Person ab', type: 'yes' },
      { key: 'replacedName', label: 'Name der abgelösten Person', type: 'text', when: replaced },
      { key: 'replacedBirth', label: 'Geburtsdatum der abgelösten Person', type: 'date', when: replaced },
      { key: 'plannedFrom', label: 'Ihr Einsatz geplant von', type: 'date', when: replaced },
      { key: 'plannedTo', label: 'Ihr Einsatz geplant bis', type: 'date', when: replaced },
      { key: 'actualFrom', label: 'Ihr Einsatz tatsächlich von', type: 'date', when: replaced },
      { key: 'actualTo', label: 'Ihr Einsatz tatsächlich bis', type: 'date', when: replaced },
      { key: 'reason', label: 'Grund der Ablösung', type: 'choice', options: { '1': 'Erkrankung', '2': 'Kündigung', '3': 'Betriebsbedingter Wechsel' }, when: replaced },
      { key: 'insuredBefore', label: 'Mindestens einen Monat davor deutsches Sozialversicherungsrecht', type: 'yes' },
      { key: 'bound', label: 'Einstellung, Vertrag, Kündigung, Aufgaben und Lohn liegen allein beim deutschen Betrieb', type: 'yes' },
      { key: 'turnover', label: 'Mindestens 25 % des Umsatzes in Deutschland', type: 'yes' },
      { key: 'staff', label: 'Mindestens 25 % der Beschäftigten in Deutschland', type: 'yes' },
      { key: 'legalForm', label: 'Rechtsform', type: 'choice', options: { '1': 'Personen- oder Kapitalgesellschaft', '2': 'Öffentlicher Arbeitgeber', '3': 'Sonstiges, zum Beispiel Verein' } },
      { key: 'sector', label: 'Wirtschaftssektor', type: 'choice', options: Object.fromEntries(sectors.map((s, n) => [String(n + 1), s])) },
      { key: 'email', label: 'E-Mail des Betriebs', hint: 'Nur ein Funktionspostfach, keine persönliche Adresse', type: 'text', optional: true },
    ],
  },
} satisfies Record<string, RequestKind>
export type RequestKindName = keyof typeof requestKinds
export const requestKind = (k: RequestKindName): RequestKind => requestKinds[k]

/** Answers about the firm, kept for the next A1. */
export const firmAnswers = ['turnover', 'staff', 'legalForm', 'sector', 'email'] as const
export const firstAnswers = (kind: RequestKindName, person: { payType: string; activity: string | null }, firm: Answers): Answers => {
  const all: Answers = kind === 'a1' ? { noFixed: false, earlier: false, leased: false, replaces: false, insuredBefore: false, bound: false, turnover: false, staff: false, activity: person.activity, ...firm } : { workedFirstDay: false, payType: person.payType }
  return Object.fromEntries(Object.entries(all).filter(([k]) => requestKind(kind).questions.some((q) => q.key === k)))
}
export const asked = (kind: RequestKindName, a: Answers): Question[] => requestKind(kind).questions.filter((q) => q.when?.(a) ?? true)
