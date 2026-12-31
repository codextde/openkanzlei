import { isThirdState, livingIn } from '../../../../core/tax/est/states.ts'
import { date, money, number, select, text, toggle, type Topic } from './types.ts'

export const family: Topic = {
  id: 'familie', title: 'Familie', text: 'Wer Sie sind, wie Sie veranlagt werden und welche Kinder zu Ihnen gehören.',
  groups: [
    {
      id: 'person', title: 'Person', perPerson: true, name: 'firstName', form: 'ESt1A',
      fields: [
        text('firstName', 'Vorname'), text('lastName', 'Nachname'), date('birthDate', 'Geburtsdatum'), text('taxId', 'Identifikationsnummer'), text('occupation', 'Ausgeübter Beruf'),
        select('religion', 'Kirchensteuer', { none: 'Keine', ev: 'Evangelisch', rk: 'Römisch-katholisch' }),
      ],
    },
    {
      id: 'couple', title: 'Veranlagung', form: 'ESt1A',
      fields: [
        select('assessment', 'Veranlagung', { joint: 'Zusammen', single: 'Einzeln' }, { hint: 'Der Vergleich steht unter Optimierung' }), toggle('spouseAbroad', 'Ehepartner nicht unbeschränkt steuerpflichtig', { hint: 'Etwa mit Wohnung im Ausland. Freibeträge für gemeinsame Kinder und die Ausgaben zählen dann ganz bei der ersten Person (§ 32 Abs. 6 Satz 3 Nr. 1 EStG)', when: (v) => v.assessment === 'single' }), date('married', 'Verheiratet seit'),
        toggle('widow', 'Ehepartner im Vorjahr verstorben', { hint: 'Dann gilt für ein Jahr noch der Splittingtarif', once: true }), toggle('capped', 'Kappung der Kirchensteuer beantragt', { hint: 'Wo sie nicht von selbst gewährt wird, etwa in Baden-Württemberg' }),
      ],
    },
    {
      id: 'child', title: 'Kinder', list: 'Kind', name: 'firstName', form: 'Kind',
      fields: [
        text('firstName', 'Vorname'), date('birthDate', 'Geburtsdatum'), text('taxId', 'Identifikationsnummer'), select('state', 'Lebt in', livingIn, { hint: 'Nur, wenn das Kind in Deutschland keine Wohnung mehr hat. Außerhalb von EU und EWR ist der Freibetrag je nach Staat kleiner (§ 32 Abs. 6 Satz 4 EStG)' }),
        number('monthsThere', 'Monate dort', { hint: 'Nur bei Umzug im Jahr; leer heißt: alle. Das Kind bleibt ein Eintrag', once: true, when: (v) => Boolean(v.state) && v.state !== 'DE' }),
        money('familyBenefit', 'Familienleistung von dort im Jahr', { hint: 'Für beide Eltern zusammen, auch Kindergeld nach einem Abkommen. Für die Schweiz leer lassen: Dann zählt das deutsche Kindergeld', when: (v) => isThirdState(String(v.state ?? '')) }), number('months', 'Monate mit Kindergeld oder Freibetrag', { hint: 'Leer heißt: das ganze Jahr', once: true }),
        select('share', 'Freibetrag', { full: 'Ganz', half: 'Zur Hälfte (anderer Elternteil außerhalb)' }), money('childcare', 'Kinderbetreuung', { hint: 'Kita, Hort, Tagesmutter, ohne Essen; nur mit Rechnung und Überweisung' }), money('schoolFees', 'Schulgeld'),
        number('training', 'Monate auswärts in Ausbildung', { hint: 'Volljährig und nicht mehr zu Hause', once: true }), number('alone', 'Monate allein mit dem Kind', { hint: 'Entlastungsbetrag für Alleinerziehende', once: true }), number('degree', 'Grad der Behinderung'), toggle('helpless', 'Hilflos oder blind (Merkzeichen H, Bl)'),
      ],
    },
  ],
}

export const work: Topic = {
  id: 'arbeit', title: 'Arbeit', text: 'Gehalt laut Lohnsteuerbescheinigung und Ausgaben für den Beruf. Die Nummern sind die der Bescheinigung.',
  groups: [
    {
      id: 'job', title: 'Lohnsteuerbescheinigung', perPerson: true, list: 'Arbeitgeber', name: 'employer', form: 'N',
      fields: [
        text('employer', 'Arbeitgeber'), money('gross', 'Bruttoarbeitslohn', { hint: 'Nr. 3' }), money('wageTax', 'Lohnsteuer', { hint: 'Nr. 4' }), money('soli', 'Solidaritätszuschlag', { hint: 'Nr. 5' }), money('church', 'Kirchensteuer', { hint: 'Nr. 6 und 7' }),
        money('extraordinary', 'Abfindung und Lohn für mehrere Jahre', { hint: 'Nr. 10 und 19, nicht zusätzlich unter Nr. 3' }), money('benefits', 'Kurzarbeitergeld, Zuschuss zum Mutterschaftsgeld', { hint: 'Nr. 15' }), money('travelFree', 'Steuerfreier oder pauschal versteuerter Fahrtkostenzuschuss', { hint: 'Nr. 17 und 18' }),
        money('pensionEmployer', 'Rentenversicherung, Anteil Arbeitgeber', { hint: 'Nr. 22', form: 'VOR' }), money('pensionOwn', 'Rentenversicherung, eigener Anteil', { hint: 'Nr. 23', form: 'VOR' }), money('health', 'Krankenversicherung, eigener Beitrag', { hint: 'Nr. 25', form: 'VOR' }),
        money('care', 'Pflegeversicherung', { hint: 'Nr. 26', form: 'VOR' }), money('unemployment', 'Arbeitslosenversicherung', { hint: 'Nr. 27', form: 'VOR' }),
      ],
    },
    {
      id: 'commute', title: 'Weg zur Arbeit', perPerson: true, list: 'Arbeitsstätte', name: 'place', form: 'N',
      fields: [text('place', 'Arbeitsstätte'), number('days', 'Tage im Jahr', { once: true }), number('km', 'Einfache Entfernung in km'), toggle('car', 'Mit eigenem oder überlassenem Auto', { hint: 'Sonst höchstens 4.500 € im Jahr' }), money('tickets', 'Fahrkarten, wenn sie teurer waren')],
    },
    {
      id: 'costs', title: 'Weitere Ausgaben für den Beruf', perPerson: true, form: 'N',
      fields: [
        number('homeOffice', 'Tage im Homeoffice', { hint: '6 € je Tag, höchstens 210 Tage', once: true }), money('room', 'Arbeitszimmer', { hint: 'Nur wenn es der Mittelpunkt der Arbeit ist; dann keine Tagespauschale' }), money('tools', 'Arbeitsmittel', { hint: 'Computer, Fachbücher, Berufskleidung' }),
        money('training', 'Fortbildung'), money('travel', 'Dienstreisen, Übernachtung, Verpflegung'), money('household', 'Doppelte Haushaltsführung', { form: 'N-DHF' }), money('union', 'Beiträge zu Berufsverbänden und Gewerkschaft', { hint: 'Seit 2026 zusätzlich zum Pauschbetrag' }),
        money('other', 'Übriges', { hint: 'Kontoführung 16 €, Telefon, Bewerbungen, Umzug, Unfall auf dem Arbeitsweg' }), money('refunded', 'Davon vom Arbeitgeber steuerfrei ersetzt'),
      ],
    },
    {
      id: 'civil', title: 'Pension', perPerson: true, list: 'Versorgungsbezug', name: 'payer', form: 'N', hint: 'Beamtenpensionen und Werkspensionen mit Lohnsteuerbescheinigung',
      fields: [text('payer', 'Zahlstelle'), money('amount', 'Versorgungsbezüge', { hint: 'Nr. 8' }), number('startYear', 'Jahr des Beginns', { hint: 'Nr. 30' }), money('base', 'Bemessungsgrundlage des Freibetrags', { hint: 'Nr. 29', keep: true }), number('months', 'Monate im Jahr', { once: true }), money('wageTax', 'Lohnsteuer'), money('soli', 'Solidaritätszuschlag'), money('church', 'Kirchensteuer')],
    },
    {
      id: 'replacement', title: 'Lohnersatz', perPerson: true, form: 'ESt1A', hint: 'Steuerfrei, erhöht aber den Steuersatz auf das übrige Einkommen',
      fields: [money('parental', 'Elterngeld'), money('unemployment', 'Arbeitslosengeld'), money('sick', 'Krankengeld und Mutterschaftsgeld'), money('other', 'Andere Leistungen')],
    },
  ],
}

export const pensions: Topic = {
  id: 'rente', title: 'Rente', text: 'Renten aus der gesetzlichen Versicherung, aus Versorgungswerken und aus privaten Verträgen.',
  groups: [
    {
      id: 'pension', title: 'Renten', perPerson: true, list: 'Rente', name: 'payer', form: 'R',
      fields: [
        text('payer', 'Wer zahlt'), select('kind', 'Art', { statutory: 'Gesetzlich, Versorgungswerk, Basisrente', private: 'Private Rentenversicherung', full: 'Riester, Betriebsrente (voll steuerpflichtig)' }), money('amount', 'Rente im Jahr, brutto'), date('start', 'Beginn der Rente'),
        money('taxFree', 'Festgeschriebener steuerfreier Teil', { hint: 'Steht im Bescheid des Vorjahres', keep: true, when: (v) => (v.kind ?? 'statutory') === 'statutory' }), money('adjusted', 'Davon Erhöhungen seit dem zweiten Jahr', { hint: 'Voll steuerpflichtig, zur Angabe im Formular', info: true, when: (v) => (v.kind ?? 'statutory') === 'statutory' }),
      ],
    },
    { id: 'pensionCosts', title: 'Ausgaben zur Rente', perPerson: true, form: 'R', fields: [money('costs', 'Rentenberatung, Rechtsstreit', { hint: 'Sonst gilt der Pauschbetrag von 102 €' })] },
  ],
}

export const provision: Topic = {
  id: 'vorsorge', title: 'Vorsorge', text: 'Versicherungen und Altersvorsorge. Beiträge aus der Lohnsteuerbescheinigung stehen schon unter Arbeit.',
  groups: [
    {
      id: 'insurance', title: 'Versicherungen', perPerson: true, form: 'VOR',
      fields: [
        money('fund', 'Versorgungswerk oder freiwillige Rentenversicherung'), money('basic', 'Basisrente (Rürup)'), money('health', 'Selbst gezahlte Krankenversicherung, Basisschutz', { hint: 'Laut Bescheinigung der Kasse, abzüglich Erstattungen' }), toggle('sickPay', 'Mit Anspruch auf Krankengeld', { hint: 'Dann zählen 4 % weniger' }),
        money('care', 'Selbst gezahlte Pflegeversicherung'), money('extra', 'Zusatzversicherungen und Wahlleistungen', { hint: 'Zahnzusatz, Krankenhaustagegeld' }), money('liability', 'Haftpflicht, Unfall, Berufsunfähigkeit, Risikoleben'), toggle('selfPaid', 'Zahlt die Krankenversicherung ganz allein', { hint: 'Höchstbetrag 2.800 € statt 1.900 €' }),
      ],
    },
    {
      id: 'riester', title: 'Riester-Vertrag', perPerson: true, form: 'AV',
      fields: [money('contribution', 'Eigene Beiträge'), money('allowance', 'Anspruch auf Zulage', { hint: '175 € und 300 € je Kind (185 € bei Geburt vor 2008)' })],
    },
  ],
}
