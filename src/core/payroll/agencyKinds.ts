import { a1Countries } from './a1Kinds.ts'
import type { Answers, Question, RequestKind } from './requestKinds.ts'

/** Certificates for the Bundesagentur für Arbeit (BEA procedure, § 313a SGB III). The keys follow its Schlüsselverzeichnis 4.6. */
export const endedBy = {
  '0': 'Befristung abgelaufen', '1': 'Arbeitgeber', '2': 'Arbeitnehmer', '3': 'Arbeitnehmer, der Arbeitgeber hätte sonst zum selben Tag gekündigt',
  '4': 'Aufhebungsvertrag', '5': 'Aufhebungsvertrag, der Arbeitgeber hätte sonst zum selben Tag gekündigt', '6': 'Gesetz oder Tarifvertrag, zum Beispiel Ende der Ausbildung',
} as const
export const noticeUnits = { '1': 'Kalendertage', '2': 'Werktage', '3': 'Wochen', '4': 'Monate' } as const
export const noticeEnds = { '1': 'zum Ende der Woche', '2': 'zum 15. des Monats', '3': 'zum Monatsende', '4': 'zum Ende des Vierteljahres', '5': 'zum Ende des Halbjahres', '6': 'zum Jahresende', '7': 'ohne festes Ende' } as const
/** Why the weekly hours changed (AZAEGR). Some follow from the hours themselves. */
export const hoursReasons = {
  '1': 'Altersteilzeit', '2': 'Wertguthaben, Arbeit und Freistellung im Wechsel', '3': 'Elternzeit', '4': 'Pflegezeit (§ 3 Abs. 1 PflegeZG)', '5': 'Vollzeit auf Teilzeit', '6': 'Änderung innerhalb der Teilzeit',
  '7': 'Teilzeit auf Vollzeit', '8': 'Tarifvertrag oder Betriebsvereinbarung zur Beschäftigungssicherung', '9': 'Familienpflegezeit und die Zeit danach', '10': 'Änderung innerhalb der Vollzeit', '11': 'Sonstiges', '12': 'Betreuung oder Begleitung von Angehörigen (§ 3 Abs. 5, 6 PflegeZG)',
} as const
/** No claims given up, or which (AVVERZ). */
const waivers = { '0': 'Kein Verzicht', '1': 'Auf die Abfindung', '2': 'Auf Entgelt über das Ende hinaus', '3': 'Auf die Urlaubsabgeltung', '4': 'Auf Abfindung und Entgelt über das Ende hinaus', '5': 'Auf Abfindung und Urlaubsabgeltung', '6': 'Auf Entgelt über das Ende hinaus und Urlaubsabgeltung', '7': 'Auf alle drei' }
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
  { key: 'socialAgency', label: 'Agentur für Arbeit, die die Auswahl geprüft hat', hint: 'Nummer der Dienststelle, drei oder fünf Ziffern. Leer: keine Prüfung', type: 'text', optional: true, when: (a) => by('1', '4', '5')(a) && a.social === 'J' },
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
const placeOfWork: Question[] = [
  { key: 'placeCity', label: 'Arbeitsort zuletzt', hint: 'Nur wenn er nicht am Ort der Firma liegt. Leer: Betriebsstätte beim Mitarbeiter', type: 'text', optional: true },
  { key: 'placeZip', label: 'Postleitzahl des Arbeitsorts', type: 'text', when: (a) => Boolean(a.placeCity) }, { key: 'placeCountry', label: 'Land des Arbeitsorts', hint: 'Leer: Deutschland', type: 'choice', options: a1Countries, optional: true, when: (a) => Boolean(a.placeCity) },
]
/** What the pay slips here and the employee's data may not know. */
const beyond = (gross: string, once: string): Question[] => [
  ...placeOfWork,
  {
    key: 'hours', label: 'Geänderte Wochenstunden mit besonderem Grund', hint: 'Altersteilzeit, Wertguthaben und der Wechsel zwischen Vollzeit und Teilzeit ergeben sich von selbst, solange kein anderer Grund zutrifft', type: 'list', item: 'Änderung', most: 12, optional: true,
    questions: [
      { key: 'from', label: 'Geändert ab', type: 'date' }, { key: 'was', label: 'Wochenstunden bis dahin', hint: 'Nur wenn sie beim Mitarbeiter nicht stehen', type: 'hours', optional: true },
      { key: 'reason', label: 'Grund', hint: 'Leer: ergibt sich aus den Stunden', type: 'choice', options: hoursReasons, optional: true },
    ],
  },
  {
    key: 'earlierPay', label: 'Entgelt aus dem früheren Lohnprogramm', hint: 'Für jeden Monat vor dem Wechsel, der verlangt wird. Monate ohne Entgelt mit 0', type: 'list', item: 'Monat', most: 36, optional: true,
    questions: [{ key: 'from', label: 'Beginn', type: 'date' }, { key: 'to', label: 'Ende', type: 'date' }, { key: 'gross', label: gross, type: 'money' }, { key: 'once', label: once, type: 'money', optional: true }],
  },
]
const pick = (...keys: string[]): Question[] => keys.map((key) => leaving.find((q) => q.key === key)!)
/** For the law between states fewer facts count, and the vacation in days and euros. */
const abroad: Question[] = [
  date('left', 'Letzter Tag der Beschäftigung'), ...pick('contractEnd', 'exhausted', 'endedBy', 'givenOn', 'lawsuit', 'notice', 'noticeUnit', 'noticeTo', 'limited', 'limitedFirst', 'releasedFrom', 'benefits', 'unsure', 'severance', 'severancePay', 'paidOn', 'paidOnUntil', 'vacationPaid', 'vacationUntil'),
  { key: 'vacationDays', label: 'Abgegoltene Urlaubstage', type: 'number', when: (a) => paid(a) && a.vacationPaid === 'J' }, { key: 'vacationPay', label: 'Urlaubsabgeltung, brutto', hint: 'Leer: aus der Abrechnung', type: 'money', optional: true, when: (a) => paid(a) && a.vacationPaid === 'J' },
  { key: 'waived', label: 'Verzicht auf Ansprüche', type: 'choice', options: waivers }, ...beyond('Laufendes Gesamtbrutto', 'Sonstige Bezüge'), ...pick('agreedRelease', 'offer', 'conduct'),
]
const weeks = Array.from({ length: 6 }, (_, n): Question => ({ key: `week${n + 1}`, label: `Stunden in der ${n + 1}. Kalenderwoche des Monats`, ...(n ? {} : { hint: 'Leer: nach den vereinbarten Arbeitstagen, ohne Fehlzeiten' }), type: 'hours', optional: true }))

export const agencyKinds = {
  work: { code: 'BEA', title: 'Arbeitsbescheinigung', to: 'Bundesagentur für Arbeit', period: 'day', label: 'Letzter Tag der Beschäftigung', about: 'Auf Verlangen des Mitarbeiters oder der Agentur für Arbeit, sofort nach dem Ende der Beschäftigung (§ 312 SGB III)', questions: [...leaving, ...beyond('Laufendes SV-Brutto', 'Einmalzahlungen')] },
  workAbroad: {
    code: 'BEA', title: 'Arbeitsbescheinigung für andere Staaten', to: 'Bundesagentur für Arbeit', period: 'range', label: 'Verlangt ab', until: 'Verlangt bis', about: 'Auf Schreiben der Agentur für Arbeit, für Arbeitslosengeld in EU, EWR, der Schweiz oder dem Vereinigten Königreich. Der Zeitraum steht im Schreiben (§ 312a SGB III)',
    questions: abroad,
  },
  sideIncome: {
    code: 'BEA', title: 'Nebeneinkommen bei Arbeitslosengeld', to: 'Bundesagentur für Arbeit', period: 'month', label: 'Monat', about: 'Auf Verlangen, nach der Abrechnung des Monats (§ 313 SGB III)',
    questions: [
      date('onceFrom', 'Einmalzahlung für die Zeit ab', undefined, { hint: 'Nur wenn der Monat eine enthält', optional: true }), date('onceTo', 'Bis', (a) => Boolean(a.onceFrom)), ...weeks,
      yes('same', 'Entgelt und Stunden bleiben künftig gleich'), yes('low', 'Künftig wechselnd, aber höchstens 165 € im Monat und unter 15 Stunden in der Woche', (a) => a.same !== true), yes('voluntary', 'Ehrenamt mit Aufwandsentschädigung'), yes('helper', 'Mithelfender Familienangehöriger'),
    ],
  },
  partialBenefit: {
    code: 'BEA', title: 'Bescheinigung für Teilarbeitslosengeld', to: 'Bundesagentur für Arbeit', period: 'day', label: 'Stand vom', about: 'Auf Verlangen des Mitarbeiters oder der Agentur für Arbeit, wenn er eine zweite versicherungspflichtige Beschäftigung verloren hat und diese hier weitergeht (§§ 162, 312 SGB III)',
    questions: [date('endKnown', 'Ende dieser Beschäftigung', undefined, { hint: 'Nur wenn es schon feststeht, zum Beispiel durch Kündigung oder Befristung', optional: true }), ...placeOfWork, yes('manager', 'Geschäftsführer oder am Unternehmen beteiligt, jetzt oder früher')],
  },
  voluntaryInsurance: {
    code: 'BEA', title: 'Bescheinigung für die freiwillige Arbeitslosenversicherung', to: 'Bundesagentur für Arbeit', period: 'day', label: 'Letzter Tag des Arbeitsverhältnisses', about: 'Auf Verlangen des früheren Mitarbeiters oder der Agentur für Arbeit, nach dem Ende der Beschäftigung, für die Versicherungspflicht auf Antrag (§§ 28a, 312 SGB III)',
    questions: [],
  },
} satisfies Record<string, RequestKind>
