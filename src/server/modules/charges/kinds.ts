export const chargeKinds = {
  latePayment: { label: 'Säumniszuschlag', law: '§ 240 AO' },
  full: { label: 'Zinsen auf Nachzahlung oder Erstattung', law: '§ 233a AO' },
  lateFee: { label: 'Verspätungszuschlag', law: '§ 152 AO' },
  deferral: { label: 'Stundungszinsen', law: '§ 234 AO' },
  evasion: { label: 'Hinterziehungszinsen', law: '§ 235 AO' },
  litigation: { label: 'Prozesszinsen auf Erstattungen', law: '§ 236 AO' },
  suspension: { label: 'Aussetzungszinsen', law: '§ 237 AO' },
} as const
export type ChargeKind = keyof typeof chargeKinds

export const lateFeeKinds = {
  annual: 'Jahreserklärung (ESt, KSt, GewSt, USt)',
  base: 'Messbetrag, Zerlegung',
  income: 'Gesonderte Feststellung',
  event: 'Anmeldung nach § 48a, § 50a EStG oder KapESt',
  periodic: 'Voranmeldung, Lohnsteueranmeldung',
} as const

export const letterKinds = { objection: 'Einspruch', settlement: 'Antrag auf Abrechnungsbescheid', remission: 'Antrag auf Erlass' } as const
export type LetterKind = keyof typeof letterKinds

export interface Ground {
  label: string
  kinds: ChargeKind[]
  text: string
  /** AEAO zu § 240 Nr. 5: only half may be remitted. */
  half?: boolean
}
/** Reasons the Anwendungserlass names (AEAO zu § 240 Nr. 5, zu § 234 Nr. 11, § 233a Abs. 8 AO); `other` leaves the words to the writer. */
export const grounds: Record<string, Ground> = {
  oversight: { label: 'Bisher pünktlich, offenbares Versehen', kinds: ['latePayment'], text: 'Unsere Mandantschaft hat ihre Steuern bisher pünktlich gezahlt. Die verspätete Zahlung beruht auf einem offenbaren Versehen (AEAO zu § 240, Nr. 5 Buchst. b).' },
  illness: { label: 'Plötzliche Erkrankung', kinds: ['latePayment'], text: 'Unsere Mandantschaft ist plötzlich erkrankt und konnte deshalb nicht pünktlich zahlen. Bis zum Ablauf der Zahlungsfrist war es ihr auch nicht möglich, jemanden mit der Zahlung zu beauftragen (AEAO zu § 240, Nr. 5 Buchst. a).' },
  insolvent: { label: 'Zahlungsunfähig und überschuldet (Hälfte)', kinds: ['latePayment'], half: true, text: 'Unsere Mandantschaft war im Säumniszeitraum zahlungsunfähig und überschuldet. Als Druckmittel konnten die Zuschläge ihren Zweck nicht mehr erreichen. Wir beantragen den Erlass der Hälfte (AEAO zu § 240, Nr. 5 Buchst. c).' },
  instalments: { label: 'Ratenzahlung bis an die Grenze (Hälfte)', kinds: ['latePayment'], half: true, text: 'Unsere Mandantschaft hat die Steuer in Raten gezahlt, die das Finanzamt bewilligt oder hingenommen hat. Damit war ihre Leistungsfähigkeit ausgeschöpft. Wir beantragen den Erlass der Hälfte (AEAO zu § 240, Nr. 5 Buchst. d).' },
  noInterest: { label: 'Hauptschuld hätte erlassen oder zinslos gestundet werden müssen', kinds: ['latePayment'], text: 'Im Säumniszeitraum lagen die Voraussetzungen für einen Erlass der Steuer oder für eine zinslose Stundung vor. Die Zuschläge sind deshalb in voller Höhe zu erlassen (AEAO zu § 240, Nr. 5 Buchst. e).' },
  refused: { label: 'Aussetzung zu Unrecht abgelehnt', kinds: ['latePayment'], text: 'Die Steuerfestsetzung wurde im Rechtsbehelfsverfahren zugunsten unserer Mandantschaft geändert. Sie hatte alles getan, um die Aussetzung der Vollziehung zu erreichen. Der Antrag wurde abgelehnt, obwohl die Aussetzung möglich und geboten war (AEAO zu § 240, Nr. 5 Buchst. f).' },
  voluntary: { label: 'Vor dem Bescheid freiwillig gezahlt', kinds: ['full'], text: 'Unsere Mandantschaft hat auf die Nachzahlung schon vor dem Bescheid gezahlt, und das Finanzamt hat die Zahlung angenommen. Die darauf entfallenden Zinsen sind zu erlassen (§ 233a Abs. 8 AO).' },
  hardship: { label: 'Vorübergehende Notlage', kinds: ['deferral', 'suspension'], text: 'Die Erhebung der Zinsen wäre nach Lage des Falles unbillig. Unsere Mandantschaft ist ohne eigenes Verschulden in Zahlungsschwierigkeiten geraten (§ 234 Abs. 2 AO, bei Aussetzungszinsen in Verbindung mit § 237 Abs. 4 AO).' },
  early: { label: 'Mehr als einen Monat früher getilgt', kinds: ['deferral'], text: 'Unsere Mandantschaft hat den gestundeten Betrag mehr als einen Monat vor der Fälligkeit gezahlt. Für die Zeit ab Eingang der Zahlung bitten wir, auf die Zinsen zu verzichten (§ 234 Abs. 2 AO, AEAO zu § 234, Nr. 1).' },
  other: { label: 'Eigene Begründung', kinds: ['latePayment', 'full', 'lateFee', 'deferral', 'evasion', 'suspension'], text: 'Die Erhebung ist nach Lage des einzelnen Falles unbillig, weil …' },
}
export const mayWrite = (kind: ChargeKind, letter: LetterKind): boolean => (letter === 'settlement' ? kind === 'latePayment' : letter === 'objection' ? kind !== 'latePayment' : kind !== 'litigation')
