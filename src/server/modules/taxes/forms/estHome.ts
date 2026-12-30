import { booksHere, type Field, type Group, money, number, select, text, toggle, type Values } from './types.ts'

const holiday = (v: Values) => v.use === 'holiday'

/** Extra lines of a let property; Anlage V-FeWo belongs to the Anlage V of the same flat. */
export const holidayFields: Field[] = [
  select('use', 'Nutzung', { home: 'Dauerhaft vermietet', holiday: 'Ferienwohnung' }, { hint: 'Ferienwohnung: auch jede andere kurzfristige Vermietung' }),
  select('ownUse', 'Eigene Nutzung', { none: 'Ausgeschlossen', reserved: 'An festen Tagen', anytime: 'Jederzeit möglich', unknown: 'Nicht nachweisbar' }, { form: 'V-FeWo', hint: 'Auch unentgeltlich an Freunde und Verwandte', when: holiday }),
  number('daysOwn', 'Tage eigener Nutzung', { form: 'V-FeWo', once: true, when: holiday }), number('daysLet', 'Tage vermietet', { form: 'V-FeWo', once: true, when: holiday }), number('daysEmpty', 'Tage Leerstand', { form: 'V-FeWo', once: true, when: holiday }),
  number('usualDays', 'Ortsübliche Vermietungstage', { hint: 'Statistik der Gemeinde oder des Tourismusverbands', form: 'V-FeWo', when: holiday }), number('averageDays', 'Eigene Vermietungstage im Durchschnitt', { hint: 'Der letzten drei bis fünf Jahre', form: 'V-FeWo', when: holiday }),
  money('letOnly', 'Kosten nur für die Vermietung', { hint: 'Reinigung, Wäsche, Anzeigen, Vermittlung; zählen ganz', when: holiday }), select('forecast', 'Prognose über 30 Jahre', { open: 'Fehlt noch', positive: 'Überschuss', negative: 'Verlust' }, { hint: 'Bei Verlust zählen weder Einnahmen noch Ausgaben', when: holiday }),
]

export const otherRental: Group = {
  id: 'otherRental', title: 'Weitere Vermietung', perPerson: true, list: 'Weitere Vermietung', name: 'name', form: 'V-Sonstige',
  fields: [
    text('name', 'Was vermietet wird'), booksHere('Dann kommen Einnahmen und Ausgaben von dort'), select('kind', 'Art', { sublet: 'Untervermietung', land: 'Grundstück, unbebaut', things: 'Inventar eines Betriebs', rights: 'Rechte und Lizenzen', other: 'Anderes Grundvermögen', fund: 'Geschlossener Fonds' }),
    money('income', 'Einnahmen', { hint: 'Beim Fonds der Anteil laut Feststellung' }), money('costs', 'Ausgaben'), money('result', 'Überschuss oder Verlust'),
  ],
}

export const monument: Group = {
  id: 'monument', title: 'Selbst bewohntes Baudenkmal', list: 'Baumaßnahme', name: 'address', form: 'FW', hint: 'Denkmal oder Haus im Sanierungsgebiet mit Bescheinigung der Behörde; 9 % im Jahr, zehn Jahre lang (§ 10f EStG)',
  fields: [
    text('address', 'Adresse und Maßnahme'), number('completed', 'Abgeschlossen im Jahr'), money('cost', 'Kosten laut Bescheinigung', { keep: true }), money('grants', 'Zuschüsse aus öffentlichen Mitteln', { keep: true }), number('share', 'Eigener Anteil am Haus in %', { hint: 'Leer heißt: ganz' }),
    toggle('old', 'Bauantrag vor 2004', { hint: 'Dann 10 % im Jahr' }), toggle('empty', 'In diesem Jahr nicht selbst bewohnt', { hint: 'Dann gibt es keinen Abzug', once: true }), money('deduction', 'Abzug in diesem Jahr'),
  ],
}
