import { date, type Group, money, number, select, text, toggle, type Values } from './types.ts'

const is = (...kinds: string[]) => (v: Values) => kinds.includes(String(v.kind ?? 'full'))

/** The cases follow the numbers of the notice every provider has to send. */
export const provisionPay: Group = {
  id: 'provisionPay', title: 'Riester und Betriebsrente', perPerson: true, list: 'Leistung', name: 'payer', form: 'R-AV', hint: 'Laut Leistungsmitteilung des Anbieters. Für jede Nummer der Mitteilung ein Eintrag.',
  fields: [
    text('payer', 'Anbieter'),
    select('kind', 'Nummer der Mitteilung', {
      full: 'Nr. 1, ganz steuerpflichtig', fund: 'Nr. 2, Pensionsfonds', small: 'Nr. 3, Kleinbetragsrente', basic: 'Nr. 4, Besteuerungsanteil', life: 'Nr. 5 oder 9a, lebenslang', term: 'Nr. 6 oder 9b, befristet', lump: 'Nr. 7 oder 8, Auszahlung', other: 'Nr. 9c, 9d oder 10',
    }),
    money('amount', 'Betrag im Jahr'), date('start', 'Beginn', { when: is('basic', 'life', 'term') }), date('end', 'Endet spätestens am', { when: is('term') }), money('taxFree', 'Festgeschriebener steuerfreier Teil', { hint: 'Steht im Bescheid des Vorjahres', keep: true, when: is('basic') }),
    number('startYear', 'Jahr des Versorgungsbeginns', { when: is('fund') }), money('base', 'Bemessungsgrundlage des Freibetrags', { keep: true, when: is('fund') }), number('months', 'Monate im Jahr', { once: true, when: is('fund') }),
    money('contributions', 'Eingezahlte Beiträge', { hint: 'Leer lassen, wenn der Anbieter schon den Unterschied mitteilt', when: is('lump') }), toggle('half', 'Nur die Hälfte ist steuerpflichtig', { hint: 'Auszahlung nach dem 60. Geburtstag und zwölf Jahren Laufzeit; bei Verträgen ab 2012 nach dem 62.', once: true, when: is('lump') }),
  ],
}

export const housing: Group = {
  id: 'housing', title: 'Wohnförderkonto', perPerson: true, form: 'R-AV', hint: 'Riester-Geld, das in die eigene Wohnung geflossen ist, wird im Alter versteuert (§ 92a EStG)',
  fields: [
    select('kind', 'Besteuerung', { yearly: 'Jährlich verteilt', release: 'Auf einmal', moved: 'Später ausgezogen' }, { hint: 'Verteilt bis zum 85. Geburtstag; auf einmal sind nur 70 % steuerpflichtig, der Rest bei Auszug in den ersten 20 Jahren' }),
    money('account', 'Stand des Kontos', { hint: 'Am Ende des Jahres, in dem die Auszahlung begann; bei Einmalbesteuerung der Auflösungsbetrag', keep: true }), date('start', 'Beginn der Auszahlungsphase'), date('moved', 'Ausgezogen am', { once: true, when: (v) => v.kind === 'moved' }), money('reduction', 'Verminderungsbetrag dieses Jahres', { when: (v) => (v.kind ?? 'yearly') === 'yearly' }),
  ],
}

const foreign = (...kinds: string[]) => (v: Values) => kinds.includes(String(v.kind ?? 'statutory'))
export const foreignPension: Group = {
  id: 'foreignPension', title: 'Rente aus dem Ausland', perPerson: true, list: 'Ausländische Rente', name: 'payer', form: 'R-AUS',
  fields: [
    text('payer', 'Wer zahlt'), text('country', 'Staat'), select('kind', 'Art', { statutory: 'Staatlich', private: 'Privat, lebenslang', term: 'Privat, befristet', company: 'Betrieb, gefördert', companyOwn: 'Betrieb, versteuert' }, { hint: 'Betriebsrente: aus geförderten oder aus schon versteuerten Beiträgen' }),
    money('amount', 'Rente im Jahr in Euro'), date('start', 'Beginn', { when: foreign('statutory', 'private', 'term', 'companyOwn') }), date('end', 'Endet spätestens am', { when: foreign('term') }), money('taxFree', 'Festgeschriebener steuerfreier Teil', { hint: 'Steht im Bescheid des Vorjahres', keep: true, when: foreign('statutory') }), money('adjusted', 'Davon Erhöhungen seit dem zweiten Jahr', { info: true, when: foreign('statutory') }),
    select('taxed', 'Besteuern darf', { here: 'Deutschland', there: 'Der andere Staat' }, { hint: 'Steht im Doppelbesteuerungsabkommen. Beim anderen Staat erhöht die Rente nur den Steuersatz.' }),
  ],
}
