import { notReduced, sold } from './estIncome.ts'
import { booksHere, type Group, money, number, select, text, toggle, type Values } from './types.ts'

const flat = (v: Values) => (v.method ?? 'flat') === 'flat'
const ends = (v: Values) => v.year !== 'calendar'

export const farm: Group = {
  id: 'farm', title: 'Land- und Forstwirtschaft', perPerson: true, list: 'Land- und Forstbetrieb', name: 'name', form: 'L', hint: 'Das Wirtschaftsjahr wird nach Monaten auf zwei Kalenderjahre verteilt (§ 4a Abs. 2 Nr. 1 EStG)',
  fields: [
    text('name', 'Betrieb'), booksHere('Dann kommen Gewinn, Wirtschaftsjahr und Flächen von dort'), select('method', 'Gewinnermittlung', { flat: 'Durchschnittssätze', cash: 'Einnahmen, Ausgaben', books: 'Buchführung' }, { hint: 'Durchschnittssätze bis 20 Hektar und 50 Vieheinheiten (§ 13a EStG)', books: true }), select('year', 'Wirtschaftsjahr', { july: 'Juli bis Juni', may: 'Mai bis April', september: 'Sept. bis August', october: 'Oktober bis Sept.', calendar: 'Kalenderjahr' }, { hint: 'Mai bei Futterbau, September bei Weinbau, Oktober bei reiner Forstwirtschaft', books: true }),
    money('ending', 'Gewinn des Wirtschaftsjahres, das in diesem Jahr endet', { when: ends }), money('endingShare', 'Davon in diesem Kalenderjahr', { when: ends }), money('beginning', 'Gewinn des Wirtschaftsjahres, das in diesem Jahr beginnt'), money('beginningShare', 'Davon in diesem Kalenderjahr'),
    money('saleGain', 'Gewinn aus Verkauf oder Aufgabe des Betriebs', { hint: 'Zählt ganz im Jahr des Verkaufs (§ 14 EStG)' }), toggle('saleAllowance', 'Freibetrag nutzen', { hint: 'Einmal im Leben, ab 55 Jahren (§ 14, § 16 Abs. 4 EStG)', once: true, when: sold }), select('saleTariff', 'Steuersatz auf den Verkauf', { fifth: 'Fünftelregelung', reduced: 'Ermäßigter Satz (56 %, einmal im Leben)', none: 'Voller Tarif' }, { once: true, when: sold }), ...notReduced,
    number('hectares', 'Landwirtschaftliche Fläche in Hektar', { hint: 'Selbst bewirtschaftet am 15. Mai, ohne Sondernutzungen; 350 € je Hektar', form: '13a', when: flat, books: true }), number('livestock', 'Vieheinheiten', { hint: 'Ab der 26. je 300 €', form: '13a', when: flat, books: true }), number('forest', 'Forstfläche in Hektar', { form: '13a', when: flat, books: true }),
    money('timber', 'Einnahmen aus eingeschlagenem Holz', { hint: '55 % gelten als Kosten (§ 51 EStDV)', form: '13a', when: flat }), money('standing', 'Einnahmen aus Holz auf dem Stamm', { hint: '20 % gelten als Kosten', form: '13a', when: flat }), money('replanting', 'Wiederaufforstung und Minderung des Buchwerts', { form: '13a', when: flat }),
    money('specialGains', 'Sondergewinne', { hint: 'Verkauf von Grund und Gebäuden, von Maschinen und Tieren über 15.000 €, aufgelöste Rücklagen', form: '13a', when: flat }), money('side', 'Einnahmen aus gewerblichen Nebentätigkeiten', { hint: '60 % gelten als Kosten', form: '13a', when: flat }), money('rents', 'Miet- und Pachteinnahmen', { form: '13a', when: flat }), money('interest', 'Kapitalerträge des Betriebs', { form: '13a', when: flat }),
  ],
}

export const farmUse: Group = {
  id: 'farmUse', title: 'Sondernutzungen', perPerson: true, list: 'Sondernutzung', form: '13a', hint: 'Zum ersten Betrieb mit Durchschnittssätzen; über der Freigrenze der Anlage 1a je 1.000 €',
  fields: [
    select('kind', 'Nutzung', {
      wine: 'Weinbau', fruit: 'Obstbau', vegetables: 'Gemüse im Freiland', vegetablesGlass: 'Gemüse unter Glas', flowers: 'Zierpflanzen im Freiland', flowersGlass: 'Zierpflanzen unter Glas', nursery: 'Baumschule', asparagus: 'Spargel', hops: 'Hopfen', fishing: 'Binnenfischerei', ponds: 'Teichwirtschaft', fishFarm: 'Fischzucht', bees: 'Imkerei', sheep: 'Wanderschäferei', christmasTrees: 'Weihnachtsbäume',
    }),
    number('quantity', 'Umfang', { hint: 'Hektar; Fischerei in kg Jahresfang, Imkerei in Völkern, Schäferei in Mutterschafen' }),
  ],
}

export const timber: Group = {
  id: 'timber', title: 'Holz nach Sturm, Schnee oder Käfer', perPerson: true, list: 'Wirtschaftsjahr mit Schadholz', name: 'name', form: '34b', hint: 'Die Einkünfte stehen schon in der Anlage L oder G. Hier geht es nur um den ermäßigten Steuersatz (§ 34b EStG).',
  fields: [
    text('name', 'Betrieb und Wirtschaftsjahr', { once: true }), number('allowedCut', 'Nutzungssatz in Festmetern', { hint: 'Laut Gutachten; darüber gilt ein Viertel des Steuersatzes' }), number('hectares', 'Forstfläche in Hektar', { hint: 'Bis 50 Hektar gelten ohne Gutachten 5 Festmeter je Hektar' }),
    number('forced', 'Auf behördliche Anordnung in Festmetern', { once: true }), number('calamity', 'Schadholz in Festmetern', { hint: 'Dem Finanzamt sofort nach dem Schaden gemeldet', once: true }), number('ordinary', 'Gewöhnlicher Einschlag in Festmetern', { once: true }),
    money('income', 'Einnahmen aus eingeschlagenem Holz'), money('standing', 'Einnahmen aus Holz auf dem Stamm'), toggle('flat', 'Pauschale Ausgaben von 55 % und 20 %', { hint: 'Bis 50 Hektar und ohne Buchführung (§ 51 EStDV)' }), money('costs', 'Ausgaben dazu', { hint: 'Bei Pauschale nur Wiederaufforstung und Buchwert' }), number('share', 'Anteil an diesem Kalenderjahr in %', { hint: 'Leer heißt: ganz. Wirtschaftsjahr Juli bis Juni: 50', once: true }),
    money('half', 'Einkünfte zum halben Steuersatz'), money('quarter', 'Einkünfte zu einem Viertel des Steuersatzes'),
  ],
}
