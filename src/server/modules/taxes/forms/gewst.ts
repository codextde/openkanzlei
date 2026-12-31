import { type FormDef, money, number, text, toggle } from './types.ts'

export const gewstForm: FormDef = {
  kind: 'gewst',
  forms: { GewSt1A: 'Hauptvordruck GewSt 1 A', BEG: 'Anlage BEG (Beteiligungen)', GewSt1D: 'Zerlegungserklärung GewSt 1 D' },
  topics: [
    {
      id: 'gewinn', title: 'Gewinn', text: 'Der steuerliche Gewinn vor Spenden und Verlustabzug. Er kommt aus der Körperschaftsteuer, der Feststellung oder der Gewinnermittlung.',
      groups: [
        { id: 'profit', title: 'Gewinn aus Gewerbebetrieb', form: 'GewSt1A', fields: [money('amount', 'Gewinn oder Verlust', { hint: 'Gewerbesteuer ist schon hinzugerechnet, Spenden sind abgezogen' }), toggle('association', 'Freibetrag von 5.000 € (§ 11 Abs. 1 Satz 3 Nr. 2 GewStG)', { hint: 'Vereine, Stiftungen, Betriebe gewerblicher Art und befreite Körperschaften mit einem steuerpflichtigen Geschäftsbetrieb' })] },
        { id: 'donations', title: 'Spenden', form: 'GewSt1A', fields: [money('amount', 'Spenden im Aufwand'), money('forward', 'Vortrag aus Vorjahren'), money('turnoverAndWages', 'Umsätze, Löhne und Gehälter')] },
      ],
    },
    {
      id: 'hinzurechnungen', title: 'Hinzurechnungen', text: 'Zinsen, Mieten, Leasing und Lizenzen zählen zu einem Viertel, soweit sie zusammen über 200.000 € liegen (§ 8 Nr. 1 GewStG).',
      groups: [
        {
          id: 'financing', title: 'Finanzierungskosten', form: 'GewSt1A',
          fields: [
            money('interest', 'Zinsen und Entgelte für Schulden'), money('annuities', 'Renten und dauernde Lasten'), money('silentPartner', 'Gewinnanteile stiller Gesellschafter'), money('movableRent', 'Miete und Leasing für bewegliche Güter', { hint: 'zählt zu 20 %' }),
            money('movableRentElectric', 'Leasing für Elektrofahrzeuge und Fahrräder', { hint: 'zählt zu 10 %' }), money('immovableRent', 'Miete und Pacht für Grundstücke und Räume', { hint: 'zählt zu 50 %' }), money('licences', 'Lizenzen und Konzessionen', { hint: 'zählt zu 25 %' }),
          ],
        },
        { id: 'additions', title: 'Übrige Hinzurechnungen', form: 'GewSt1A', fields: [money('partnershipLoss', 'Verlustanteile an Personengesellschaften'), money('shareWriteDowns', 'Abschreibungen auf Anteile'), money('foreignTax', 'Abgezogene ausländische Steuern'), money('freeDividends', 'Steuerfreie Dividenden aus Beteiligungen unter 15 %', { form: 'BEG', hint: 'Ohne Gesellschaften in anderen EU-Staaten, an denen eine Kapitalgesellschaft ab 10 % hält (§ 9 Nr. 7 Satz 3 GewStG)' })] },
      ],
    },
    {
      id: 'kuerzungen', title: 'Kürzungen', text: 'Beträge, die den Gewerbeertrag mindern (§ 9 GewStG).',
      groups: [
        {
          id: 'reductions', title: 'Kürzungen', form: 'GewSt1A',
          fields: [money('property', 'Kürzung für betrieblichen Grundbesitz', { hint: 'Seit 2025 die Grundsteuer im Aufwand, davor 1,2 % vom erhöhten Einheitswert' }), money('assessedValue', 'Einheitswert der Grundstücke, nur bis 2024', { keep: true, info: true, hint: 'Vom letzten Einheitswertbescheid; Stand zu Beginn des Jahres' }), number('assessedRate', 'Ansatz des Einheitswerts in %, nur bis 2024', { info: true, hint: 'Leer: 140. In Ostdeutschland je nach Art 100, 250, 400 oder 600 (§ 133 BewG)' }), money('extendedProperty', 'Gewinn aus Verwaltung eigenen Grundbesitzes', { hint: 'Erweiterte Kürzung, nur für reine Grundstücksunternehmen' }), money('partnershipProfit', 'Gewinnanteile an Personengesellschaften'), money('dividends', 'Dividenden im Gewinn aus Beteiligungen ab 15 %', { form: 'BEG' }), money('foreignEstablishment', 'Gewinne ausländischer Betriebsstätten')],
        },
      ],
    },
    {
      id: 'organschaft', title: 'Organschaft', text: 'Eine Tochter mit Gewinnabführungsvertrag gilt als Betriebsstätte der Mutter. Ihr Gewerbeertrag wird für sich ermittelt und bei der Mutter besteuert (§ 2 Abs. 2 Satz 2 GewStG).',
      groups: [
        { id: 'control', title: 'Tochter in einer Organschaft', form: 'GewSt1A', fields: [toggle('controlled', 'Die Mutter zahlt die Gewerbesteuer')] },
        { id: 'member', title: 'Töchter', list: 'Tochtergesellschaft', name: 'name', form: 'GewSt1A', fields: [text('name', 'Name'), money('income', 'Gewerbeertrag')] },
      ],
    },
    {
      id: 'gemeinden', title: 'Gemeinden', text: 'Bei mehreren Betriebsstätten wird der Messbetrag nach den Arbeitslöhnen zerlegt. Azubis und Löhne über 50.000 € je Person zählen nicht.',
      groups: [
        {
          id: 'municipality', title: 'Betriebsstätten', list: 'Gemeinde', name: 'name', form: 'GewSt1D',
          fields: [text('name', 'Gemeinde'), number('multiplier', 'Hebesatz in %'), money('wages', 'Arbeitslöhne in dieser Gemeinde'), toggle('owners', 'Die Unternehmer arbeiten hier', { hint: '25.000 € werden als Lohn angesetzt; nur bei Einzelunternehmen und Personengesellschaften' })],
        },
      ],
    },
    {
      id: 'verluste', title: 'Verluste und Vorauszahlungen', text: 'Verlustvortrag aus der Feststellung des Vorjahres und Vorauszahlungen aus dem Steuerkonto.',
      groups: [{ id: 'loss', title: 'Gewerbeverlust', form: 'GewSt1A', hint: 'Haben die Anteile einer Kapitalgesellschaft den Inhaber gewechselt, gelten die Angaben der Körperschaftsteuer auch hier (§ 10a Satz 10 GewStG).', fields: [money('forward', 'Verlustvortrag aus dem Vorjahr'), number('share', 'Anteil am Gewerbeertrag, den er mindert, in %', { hint: 'Nur nach einem Wechsel der Gesellschafter: der Anteil derer, die den Verlust mitbringen (§ 10a Satz 5 GewStG). Leer sind es 100 %.' }), money('bound', 'Davon fortführungsgebunden', { hint: '§ 10a Satz 11 GewStG, § 8d KStG' })] }, { id: 'prepaid', title: 'Vorauszahlungen', form: 'GewSt1A', fields: [money('tradeTax', 'Gezahlte Gewerbesteuer')] }],
    },
  ],
}
