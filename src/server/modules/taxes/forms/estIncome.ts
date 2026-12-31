import { type Around, booksHere, date, type Group, money, number, select, text, toggle, type Topic, type Values } from './types.ts'

const trade = (v: Values) => (v.kind ?? 'trade') === 'trade'
/** Sold at book value there is no gain yet, only a part of the price that comes later. */
export const sold = (v: Values, { from }: Around) => Boolean(v.saleGain) || from.some((x) => x.group === 'laterPrice')
/** Parts of the gain that § 34 Abs. 2 Nr. 1 EStG leaves out. */
export const notReduced = [
  money('gainShares', 'Darin Gewinn aus Anteilen an Kapitalgesellschaften', { hint: 'Der steuerpflichtige Teil (60 %). Dafür gibt es keinen ermäßigten Satz (§ 34 Abs. 2 Nr. 1 EStG)', when: sold }),
  money('gainFunds', 'Darin Gewinn aus Fonds', { hint: 'Der steuerpflichtige Teil nach der Freistellung (§§ 20, 49 InvStG); ab 2027 ohne ermäßigten Satz', when: sold }),
]
const annex = (v: Values) => ({ free: 'S', farm: 'L', rent: 'V', sale: 'SO', service: 'SO' })[String(v.kind)] ?? 'G'

export const business: Topic = {
  id: 'selbstaendig', title: 'Selbständigkeit', text: 'Eigener Betrieb, freier Beruf, Beteiligungen an Gesellschaften. Der Gewinn kommt aus der Buchführung, wenn der Betrieb hier Mandant ist.',
  groups: [
    {
      id: 'business', title: 'Eigener Betrieb', perPerson: true, list: 'Betrieb', name: 'name', form: 'G', formOf: annex,
      fields: [
        text('name', 'Name des Betriebs'), select('kind', 'Art', { trade: 'Gewerbe (Anlage G)', free: 'Freier Beruf (Anlage S)', farm: 'Land- und Forstwirtschaft (Anlage L)' }, { books: true }), booksHere('Dann kommt der Gewinn von dort'), money('profit', 'Gewinn oder Verlust'), toggle('assessed', 'Gewinn ist gesondert festgestellt', { books: true, info: true, hint: 'Wenn für den Betrieb ein anderes Finanzamt zuständig ist; dann gelten eigene Zeilen' }), text('office', 'Finanzamt der Feststellung', { books: true, when: (v) => Boolean(v.assessed) }), text('taxNumber', 'Steuernummer der Feststellung', { books: true, when: (v) => Boolean(v.assessed) }),
        money('base', 'Gewerbesteuer-Messbetrag', { when: trade }), money('paid', 'Tatsächlich zu zahlende Gewerbesteuer', { when: trade }), money('saleGain', 'Gewinn aus Verkauf oder Aufgabe des Betriebs'),
        toggle('saleAllowance', 'Freibetrag nutzen', { hint: 'Einmal im Leben, ab 55 Jahren (§ 16 Abs. 4 EStG)', once: true, when: sold }), select('saleTariff', 'Steuersatz auf den Verkauf', { fifth: 'Fünftelregelung', reduced: 'Ermäßigter Satz (56 %, einmal im Leben)', none: 'Voller Tarif' }, { once: true, when: sold }), ...notReduced,
        money('retained', 'Nicht entnommener Gewinn mit 28,25 %', { hint: 'Früherer Eintrag; jetzt unter „Nicht entnommene Gewinne“', when: (v) => Boolean(v.retained) }), money('released', 'Nachversteuerung früherer Beträge', { hint: 'Früherer Eintrag; jetzt unter „Nicht entnommene Gewinne“', when: (v) => Boolean(v.released) }),
      ],
    },
    {
      id: 'partnership', title: 'Beteiligung an Gesellschaften', perPerson: true, list: 'Beteiligung', name: 'name', form: 'G', formOf: annex,
      fields: [
        text('name', 'Gesellschaft'), text('taxNumber', 'Steuernummer der Gesellschaft'), select('kind', 'Art', { trade: 'Gewerbe', free: 'Freier Beruf', farm: 'Land- und Forstwirtschaft', rent: 'Vermietung', sale: 'Private Verkäufe (§ 23 EStG)', service: 'Sonstige Leistungen (§ 22 Nr. 3 EStG)' }), { id: 'client', label: 'Feststellung hier', type: 'client', info: true, hint: 'Dann kommt der Anteil von dort' }, { id: 'partner', label: 'Beteiligte Person', type: 'text', info: true, when: () => false },
        money('profit', 'Anteil am Ergebnis'), money('base', 'Anteil am Gewerbesteuer-Messbetrag', { when: trade }), money('paid', 'Anteil an der gezahlten Gewerbesteuer', { when: trade }),
      ],
    },
    {
      id: 'shares17', title: 'Verkauf von GmbH-Anteilen', perPerson: true, list: 'Verkauf', name: 'company', form: 'G', hint: 'Bei mindestens 1 % Beteiligung in den letzten fünf Jahren (§ 17 EStG)',
      fields: [text('company', 'Gesellschaft', { once: true }), money('gain', 'Gewinn, voller Betrag', { hint: '60 % sind steuerpflichtig' }), number('share', 'Verkaufter Anteil in %')],
    },
  ],
}

/** § 16 Abs. 2 Satz 4, § 17 Abs. 2 Satz 7 EStG; §§ 14, 18 Abs. 3 EStG refer to § 16. */
export const laterPrice: Group = {
  id: 'laterPrice', title: 'Kaufpreis, der vom späteren Erfolg abhängt', perPerson: true, list: 'Kaufpreisteil mit Bedingung', name: 'what', form: 'G', formOf: (_, { to }) => (to?.group === 'farm' ? 'L' : to?.group === 'business' ? annex(to.values) : 'G'), since: 2027,
  hint: 'Etwa ein Aufschlag, wenn der Gewinn nach dem Verkauf stimmt. Er zählt im Jahr des Verkaufs, sobald die Bedingung eingetreten ist, egal wann das ist und wann gezahlt wird (§ 16 Abs. 2 Satz 4, § 17 Abs. 2 Satz 7 EStG). Nur für Verkäufe ab 2027: Bei Verkäufen bis 2026 zählt der Teil erst in dem Jahr, in dem er gezahlt wird, als nachträglicher Gewinn.',
  fields: [
    text('what', 'Abhängig von', { hint: 'Zum Beispiel: Gewinn 2028', once: true }), { id: 'sale', label: 'Gehört zum Verkauf von', type: 'entry', from: ['business', 'farm', 'shares17'], sole: ({ group, values }) => Boolean(values[group === 'shares17' ? 'gain' : 'saleGain']), once: true }, money('most', 'Vereinbart, höchstens', { hint: 'Zählt noch nicht; zeigt, was offen ist', info: true, when: (v) => !v.met }),
    date('met', 'Bedingung eingetreten am', { once: true }), money('amount', 'Betrag', { hint: 'Voller Betrag, auch bei Anteilen', when: (v) => Boolean(v.met) }),
  ],
}

const payer = {
  shares17: 'Anteile ab 1 %, privat gehalten', capital: 'Andere Aktien, Anteile oder Fonds, privat gehalten', business: 'Betriebsvermögen des Zahlers', property: 'Private Immobilie',
} as const
/** § 22 Nr. 6 EStG */
export const usufruct: Group = {
  id: 'usufruct', title: 'Geld für die Aufgabe eines Nießbrauchs', perPerson: true, list: 'Aufgegebener Nießbrauch', name: 'what', form: 'SO', since: 2027,
  hint: 'Abfindung oder Abstand für einen Nießbrauch oder ein anderes Nutzungsrecht, gezahlt ab 2027. Steuerpflichtig, soweit der Zahler sie später als Anschaffungskosten abziehen kann und sie nicht schon zu einer anderen Einkunftsart gehört (§ 22 Nr. 6 EStG).',
  fields: [
    text('what', 'Woran der Nießbrauch bestand', { once: true }), select('kind', 'Beim Zahler ist das', payer, { once: true }), date('paid', 'Erhalten am', { once: true }), money('amount', 'Erhaltener Betrag'),
    number('percent', 'Steuerpflichtiger Teil in %', { hint: 'So viel, wie der Zahler von den Anschaffungskosten abziehen kann', once: true, when: (v) => v.kind !== 'property' }), money('costs', 'Kosten dazu', { hint: 'Notar, Beratung; in demselben Verhältnis abziehbar', when: (v) => v.kind !== 'property' }),
  ],
}

const buildingMethods = {
  auto: 'Nach Baujahr',
  '2': '2 % (Baujahr 1925 bis 2022)',
  '2.5': '2,5 % (Baujahr vor 1925)',
  '3': '3 % (fertig ab 2023)',
  degressive: '5 % vom Restwert (Baubeginn Oktober 2023 bis September 2029)',
  own: 'Eigener Satz (kürzere Nutzungsdauer mit Gutachten)',
} as const

export const rental: Topic = {
  id: 'vermietung', title: 'Vermietung', text: 'Für jede Wohnung und jedes Haus eine eigene Anlage. Die Abschreibung rechnet das Programm aus den Kaufdaten.',
  groups: [
    {
      id: 'rental', title: 'Objekte', list: 'Objekt', name: 'address', form: 'V',
      fields: [
        text('address', 'Adresse'), select('owner', 'Gehört', { A: 'Erste Person', B: 'Zweite Person', both: 'Beiden je zur Hälfte' }), number('area', 'Wohnfläche in m²'), number('rentedShare', 'Davon vermietet in %', { hint: 'Leer heißt: ganz' }),
        money('rent', 'Miete ohne Nebenkosten'), money('side', 'Nebenkosten der Mieter', { hint: 'Vorauszahlungen und Nachzahlungen, abzüglich Erstattungen' }), money('otherIncome', 'Übrige Einnahmen', { hint: 'Garage, Werbefläche, Zuschüsse' }), money('localRent', 'Ortsübliche Miete im Jahr', { hint: 'Mit Nebenkosten. Nur bei verbilligter Vermietung, etwa an Angehörige', keep: true }),
        date('bought', 'Gekauft am'), date('built', 'Fertiggestellt am'), money('cost', 'Kosten des Gebäudes', { hint: 'Ohne Grund und Boden, mit Anteil der Nebenkosten', keep: true }), money('land', 'Grund und Boden', { hint: 'Wird nicht abgeschrieben', keep: true, info: true }),
        select('method', 'Abschreibung', buildingMethods), number('rate', 'Satz in %', { when: (v) => v.method === 'own' }), money('depreciation', 'Abschreibung im Jahr'),
        money('interest', 'Schuldzinsen'), money('repairs', 'Reparaturen und Instandhaltung'), money('repairsBefore', 'Verteilte Reparaturen aus Vorjahren', { hint: 'Größerer Aufwand lässt sich auf 2 bis 5 Jahre verteilen (§ 82b EStDV)' }), money('propertyTax', 'Grundsteuer, Müll, Wasser, Straßenreinigung'),
        money('insurance', 'Versicherungen'), money('management', 'Hausverwaltung'), money('otherCosts', 'Übrige Ausgaben', { hint: 'Fahrten, Inserate, Steuerberatung, Kontoführung' }),
      ],
    },
  ],
}

export const capital: Topic = {
  id: 'kapital', title: 'Kapital', text: 'Zinsen, Dividenden und Verkäufe laut Steuerbescheinigung der Bank. Das Programm prüft, ob der persönliche Steuersatz günstiger ist.',
  groups: [
    {
      id: 'bank', title: 'Steuerbescheinigungen', perPerson: true, list: 'Bank', name: 'bank', form: 'KAP',
      fields: [
        text('bank', 'Bank oder Depot'), booksHere('Wenn hier auch die Buchführung der Geldanlagen liegt'), money('income', 'Höhe der Kapitalerträge'), money('stocks', 'Davon Gewinne aus Aktien'), money('lossOther', 'Nicht ausgeglichener Verlust ohne Aktien'), money('lossStocks', 'Nicht ausgeglichener Verlust aus Aktien'),
        money('allowance', 'In Anspruch genommener Sparer-Pauschbetrag', { info: true }), money('tax', 'Kapitalertragsteuer'), money('soli', 'Solidaritätszuschlag'), money('church', 'Kirchensteuer'), money('foreign', 'Noch nicht angerechnete ausländische Steuer'),
      ],
    },
    {
      id: 'capital', title: 'Weitere Kapitalerträge', perPerson: true, form: 'KAP',
      fields: [
        money('foreign', 'Erträge ohne deutschen Steuerabzug', { hint: 'Ausländisches Depot, private Darlehen' }), money('refundInterest', 'Erstattungszinsen vom Finanzamt'), money('related', 'Zinsen aus Darlehen an Angehörige oder die eigene GmbH', { hint: 'Werden mit dem persönlichen Steuersatz besteuert (§ 32d Abs. 2 EStG)' }),
        money('forwardOther', 'Verlustvortrag ohne Aktien'), money('forwardStocks', 'Verlustvortrag aus Aktien'),
      ],
    },
  ],
}

export const others: Topic = {
  id: 'sonstiges', title: 'Verkäufe und Sonstiges', text: 'Privatverkäufe innerhalb der Spekulationsfrist, erhaltener Unterhalt und gelegentliche Einnahmen.',
  groups: [
    {
      id: 'sale', title: 'Private Verkäufe', perPerson: true, list: 'Verkauf', name: 'object', form: 'SO', hint: 'Immobilien innerhalb von zehn Jahren, Kryptowerte und andere Dinge innerhalb eines Jahres (§ 23 EStG). Die selbst bewohnte Immobilie gehört nicht hierher. Nach einer Trennung gilt das nur, wenn sie bis dahin selbst bewohnt war und der Verkauf Teil oder Folge der Scheidungsfolgenvereinbarung oder des Verfahrens vor dem Familiengericht ist (§ 23 Abs. 1 Satz 1 Nr. 1 Satz 4 EStG)',
      fields: [text('object', 'Was verkauft wurde', { once: true }), select('kind', 'Art', { property: 'Grundstück oder Wohnung', other: 'Kryptowerte, Gold, Kunst' }, { once: true }), date('bought', 'Gekauft am', { once: true }), date('sold', 'Verkauft am', { once: true }), money('price', 'Verkaufspreis'), money('cost', 'Kaufpreis, abzüglich Abschreibung'), money('expenses', 'Kosten des Verkaufs')],
    },
    {
      id: 'other', title: 'Weitere Einnahmen', perPerson: true, form: 'SO',
      fields: [money('maintenance', 'Erhaltener Unterhalt vom Ex-Partner', { hint: 'Wenn dieser ihn als Sonderausgabe absetzt' }), money('services', 'Gelegentliche Leistungen', { hint: 'Vermittlung, Vermietung beweglicher Sachen; unter 256 € im Jahr steuerfrei' }), money('servicesCosts', 'Kosten dazu'), money('saleForward', 'Verlustvortrag aus privaten Verkäufen')],
    },
  ],
}
