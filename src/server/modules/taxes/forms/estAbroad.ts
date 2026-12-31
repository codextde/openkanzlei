import { livingIn } from '../../../../core/tax/est/states.ts'
import { date, type Group, money, number, select, text, toggle, type Values } from './types.ts'

const decree = (v: Values) => v.basis === 'decree'
const swiss = (v: Values) => (v.country ?? 'CH') === 'CH'
const francs = (v: Values) => swiss(v) && v.currency === 'CHF'

/** Who is taxed here on what; decides between the main forms ESt 1 A and ESt 1 C. */
export const residence: Group = {
  id: 'residence', title: 'Steuerpflicht', form: 'ESt1A', hint: 'Nur bei Wohnsitz im Ausland oder Umzug über die Grenze',
  fields: [
    select('status', 'Wohnsitz', { part: 'Umzug im Jahr', request: 'Ausland, auf Antrag', limited: 'Ausland, beschränkt' }, { hint: 'Leer heißt: das ganze Jahr in Deutschland. Auf Antrag: wie Inländer besteuert (§ 1 Abs. 3 EStG). Beschränkt: Vordruck ESt 1 C.' }),
    text('country', 'Wohnsitzstaat', { hint: 'Bei einem Antrag zählt der Staat, der unten gewählt ist', when: (v) => v.status === 'limited' || (v.status === 'request' && Boolean(v.country) && !v.state) }), date('from', 'In Deutschland ab', { once: true, when: (v) => v.status === 'part' }), date('until', 'In Deutschland bis', { once: true, when: (v) => v.status === 'part' }),
    money('foreign', 'Einkünfte ohne deutsche Steuer', { hint: 'Aus der Zeit im Ausland oder dem Wohnsitzstaat; sie erhöhen den Steuersatz' }), money('foreignSpouse', 'Dasselbe für den Ehepartner'),
    select('state', 'Wohnsitzstaat', livingIn, { hint: 'Kürzt nach der Ländergruppe des Finanzministeriums den Grundfreibetrag im Vergleich nach § 1 Abs. 3 EStG', when: (v) => v.status === 'request' }), select('quarters', 'Preisniveau im Wohnsitzstaat', { '4': 'Wie Deutschland', '3': 'Drei Viertel', '2': 'Die Hälfte', '1': 'Ein Viertel' }, { hint: 'Früherer Eintrag; gilt nicht mehr, sobald der Staat gewählt ist', when: (v) => v.status === 'request' && Boolean(v.quarters) && !v.state }),
    toggle('eu', 'Staatsangehörigkeit und Familie in EU oder EWR', { hint: 'Dann gilt mit dem Ehepartner der Splittingtarif (§ 1a EStG)', when: (v) => v.status === 'request' }), toggle('certificate', 'Bescheinigung EU/EWR der ausländischen Steuerbehörde liegt vor', { once: true, when: (v) => v.status === 'request' }),
    toggle('euNational', 'Staatsangehörig und wohnhaft in EU oder EWR', { hint: 'Dann gibt es für Auftritte, Sport und Aufsichtsrat die Veranlagung auf Antrag (§ 50 Abs. 2 Satz 2 Nr. 5 EStG)', when: (v) => v.status === 'limited' }),
    number('wageMonths', 'Monate mit Arbeitslohn', { hint: 'Die Pauschbeträge gelten anteilig', once: true, when: (v) => v.status === 'limited' }),
  ],
}

export const abroad: Group = {
  id: 'abroad', title: 'Arbeit im Ausland', perPerson: true, list: 'Auslandstätigkeit', name: 'employer', form: 'N-AUS', hint: 'Je Staat ein Eintrag. Der Lohn wird nach Arbeitstagen aufgeteilt; mehrere Staaten beim selben Arbeitgeber teilen sich den Lohn des ersten Eintrags.',
  fields: [
    text('state', 'Staat'), select('basis', 'Steuerfrei nach', { treaty: 'Abkommen (DBA)', decree: 'Erlass (ATE)', organisation: 'Übereinkommen' }, { hint: 'Doppelbesteuerungsabkommen, Auslandstätigkeitserlass oder Übereinkommen einer internationalen Organisation' }), text('employer', 'Arbeitgeber'), date('from', 'Tätigkeit vom', { once: true }), date('to', 'Bis', { once: true }),
    money('gross', 'Lohn laut Bescheinigung', { hint: 'Nr. 3, wie unter Lohnsteuerbescheinigung eingetragen' }), money('untaxed', 'Weiterer Lohn ohne deutschen Steuerabzug', { hint: 'Etwa vom ausländischen Arbeitgeber' }), money('certified', 'Lohn, den der Arbeitgeber schon steuerfrei gelassen hat', { hint: 'Nr. 16' }),
    money('domestic', 'Davon nur für Arbeit in Deutschland'), money('direct', 'Davon nur für Arbeit in diesem Staat', { hint: 'Auslandszulage, Zuschlag, Projektbonus' }), number('days', 'Arbeitstage im Jahr insgesamt', { hint: 'Tatsächlich gearbeitet, ohne Urlaub, Krankheit und Wochenenden', once: true }), number('daysAbroad', 'Davon in diesem Staat', { once: true }), money('exempt', 'Steuerfreier Lohn aus diesem Staat'),
    money('extraordinary', 'Steuerfreie Abfindung oder Lohn für mehrere Jahre', { hint: 'Nicht in den Beträgen oben; zählt zu einem Fünftel für den Steuersatz' }), money('costs', 'Ausgaben nur für diese Tätigkeit', { hint: 'Nicht unter „Weitere Ausgaben für den Beruf“' }), money('shared', 'Ausgaben, die beide Tätigkeiten betreffen', { hint: 'Stehen schon unter „Weitere Ausgaben für den Beruf“; der steuerfreie Anteil wird dort abgezogen' }),
    toggle('reserve', 'Das Übereinkommen behält den höheren Steuersatz vor', { hint: 'Ohne diesen Vorbehalt bleibt der Lohn ganz außer Ansatz (§ 32b Abs. 1 Nr. 4 EStG)', when: (v) => v.basis === 'organisation' }), number('foreignRate', 'Steuersatz im Ausland in %', { hint: 'Der Erlass verlangt mindestens 10 %', when: decree }), toggle('proof', 'Nachweis der Besteuerung im Ausland liegt vor', { hint: 'Steuerbescheid und Zahlungsbeleg (§ 50d Abs. 8 EStG)', once: true, when: (v) => (v.basis ?? 'treaty') === 'treaty' }),
  ],
}

export const border: Group = {
  id: 'border', title: 'Grenzgänger', perPerson: true, list: 'Arbeitgeber jenseits der Grenze', name: 'employer', form: 'N-Gre', hint: 'Wohnung in Deutschland, Arbeit in der Schweiz, in Österreich oder in Frankreich',
  fields: [
    text('employer', 'Arbeitgeber'), select('country', 'Staat', { CH: 'Schweiz', AT: 'Österreich', FR: 'Frankreich' }), select('currency', 'Beträge in', { EUR: 'Euro', CHF: 'Franken' }, { when: swiss }), number('rate', 'Kurs: 100 Franken in Euro', { hint: 'Jahresdurchschnitt der Finanzverwaltung', once: true, when: francs }),
    money('gross', 'Bruttolohn laut Lohnausweis', { hint: 'Zeile 8 des Schweizer Lohnausweises' }), money('taxFree', 'Davon steuerfrei', { hint: 'Kinderzulage, Krankentaggeld, Zuschläge für Nacht und Sonntag' }), money('additions', 'Steuerpflichtig, aber nicht im Bruttolohn', { hint: 'Überobligatorium, Krankentaggeld- und Unfallversicherung des Arbeitgebers, Privatnutzung des Autos' }), money('taxable', 'Steuerpflichtiger Lohn in Euro'), money('extraordinary', 'Darin Abfindung oder Lohn für mehrere Jahre'),
    money('withheld', 'Einbehaltene Schweizer Steuer', { hint: 'Zählt bis 4,5 % des Bruttolohns wie Lohnsteuer', when: swiss }),
    money('pensionOwn', 'Altersvorsorge, eigener Anteil', { hint: 'In der Schweiz AHV, IV und Obligatorium der Pensionskasse' }), money('pensionEmployer', 'Altersvorsorge, Anteil Arbeitgeber'), money('otherInsurance', 'Arbeitslosen-, Unfall- und Taggeldversicherung, eigener Anteil'),
    number('workDays', 'Arbeitstage im Jahr', { once: true }), number('awayDays', 'Tage ohne Rückkehr nach Hause', { hint: 'In Österreich und Frankreich: Arbeitstage außerhalb der Grenzzone', once: true }),
  ],
}

export const mobility: Group = {
  id: 'mobility', title: 'Mobilitätsprämie', perPerson: true, form: 'MP', hint: '14 % der Pauschale ab dem 21. Kilometer, soweit das Einkommen unter dem Grundfreibetrag liegt (§§ 101 bis 109 EStG)',
  fields: [toggle('claimed', 'Prämie beantragen', { hint: 'Die Fahrten zur Arbeit stehen unter „Weg zur Arbeit“' }), number('days', 'Fahrten zum eigenen Betrieb, Tage', { once: true }), number('km', 'Einfache Entfernung zum Betrieb in km')],
}

export const foreignIncome: Group = {
  id: 'foreignIncome', title: 'Im Ausland versteuerte Einkünfte', perPerson: true, list: 'Staat', name: 'state', form: 'AUS', hint: 'Die Einkünfte stehen schon in der passenden Anlage, etwa Vermietung oder Betrieb. Hier zählen sie nur für die Anrechnung.',
  fields: [
    text('state', 'Staat'), text('source', 'Art der Einkünfte'), money('income', 'Einkünfte nach deutschem Recht'), money('tax', 'Gezahlte Steuer, umgerechnet in Euro', { hint: 'Ohne Ermäßigungsanspruch im Ausland; keine Steuer auf Kapitalerträge' }),
    select('treat', 'Steuer', { credit: 'Anrechnen', deduct: 'Abziehen' }, { hint: 'Auf die deutsche Steuer anrechnen oder von den Einkünften abziehen; der Abzug lohnt sich meist nur bei Verlusten (§ 34c Abs. 2 EStG)' }),
  ],
}
