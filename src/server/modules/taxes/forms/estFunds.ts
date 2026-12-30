import { date, type Group, money, select, text, type Values } from './types.ts'

const kinds = { equity: 'Aktienfonds', mixed: 'Mischfonds', property: 'Immobilienfonds', foreignProperty: 'Immobilien Ausland', other: 'Anderer Fonds' }
const exempt = 'Steuerfrei sind 30 % bei Aktienfonds, 15 % bei Mischfonds, 60 % und 80 % bei Immobilienfonds im In- und Ausland'
/** Bought before 2018: taxed in two parts. Before 2009: protected. */
const old = (v: Values) => String(v.bought ?? '9') < '2018-01-01' && String(v.bought) >= '2009-01-01'

export const fund: Group = {
  id: 'fund', title: 'Fonds im ausländischen Depot', perPerson: true, list: 'Fonds', name: 'name', form: 'KAP-INV', hint: 'Nur Fonds ohne deutschen Steuerabzug. Beträge vor der Teilfreistellung.',
  fields: [
    text('name', 'Fonds'), text('isin', 'ISIN'), select('kind', 'Art', kinds, { hint: exempt }), money('distributions', 'Ausschüttungen im Jahr'),
    money('first', 'Wert der Anteile am Anfang des Vorjahres', { hint: 'Für die Vorabpauschale: alle Anteile, die am Ende des Vorjahres noch da waren' }), money('last', 'Wert am Ende des Vorjahres'), money('paidBefore', 'Ausschüttungen im Vorjahr'), date('bought', 'Gekauft am', { hint: 'Nur bei Kauf im Vorjahr: für volle Monate davor entfällt je ein Zwölftel' }),
    money('advance', 'Vorabpauschale', { hint: 'Für das Vorjahr, zugeflossen am ersten Werktag dieses Jahres (§ 18 InvStG)' }),
  ],
}

export const fundSale: Group = {
  id: 'fundSale', title: 'Verkauf von Fondsanteilen', perPerson: true, list: 'Verkauf', name: 'name', form: 'KAP-INV', hint: 'Nur aus Depots ohne deutschen Steuerabzug',
  fields: [
    text('name', 'Fonds', { once: true }), select('kind', 'Art', kinds, { hint: exempt, once: true }), date('bought', 'Gekauft am', { once: true }), date('sold', 'Verkauft am', { once: true }), money('price', 'Verkaufspreis'), money('cost', 'Kaufpreis', { hint: 'Bei Kauf vor 2018 der Wert am 31.12.2017' }), money('costs', 'Kosten des Verkaufs'),
    money('advances', 'Vorabpauschalen der ganzen Besitzzeit', { hint: 'In voller Höhe, vor Teilfreistellung' }), money('oldCost', 'Tatsächlicher Kaufpreis vor 2018', { when: old }), money('oldGain', 'Gewinn bis Ende 2017', { hint: 'Leer heißt: Wert am 31.12.2017 abzüglich Kaufpreis', when: old }), money('gain', 'Gewinn oder Verlust, ab 2018'),
  ],
}

export const fundAllowance: Group = {
  id: 'fundAllowance', title: 'Vor 2009 gekaufte Fondsanteile', perPerson: true, form: 'KAP', hint: 'Wertzuwachs ab 2018 bleibt bis 100.000 € je Person steuerfrei, einmal im Leben (§ 56 Abs. 6 InvStG)',
  fields: [money('certified', 'Gewinne laut Steuerbescheinigung', { hint: 'Nach Teilfreistellung; in den Kapitalerträgen der Bank schon enthalten' }), money('used', 'Freibetrag, in früheren Jahren verbraucht', { hint: 'Steht im Feststellungsbescheid', form: 'KAP-INV' })],
}

export const sharedCapital: Group = {
  id: 'sharedCapital', title: 'Kapitalerträge aus Beteiligungen', perPerson: true, list: 'Gemeinschaft', name: 'name', form: 'KAP-BET', hint: 'Anteile laut Feststellungsbescheid, etwa Erbengemeinschaft oder vermögensverwaltende Gesellschaft',
  fields: [
    text('name', 'Gemeinschaft oder Gesellschaft'), text('taxNumber', 'Steuernummer'), money('income', 'Erträge mit deutschem Steuerabzug'), money('stocks', 'Darin Gewinne aus Aktien'), money('lossOther', 'Nicht ausgeglichener Verlust ohne Aktien'), money('lossStocks', 'Nicht ausgeglichener Verlust aus Aktien'),
    money('untaxed', 'Erträge ohne deutschen Steuerabzug', { hint: 'Verlust mit Minus' }), money('untaxedStocks', 'Darin Gewinne aus Aktien', { hint: 'Verlust mit Minus' }), money('tariff', 'Erträge zum persönlichen Steuersatz', { hint: 'Darlehen an Nahestehende oder die eigene Gesellschaft (§ 32d Abs. 2 EStG)' }),
    money('tax', 'Kapitalertragsteuer'), money('soli', 'Solidaritätszuschlag'), money('church', 'Kirchensteuer'), money('foreign', 'Noch nicht angerechnete ausländische Steuer'),
    { id: 'client', label: 'Feststellung hier', type: 'client', info: true, hint: 'Dann kommt der Anteil von dort' }, { id: 'partner', label: 'Beteiligte Person', type: 'text', info: true, when: () => false },
  ],
}
