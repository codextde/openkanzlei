import type { Answers, RequestKind } from './requestKinds.ts'

/** Exception agreement after Art. 16 of the Regulation (EC) 883/2004, for work abroad that is no posting: more than 24 months, a contract abroad, several times in a row. Questions of Anlage 6 (3.1), valid from 2027. */
export const contracts = { '1': 'Unverändert mit dem deutschen Betrieb', '2': 'Mit dem deutschen Betrieb, ergänzt um eine Entsendevereinbarung', '3': 'Ruht, daneben ein Vertrag mit dem Arbeitgeber im Ausland', '4': 'Aktiv, daneben ein Vertrag im Ausland, der das Entgelt zahlt', '5': 'Keiner oder er endet während des Einsatzes' } as const
/** Forms of the employer in the A1 procedure. */
export const legalForms = { '1': 'Personen- oder Kapitalgesellschaft', '2': 'Öffentlicher Arbeitgeber', '3': 'Sonstiges, zum Beispiel Verein' }
const abroadContract = (a: Answers) => a.contract === '3' || a.contract === '4'
const again = (a: Answers) => a.earlier === true
const agent = (a: Answers) => a.agent === true

export const exceptionKind = (countries: Record<string, string>): RequestKind => ({
  code: 'A1', title: 'A1, Ausnahmevereinbarung', to: 'GKV-Spitzenverband, DVKA', period: 'range', label: 'Einsatz im Ausland', about: 'Wenn eine Entsendung nicht reicht, zum Beispiel bei mehr als 24 Monaten (Art. 16 VO (EG) Nr. 883/2004)',
  questions: [
    { key: 'country', label: 'Land', type: 'choice', options: countries }, { key: 'activity', label: 'Tätigkeit im Ausland', hint: 'Tätigkeitsschlüssel, Stellen 1 bis 5', type: 'text' },
    { key: 'place', label: 'Name am Einsatzort', type: 'text' }, { key: 'street', label: 'Straße und Hausnummer', type: 'text', optional: true }, { key: 'zip', label: 'Postleitzahl', type: 'text' }, { key: 'city', label: 'Ort', type: 'text' },
    { key: 'telework', label: 'Telearbeit an der Arbeitszeit in Prozent', type: 'number', optional: true },
    { key: 'homeShare', label: 'Arbeitet daneben in Deutschland als', hint: 'Name am Einsatzort in Deutschland, leer: nur im Ausland', type: 'text', optional: true },
    { key: 'contract', label: 'Arbeitsvertrag', type: 'choice', options: contracts }, { key: 'contractEnd', label: 'Vertrag endet am', type: 'date', when: (a) => a.contract === '5', optional: true },
    { key: 'earlierFrom', label: 'Früherer Einsatz von', type: 'date', when: again }, { key: 'earlierTo', label: 'Früherer Einsatz bis', type: 'date', when: again },
    { key: 'over5', label: 'Warum deutsches Recht auch nach fünf Jahren weiter gelten soll', type: 'text', when: (a) => a.total === true }, { key: 'reason', label: 'Besondere Umstände', type: 'text', optional: true },
    { key: 'agentName', label: 'Bevollmächtigte Stelle', type: 'text', when: agent }, { key: 'agentFile', label: 'Aktenzeichen dort', type: 'text', when: agent, optional: true },
    { key: 'email', label: 'E-Mail für den Schriftwechsel', hint: 'Nur ein Funktionspostfach, keine persönliche Adresse', type: 'text', optional: true },
    { key: 'insuredBefore', label: 'Mindestens zwei Monate davor deutsches Sozialversicherungsrecht', type: 'yes' }, { key: 'duties', label: 'Der deutsche Betrieb erfüllt weiter die Melde- und Beitragspflichten', type: 'yes' },
    { key: 'reports', label: 'Es bestehen weiter Berichtspflichten gegenüber dem deutschen Betrieb', type: 'yes', when: abroadContract }, { key: 'pension', label: 'Der deutsche Betrieb führt die betriebliche Altersversorgung fort', type: 'yes', when: abroadContract }, { key: 'counts', label: 'Die Zeit im Ausland zählt als Beschäftigungszeit', type: 'yes', when: abroadContract },
    { key: 'replaces', label: 'Löst eine zuvor entsandte Person ab', type: 'yes' }, { key: 'earlier', label: 'War vorher schon dort im Einsatz', type: 'yes' }, { key: 'earlierGerman', label: 'Dabei galt deutsches Recht', type: 'yes', when: again }, { key: 'total', label: 'Insgesamt länger als fünf Jahre im selben Staat', type: 'yes' },
    { key: 'legalForm', label: 'Rechtsform', type: 'choice', options: legalForms }, { key: 'group', label: 'Der Betrieb im Ausland gehört zum selben Konzern', type: 'yes' }, { key: 'turnover', label: 'Mindestens 25 % des Umsatzes in Deutschland', type: 'yes' }, { key: 'staff', label: 'Mindestens 25 % der Beschäftigten in Deutschland', type: 'yes' },
    { key: 'consent', label: 'Der Mitarbeiter wünscht das deutsche Recht und hat den Arbeitgeber bevollmächtigt', type: 'yes' }, { key: 'voluntary', label: 'Vorsorglich Rentenversicherungspflicht auf Antrag', type: 'yes' }, { key: 'agent', label: 'Schriftwechsel mit einer bevollmächtigten Stelle', type: 'yes' },
  ],
})
