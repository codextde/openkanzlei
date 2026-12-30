export const deadlineKinds = {
  ustva: 'Umsatzsteuer-Voranmeldung',
  zm: 'Zusammenfassende Meldung',
  oss: 'One-Stop-Shop',
  lsta: 'Lohnsteuer-Anmeldung',
  sv: 'Beitragsnachweis',
  payroll: 'Lohnabrechnung',
  return: 'Steuererklärung',
  accounts: 'Jahresabschluss',
  publication: 'Offenlegung',
  objection: 'Einspruch',
  payment: 'Steuerzahlung',
  court: 'Gericht',
  other: 'Sonstige Frist',
} as const
export type DeadlineKind = keyof typeof deadlineKinds

export const engagementKinds = {
  bookkeeping: 'Buchführung',
  payroll: 'Lohn',
  accounts: 'Jahresabschluss',
  returns: 'Steuererklärungen',
  advice: 'Beratung',
  other: 'Sonstiges',
} as const
export type EngagementKind = keyof typeof engagementKinds

/** Work that repeats every month and is tracked month by month. */
export const monthlyKinds: EngagementKind[] = ['bookkeeping', 'payroll']

export const engagementStates = {
  planned: 'Geplant',
  waiting: 'Unterlagen fehlen',
  working: 'In Arbeit',
  review: 'Zur Prüfung',
  approval: 'Beim Mandanten',
  done: 'Fertig',
} as const
export type EngagementState = keyof typeof engagementStates

export const billingKinds = { stbvv: 'Nach StBVV', hours: 'Nach Stunden', flat: 'Pauschal', monthly: 'Monatspauschale', none: 'Nicht abrechnen' } as const
export type Billing = keyof typeof billingKinds

export const absenceKinds = { vacation: 'Urlaub', sick: 'Krank', training: 'Fortbildung', other: 'Sonstiges' } as const
export const taskStates = { open: 'Offen', doing: 'In Arbeit', waiting: 'Wartet', done: 'Erledigt' } as const
export const repeats = { week: 'Jede Woche', month: 'Jeden Monat', quarter: 'Jedes Quartal', year: 'Jedes Jahr' } as const
export type Repeat = keyof typeof repeats
export const roles = { lead: 'Berufsträger', clerk: 'Sachbearbeitung', payroll: 'Lohn', office: 'Sekretariat', client: 'Mandant' } as const

export const postKinds = { letter: 'Brief', assessment: 'Bescheid', court: 'Gericht', audit: 'Prüfungsanordnung', contract: 'Vertrag', invoice: 'Rechnung', documents: 'Unterlagen', other: 'Sonstiges' } as const
export const channels = { post: 'Post', email: 'E-Mail', portal: 'Mandantenportal', elster: 'ELSTER', besst: 'beSt', fax: 'Fax', hand: 'Abgabe vor Ort' } as const
export const taxKinds = { est: 'Einkommensteuer', kst: 'Körperschaftsteuer', gewst: 'Gewerbesteuer', gewstm: 'Gewerbesteuermessbetrag', ust: 'Umsatzsteuer', feststellung: 'Gesonderte Feststellung', lst: 'Lohnsteuer', other: 'Andere Steuer' } as const

export const contactRoles = { managing: 'Geschäftsführung', shareholder: 'Gesellschafter', spouse: 'Ehepartner', child: 'Kind', contact: 'Ansprechpartner', bank: 'Bank', lawyer: 'Rechtsanwalt', insurer: 'Versicherung', other: 'Sonstige' } as const
export const risks = { low: 'Gering', normal: 'Normal', high: 'Erhöht' } as const
export const idKinds = { idcard: 'Personalausweis', passport: 'Reisepass', register: 'Registerauszug', permit: 'Aufenthaltstitel' } as const
export const idMethods = { person: 'Persönlich vor Ort', eid: 'Online-Ausweis', video: 'Videoident', known: 'Schon früher geprüft' } as const
export const paperKinds = { engagement: 'Mandatsvereinbarung', terms: 'Auftragsbedingungen', fee: 'Vergütungsvereinbarung', liability: 'Haftungsbegrenzung', privacy: 'Auftragsverarbeitung', poa: 'Vollmacht' } as const
export const paperStates = { draft: 'Entwurf', sent: 'Verschickt', signed: 'Unterschrieben', revoked: 'Widerrufen' } as const
export const qualificationKinds = { title: 'Berufstitel', specialist: 'Fachberater', certificate: 'Zertifikat', degree: 'Abschluss', other: 'Sonstiges' } as const
export const trainingKinds = { seminar: 'Seminar', online: 'Online-Seminar', internal: 'Schulung in der Kanzlei', reading: 'Selbststudium' } as const
export const offerStates = { draft: 'Entwurf', sent: 'Verschickt', accepted: 'Angenommen', declined: 'Abgelehnt' } as const
export const noteKinds = { call: 'Telefonat', meeting: 'Besprechung', email: 'E-Mail', portal: 'Mandantenportal', other: 'Sonstiges' } as const
export const consentWays = { form: 'Formular mit Unterschrift', email: 'E-Mail', portal: 'Mandantenportal', web: 'Anmeldung mit Bestätigung' } as const
export const mailingStates = { draft: 'Entwurf', sending: 'Wird verschickt', sent: 'Verschickt' } as const
export const watchKinds = { deadline: 'Fristen', budget: 'Stunden', fees: 'Offene Rechnungen', unbilled: 'Nicht abgerechnet', margin: 'Ertrag' } as const
export const findingLevels = { hint: 'Hinweis', flaw: 'Mangel', severe: 'Schwerer Mangel' } as const
