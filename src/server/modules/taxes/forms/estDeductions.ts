import { livingIn } from '../../../../core/tax/est/states.ts'
import { date, money, number, select, text, toggle, type Topic } from './types.ts'

export const special: Topic = {
  id: 'sonderausgaben', title: 'Sonderausgaben', text: 'Kirchensteuer, Spenden, eigene Ausbildung und Unterhalt an den Ex-Partner.',
  groups: [
    {
      id: 'special', title: 'Zahlungen im Jahr', form: 'SA',
      fields: [
        money('churchPaid', 'Gezahlte Kirchensteuer', { hint: 'Laut Lohnsteuerbescheinigung und Bescheiden, ohne die auf Kapitalerträge' }), money('churchRefund', 'Erstattete Kirchensteuer'), money('party', 'Spenden und Beiträge an Parteien', { hint: 'Die Hälfte wird direkt von der Steuer abgezogen' }),
        money('exSpouse', 'Unterhalt an den Ex-Partner', { hint: 'Mit dessen Zustimmung, höchstens 13.805 €' }), money('exSpouseInsurance', 'Davon Kranken- und Pflegeversicherung', {}), money('other', 'Versorgungsausgleich und andere Zahlungen', {}),
      ],
    },
    { id: 'donation', title: 'Spenden', list: 'Spende', name: 'recipient', form: 'SA', fields: [text('recipient', 'Empfänger'), money('amount', 'Betrag'), date('paid', 'Gezahlt am', { once: true, info: true })] },
    { id: 'education', title: 'Eigene Ausbildung', perPerson: true, form: 'SA', fields: [money('amount', 'Erste Ausbildung oder erstes Studium', { hint: 'Höchstens 6.000 €; eine zweite Ausbildung gehört zu Arbeit' })] },
  ],
}

export const burdens: Topic = {
  id: 'belastungen', title: 'Krankheit, Pflege, Behinderung', text: 'Kosten, die über das Übliche hinausgehen. Krankheitskosten zählen erst über der zumutbaren Belastung.',
  groups: [
    {
      id: 'burden', title: 'Außergewöhnliche Kosten', list: 'Ausgabe', name: 'what', form: 'AgB',
      fields: [text('what', 'Wofür', { once: true }), select('kind', 'Art', { medical: 'Krankheit', care: 'Pflege', funeral: 'Beerdigung', damage: 'Schaden durch Naturereignis', other: 'Anderes' }, { once: true }), money('amount', 'Gezahlt'), money('refunded', 'Erstattet von Kasse, Beihilfe oder Versicherung')],
    },
    {
      id: 'disability', title: 'Behinderung', perPerson: true, form: 'AgB',
      fields: [number('degree', 'Grad der Behinderung'), toggle('helpless', 'Hilflos, blind oder taubblind'), select('travel', 'Fahrtkostenpauschale', { none: 'Keine', '1': '900 € (Grad ab 80, oder 70 mit G)', '2': '4.500 € (Merkzeichen aG, Bl, TBl, H)' }), toggle('survivor', 'Hinterbliebenenrente mit Pauschbetrag')],
    },
    { id: 'careFor', title: 'Pflege von Angehörigen', list: 'Gepflegte Person', name: 'name', form: 'AgB', fields: [text('name', 'Name'), select('level', 'Pflegegrad', { '2': 'Pflegegrad 2 (600 €)', '3': 'Pflegegrad 3 (1.100 €)', '4': 'Pflegegrad 4 (1.800 €)', '5': 'Pflegegrad 5 oder hilflos (1.800 €)' })] },
    {
      id: 'support', title: 'Unterhalt an Angehörige', list: 'Unterstützte Person', name: 'name', form: 'U',
      fields: [text('name', 'Name'), money('paid', 'Gezahlt'), money('insurance', 'Davon Kranken- und Pflegeversicherung'), money('ownIncome', 'Eigene Einkünfte der Person'), money('grants', 'Ausbildungshilfen'), number('months', 'Monate', { once: true }), select('state', 'Lebt in', livingIn, { hint: 'Außerhalb von Deutschland zählt je nach Staat weniger, auch in der EU (§ 33a Abs. 1 Satz 6 EStG)' }), select('country', 'Preise im Wohnstaat', { '4': 'Wie in Deutschland', '3': 'Drei Viertel', '2': 'Die Hälfte', '1': 'Ein Viertel' }, { hint: 'Früherer Eintrag; gilt nicht mehr, sobald der Staat gewählt ist', when: (v) => Boolean(v.country) && !v.state })],
    },
  ],
}

export const home: Topic = {
  id: 'haushalt', title: 'Handwerker und Haushalt', text: 'Ein Teil der Arbeitskosten geht direkt von der Steuer ab. Voraussetzung sind Rechnung und Überweisung.',
  groups: [
    {
      id: 'household', title: 'Rechnungen', list: 'Rechnung', name: 'what', form: 'HA35a',
      fields: [text('what', 'Firma und Leistung', { once: true }), select('kind', 'Art', { craftsmen: 'Handwerker', services: 'Haushaltsnahe Dienstleistung oder Pflege', minijob: 'Haushaltshilfe im Minijob' }), money('labour', 'Arbeits-, Fahrt- und Maschinenkosten mit Umsatzsteuer', { hint: 'Ohne Material' }), money('total', 'Rechnungsbetrag', { info: true })],
    },
    {
      id: 'energy', title: 'Energetische Sanierung', list: 'Maßnahme', name: 'what', form: 'EM', hint: 'Eigenes, mindestens zehn Jahre altes Haus; über drei Jahre verteilt (§ 35c EStG)',
      fields: [text('what', 'Maßnahme'), number('completed', 'Abgeschlossen im Jahr'), money('cost', 'Kosten laut Bescheinigung', { keep: true }), money('consultant', 'Energieberater', { keep: true })],
    },
  ],
}

export const more: Topic = {
  id: 'weiteres', title: 'Ausland, Verluste, Vorauszahlungen', text: 'Was die Berechnung am Ende noch braucht. Verluste und Vorauszahlungen kommen aus dem Steuerkonto.',
  groups: [
    { id: 'foreign', title: 'Ausland', perPerson: true, form: 'AUS', fields: [money('exempt', 'Steuerfreie ausländische Einkünfte', { hint: 'Nach Doppelbesteuerungsabkommen; erhöhen den Steuersatz' }), money('tax', 'Anrechenbare ausländische Steuer')] },
    { id: 'loss', title: 'Verluste', form: 'WA', fields: [money('forward', 'Verlustvortrag aus dem Vorjahr'), money('back', 'Verlustrücktrag aus Folgejahren')] },
    { id: 'prepaid', title: 'Vorauszahlungen', form: 'ESt1A', fields: [money('incomeTax', 'Einkommensteuer'), money('soli', 'Solidaritätszuschlag'), money('church', 'Kirchensteuer')] },
  ],
}
