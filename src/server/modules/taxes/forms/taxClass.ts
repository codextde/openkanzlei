import { date, type FormDef, money, number, select, text, toggle } from './types.ts'

const pair = (a: number, b: number): [string, string] => [String(a), String(b)]
export const classPairs = { 'three-five': 'III und V', 'five-three': 'V und III', 'four-four': 'IV und IV', factor: 'IV und IV mit Faktor' } as const
export type ClassPair = keyof typeof classPairs

// Lines: "Antrag auf Steuerklassenwechsel bei Ehegatten/Lebenspartnern", March 2020, read on 2026-12-29.
export const taxClass: FormDef = {
  kind: 'other',
  forms: { main: 'Antrag auf Steuerklassenwechsel', factor: 'Abschnitt C, Faktorverfahren' },
  topics: [
    {
      id: 'person', title: 'Ehepaar', text: 'Beide müssen Arbeitslohn beziehen, unbeschränkt steuerpflichtig sein und nicht dauernd getrennt leben.',
      groups: [
        {
          id: 'person', title: 'Person', perPerson: true, name: 'firstName', form: 'main',
          fields: [text('taxId', 'Identifikationsnummer', { line: pair(5, 11) }), date('birthDate', 'Geburtsdatum', { line: pair(5, 11) }), text('lastName', 'Name', { line: pair(6, 12) }), text('firstName', 'Vorname', { line: pair(7, 13) }), text('street', 'Straße und Hausnummer', { line: pair(8, 14) }), text('zip', 'Postleitzahl', { line: pair(9, 15) }), text('city', 'Wohnort', { line: pair(9, 15) })],
        },
        { id: 'couple', title: 'Familienstand', form: 'main', fields: [date('married', 'Verheiratet oder verpartnert seit', { line: '10' })] },
        {
          id: 'wish', title: 'Steuerklassen', form: 'main',
          fields: [
            select('now', 'Bisher', { 'three-five': classPairs['three-five'], 'five-three': classPairs['five-three'], 'four-four': classPairs['four-four'], factor: classPairs.factor }, { line: '17' }), select('want', 'Künftig', { ...classPairs }, { line: '18', hint: 'Die erste Zahl gilt für die erste Person' }),
            toggle('fromWedding', 'Rückwirkend ab dem Monat der Heirat', { line: '19', hint: 'Nur beim ersten Antrag nach der Heirat' }), toggle('alone', 'Eine Person stellt den Antrag allein', { line: '20', hint: 'Reicht für den Wechsel von III und V nach IV und IV (§ 38b Abs. 3 EStG)' }), toggle('print', 'Ausdruck der neuen Merkmale', { line: '16' }),
          ],
        },
      ],
    },
    {
      id: 'faktor', title: 'Lohn', text: 'Das Finanzamt braucht die Zahlen nur für den Faktor. Hier zeigen sie auch, welche Verbindung im Jahr am wenigsten Lohnsteuer kostet.',
      groups: [{
        id: 'income', title: 'Erwarteter Jahreslohn', perPerson: true, form: 'factor',
        fields: [
          money('gross', 'Bruttoarbeitslohn im Jahr', { line: '32', hint: 'Mit Einmalzahlungen' }), money('pension', 'Darin Versorgungsbezüge', { line: '33' }), number('pensionYear', 'Jahr des Versorgungsbeginns', { line: '35', when: (v) => Boolean(v.pension) }),
          money('pensionMonth', 'Versorgungsbezug im ersten vollen Monat', { line: '36', when: (v) => Boolean(v.pension) }), money('pensionExtra', 'Sonderzahlungen dazu im Jahr', { line: '37', when: (v) => Boolean(v.pension) }),
          toggle('noPensionScheme', 'Keine Beiträge zur Rentenversicherung', { line: '38', hint: 'Zum Beispiel Beamte' }), select('health', 'Krankenversicherung', { statutory: 'Gesetzlich', private: 'Privat' }, { line: '39, 40' }), number('supplement', 'Zusatzbeitrag der Kasse in %', { line: '39', when: (v) => v.health !== 'private' }),
          money('premium', 'Beitrag zur privaten Kranken- und Pflegeversicherung im Monat', { line: '40', when: (v) => v.health === 'private' }), money('subsidy', 'Zuschuss des Arbeitgebers dazu im Monat', { line: '41', when: (v) => v.health === 'private' }), toggle('childless', 'Zuschlag für Kinderlose in der Pflegeversicherung', { line: '42', when: (v) => v.health !== 'private' }),
        ],
      }],
    },
  ],
}
