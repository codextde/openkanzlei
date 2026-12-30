import type { Answers, Question, RequestKind } from './requestKinds.ts'

/** Certificates for the Bundesagentur für Arbeit (BEA procedure, § 313a SGB III). The keys follow its Schlüsselverzeichnis 4.6. */
export const endedBy = {
  '0': 'Befristung abgelaufen', '1': 'Arbeitgeber', '2': 'Arbeitnehmer', '3': 'Arbeitnehmer, der Arbeitgeber hätte sonst zum selben Tag gekündigt',
  '4': 'Aufhebungsvertrag', '5': 'Aufhebungsvertrag, der Arbeitgeber hätte sonst zum selben Tag gekündigt', '6': 'Gesetz oder Tarifvertrag, zum Beispiel Ende der Ausbildung',
} as const
export const noticeUnits = { '1': 'Kalendertage', '2': 'Werktage', '3': 'Wochen', '4': 'Monate' } as const
export const noticeEnds = { '1': 'zum Ende der Woche', '2': 'zum 15. des Monats', '3': 'zum Monatsende', '4': 'zum Ende des Vierteljahres', '5': 'zum Ende des Halbjahres', '6': 'zum Jahresende', '7': 'ohne festes Ende' } as const
const sure = { J: 'Ja', N: 'Nein', U: 'Noch ungewiss' }
const by = (...codes: string[]) => (a: Answers) => codes.includes(String(a.endedBy ?? ''))
const ended = by('1', '2', '3', '4', '5')
const limited = (a: Answers) => a.limited === 'J' || a.limited === 'Z'
const paid = (a: Answers) => a.benefits === 'J' || a.benefits === 'U'
const yes = (key: string, label: string, when?: Question['when']): Question => ({ key, label, type: 'yes', ...(when ? { when } : {}) })
const date = (key: string, label: string, when?: Question['when'], more: Partial<Question> = {}): Question => ({ key, label, type: 'date', ...(when ? { when } : {}), ...more })

const leaving: Question[] = [
  date('contractEnd', 'Ende des Arbeitsverhältnisses', undefined, { hint: 'Nur wenn es an einem anderen Tag endet', optional: true }),
  date('exhausted', 'Krankengeld ausgeschöpft seit', undefined, { hint: 'Nur bei Aussteuerung, auch wenn das Arbeitsverhältnis weiter besteht', optional: true }),
  { key: 'endedBy', label: 'Beendet durch', type: 'choice', options: endedBy, when: (a) => !a.exhausted },
  date('givenOn', 'Gekündigt oder vereinbart am', ended),
  { key: 'delivered', label: 'Kündigung zugestellt', type: 'choice', options: { '1': 'Persönlich', '2': 'Per Post oder Boten' }, when: by('1') },
  { key: 'lawsuit', label: 'Kündigungsschutzklage', type: 'choice', options: { J: 'Ja', N: 'Nein', U: 'Unbekannt' }, when: by('1') },
  { key: 'social', label: 'Sozialauswahl', type: 'choice', options: { J: 'Vorgenommen', N: 'Nicht vorgenommen', E: 'Entfällt, personenbedingte Kündigung' }, when: by('1', '4', '5') },
  date('wouldBeOn', 'Der Arbeitgeber hätte gekündigt am', by('3', '5')), date('wouldBeTo', 'Und zwar zum', by('3', '5')),
  { key: 'notice', label: 'Kündigungsfrist des Arbeitgebers', type: 'number', when: ended }, { key: 'noticeUnit', label: 'Einheit der Frist', type: 'choice', options: noticeUnits, when: ended }, { key: 'noticeTo', label: 'Kündigung möglich', type: 'choice', options: noticeEnds, when: ended },
  { key: 'limited', label: 'Befristeter Vertrag', type: 'choice', options: { N: 'Nein', J: 'Ja, bis zu einem Tag', Z: 'Ja, bis zu einem Zweck' } },
  date('limitedSigned', 'Befristeter Vertrag geschlossen am', limited), date('limitedFirst', 'Damals befristet bis', limited),
  date('extendedOn', 'Zuletzt verlängert am', limited, { optional: true }), date('extendedTo', 'Verlängert bis', (a) => limited(a) && Boolean(a.extendedOn)),
  date('releasedFrom', 'Unwiderruflich freigestellt ab', undefined, { hint: 'Nur bei weiter gezahltem Entgelt', optional: true }),
  { key: 'benefits', label: 'Abfindung, Urlaubsabgeltung oder ähnliche Leistung', type: 'choice', options: sure },
  { key: 'unsure', label: 'Warum ungewiss', type: 'choice', options: { '1': 'Anspruch streitig', '2': 'Anspruch unklar', '3': 'Noch nicht abgerechnet', '4': 'Sonstiges' }, when: (a) => [a.benefits, ...(paid(a) ? [a.severance, a.paidOn, a.vacationPaid, a.earlyRetirement] : [])].includes('U') },
  { key: 'severance', label: 'Abfindung', type: 'choice', options: sure, when: paid }, { key: 'severancePay', label: 'Abfindung, brutto', type: 'money', when: (a) => paid(a) && a.severance === 'J' },
  { key: 'paidOn', label: 'Entgelt über das Ende hinaus', type: 'choice', options: sure, when: paid }, date('paidOnUntil', 'Entgelt gezahlt bis', (a) => paid(a) && a.paidOn === 'J'),
  { key: 'vacationPaid', label: 'Urlaubsabgeltung', type: 'choice', options: sure, when: paid }, date('vacationUntil', 'Der Urlaub hätte gedauert bis', (a) => paid(a) && a.vacationPaid === 'J', { hint: 'Vom Ende des Arbeitsverhältnisses an gezählt' }),
  { key: 'earlyRetirement', label: 'Vorruhestandsgeld', type: 'choice', options: sure, when: paid }, date('earlyFrom', 'Vorruhestandsgeld ab', (a) => paid(a) && a.earlyRetirement === 'J'), { key: 'earlyShare', label: 'Vorruhestandsgeld in Prozent des Bruttos', type: 'number', when: (a) => paid(a) && a.earlyRetirement === 'J' },
  yes('settled', 'Der letzte Monat war beim Ausscheiden schon fertig abgerechnet'), yes('long', 'Entgelt der letzten 24 Monate wird verlangt'), yes('agreedRelease', 'Die Freistellung war einvernehmlich', (a) => Boolean(a.releasedFrom)),
  yes('written', 'Schriftlich gekündigt', by('1')), yes('limitedWritten', 'Befristung schriftlich vereinbart', limited), yes('goingOn', 'Mindestens zwei Monate vorgesehen und Weiterbeschäftigung in Aussicht gestellt', limited),
  yes('offer', 'Betriebsbedingt mit Angebot einer Abfindung (§ 1a KSchG)', by('1', '3', '5')), yes('halfPay', 'Abfindung höchstens ein halbes Monatsentgelt je Jahr', (a) => paid(a) && a.severance === 'J' && a.offer === true), yes('anyway', 'Die Abfindung hätte es auch bei einer Kündigung des Arbeitgebers gegeben', (a) => paid(a) && a.severance === 'J' && by('2', '3', '4', '5')(a)),
  yes('conduct', 'Wegen vertragswidrigen Verhaltens', by('1', '3', '5')), yes('warned', 'Vorher abgemahnt', (a) => by('1', '3', '5')(a) && a.conduct === true), date('warnedOn', 'Abgemahnt am', (a) => by('1', '3', '5')(a) && a.conduct === true && a.warned === true),
  yes('extra', 'Weitere Vereinbarungen vor oder nach der Kündigung', ended), yes('protected', 'Ordentliche Kündigung war ausgeschlossen', ended), yes('forever', 'Ausgeschlossen ohne zeitliche Grenze', (a) => ended(a) && a.protected === true),
  yes('important', 'Fristgebunden aus wichtigem Grund gekündigt', (a) => ended(a) && a.protected === true && a.forever === true), yes('onlyPaid', 'Ordentliche Kündigung nur gegen Abfindung zulässig', ended), yes('onlyPaidReason', 'Ein wichtiger Grund für eine fristgebundene Kündigung lag zugleich vor', (a) => ended(a) && a.onlyPaid === true),
]
const weeks = Array.from({ length: 6 }, (_, n): Question => ({ key: `week${n + 1}`, label: `Stunden in der ${n + 1}. Kalenderwoche des Monats`, ...(n ? {} : { hint: 'Leer: nach den vereinbarten Arbeitstagen, ohne Fehlzeiten' }), type: 'hours', optional: true }))

export const agencyKinds = {
  work: { code: 'BEA', title: 'Arbeitsbescheinigung', to: 'Bundesagentur für Arbeit', period: 'day', label: 'Letzter Tag der Beschäftigung', about: 'Auf Verlangen des Mitarbeiters oder der Agentur für Arbeit, sofort nach dem Ende der Beschäftigung (§ 312 SGB III)', questions: leaving },
  sideIncome: {
    code: 'BEA', title: 'Nebeneinkommen bei Arbeitslosengeld', to: 'Bundesagentur für Arbeit', period: 'month', label: 'Monat', about: 'Auf Verlangen, nach der Abrechnung des Monats (§ 313 SGB III)',
    questions: [
      date('onceFrom', 'Einmalzahlung für die Zeit ab', undefined, { hint: 'Nur wenn der Monat eine enthält', optional: true }), date('onceTo', 'Bis', (a) => Boolean(a.onceFrom)), ...weeks,
      yes('same', 'Entgelt und Stunden bleiben künftig gleich'), yes('low', 'Künftig wechselnd, aber höchstens 165 € im Monat und unter 15 Stunden in der Woche', (a) => a.same !== true), yes('voluntary', 'Ehrenamt mit Aufwandsentschädigung'), yes('helper', 'Mithelfender Familienangehöriger'),
    ],
  },
} satisfies Record<string, RequestKind>
