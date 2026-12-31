import { date, type Field, type FormDef, money, number, select, text, toggle, type Values } from './types.ts'

const controlled = (v: Values) => v.controlled === true
const acquired = (v: Values) => v.acquired === true
const by = (...ways: string[]) => (v: Values) => acquired(v) && ways.includes(String(v.rescue ?? 'none'))
/** From the change of the owners to the loss that is gone, §§ 8c, 8d KStG. */
const shareChange: Field[] = [
  date('changedOn', 'Tag des Erwerbs', { form: 'WA', once: true, when: acquired, hint: 'Bei mehreren der Tag, an dem 50 % überschritten sind. Er teilt das Ergebnis des Jahres nach Tagen' }),
  number('percent', 'Übertragener Anteil in %', { form: 'WA', once: true, when: acquired, hint: 'In fünf Jahren an eine Person, ihr Nahestehende oder eine Gruppe mit gleichen Interessen, Kapitalerhöhungen eingerechnet' }),
  money('untilChange', 'Ergebnis bis zu diesem Tag', { once: true, when: acquired, hint: 'Nur mit einer eigenen Zwischenrechnung, Verlust mit Minus' }),
  select('rescue', 'Ausnahme', { none: 'Keine', group: 'Konzernklausel (Abs. 1 Satz 4)', reserves: 'Stille Reserven (Abs. 1 Satz 5)', restructuring: 'Sanierung (Abs. 1a)', continued: 'Fortführungsgebundener Verlustvortrag (§ 8d)' }, { form: 'WA', once: true, when: acquired }),
  select('chain', 'Zu 100 % beteiligt ist', { buyer: 'Der Erwerber am Verkäufer', seller: 'Der Verkäufer am Erwerber', same: 'Dieselbe Person an beiden' }, { once: true, when: by('group'), hint: 'Mittelbar genügt' }),
  money('equity', 'Eigenkapital laut Steuerbilanz', { once: true, when: by('reserves'), hint: 'Am Tag des Erwerbs, negatives mit Minus' }),
  money('shareValue', 'Gemeiner Wert aller Anteile', { once: true, when: (v) => by('reserves')(v) && Number(v.equity ?? 0) >= 0, hint: 'Meist der Kaufpreis, auf 100 % hochgerechnet' }),
  money('assetValue', 'Gemeiner Wert des Betriebsvermögens', { once: true, when: (v) => by('reserves')(v) && Number(v.equity ?? 0) < 0, hint: 'Bei negativem Eigenkapital zählt er statt der Anteile (Satz 7)' }),
  money('untaxed', 'Darin im Inland nicht steuerpflichtig', { once: true, when: by('reserves'), hint: 'Zum Beispiel Beteiligungen an anderen GmbHs (§ 8b KStG)' }),
  select('keep', 'Der Betrieb bleibt erhalten durch', { agreement: 'Betriebsvereinbarung mit Regelung der Arbeitsplätze', wages: 'Lohnsumme von 400 % in fünf Jahren', assets: 'Einlagen von 25 % des Aktivvermögens in zwölf Monaten' }, { once: true, when: by('restructuring') }),
  toggle('stopped', 'Betrieb war eingestellt oder wechselt in fünf Jahren die Branche', { once: true, when: by('restructuring') }),
  toggle('sameBusiness', 'Derselbe Betrieb seit Gründung oder seit drei Jahren', { once: true, when: by('continued'), hint: 'Ab Beginn des dritten Jahres vor diesem' }),
  toggle('noEvent', 'In dieser Zeit kein Ereignis nach § 8d Abs. 2', { once: true, when: by('continued'), hint: 'Einstellung, Ruhen, anderer Zweck, weiterer Betrieb, Wirtschaftsgüter unter dem gemeinen Wert' }),
  toggle('independent', 'Damals weder Organträger noch an einer Personengesellschaft beteiligt', { once: true, when: by('continued') }),
]
const bound = (v: Values) => Number(v.bound ?? 0) > 0 || v.boundEnded === true
const continuedLoss: Field[] = [
  money('bound', 'Davon fortführungsgebunden', { hint: 'Nach einem Antrag in einem früheren Jahr (§ 8d KStG); er wird zuerst abgezogen' }),
  toggle('boundEnded', 'Der Betrieb hat sich in diesem Jahr geändert', { form: 'WA', once: true, hint: 'Nur für den fortführungsgebundenen Verlust: Einstellung, Ruhen, anderer Zweck, weiterer Betrieb, Personengesellschaft, Organträger, Übernahme unter dem gemeinen Wert' }),
  money('boundReserves', 'Stille Reserven am Ende des Vorjahrs', { once: true, when: bound }),
]

const exempt = (v: Values) => v.status === 'charity' || v.status === 'other'
const charity = (v: Values) => v.status === 'charity'
const coop = (v: Values) => v.body === 'coop'
const club = (v: Values) => v.body === 'association' || v.body === 'foundation'
/** What the body is, whether it is exempt, and the allowances that follow. */
const legal: Field[] = [
  select('body', 'Art der Körperschaft', { company: 'Kapitalgesellschaft', coop: 'Genossenschaft', association: 'Verein', foundation: 'Stiftung', public: 'Betrieb gewerblicher Art' }, { info: true, once: true }),
  select('status', 'Steuerpflicht', { taxable: 'Voll steuerpflichtig', charity: 'Gemeinnützig', other: 'Anders befreit' }, { once: true, hint: 'Befreit sind gemeinnützige, mildtätige und kirchliche Körperschaften (§ 5 Abs. 1 Nr. 9 KStG), anders zum Beispiel Berufsverbände und Vermietungsgenossenschaften (Nr. 5, 10, 14)' }),
  select('notice', 'Nachweis', { freistellung: 'Freistellungsbescheid', anlage: 'Anlage zum Körperschaftsteuerbescheid', satzung: 'Feststellung der Satzung nach § 60a AO' }, { once: true, when: charity }),
  date('noticeDate', 'Bescheid vom', { once: true, when: charity, hint: 'Er zählt fünf Jahre lang, die Feststellung nach § 60a AO drei Jahre (§ 63 Abs. 5 AO)' }),
  text('noticePeriod', 'Für die Jahre', { once: true, when: charity, hint: 'Zum Beispiel 2022 bis 2024' }),
  money('businessIncome', 'Einnahmen der steuerpflichtigen Geschäftsbetriebe, mit Umsatzsteuer', { when: exempt, hint: 'Gemeinnützige: bis 45.000 €, ab 2026 bis 50.000 € im Jahr bleibt der Gewinn steuerfrei (§ 64 Abs. 3 AO)' }),
  money('businessProfit', 'Überschuss der steuerpflichtigen Geschäftsbetriebe', { when: exempt, hint: 'Verlust mit Minus. Nur diese Steuern und Ausgaben kommen unten wieder hinzu' }),
  money('ideal', 'Ergebnis des ideellen Bereichs', { when: (v) => club(v) && !exempt(v), hint: 'Beiträge, Spenden und Ausgaben für den Satzungszweck sind kein Einkommen (§ 8 Abs. 5, § 10 Nr. 1 KStG). Mehr Ausgaben als Einnahmen mit Minus' }),
  toggle('association', 'Freibetrag von 5.000 € (§ 24 KStG)', { form: 'ZVE', when: (v) => club(v) || v.body === 'public' }),
  toggle('farming', 'Freibetrag von 15.000 € für Land- und Forstwirtschaft (§ 25 KStG)', { form: 'ZVE', when: (v) => (coop(v) || v.body === 'association') && !exempt(v), hint: 'Nur ohne andere Tätigkeit, wenn die Mitglieder Flächen überlassen, im Jahr der Gründung und neun Jahre danach' }),
  money('refunds', 'Rückvergütungen an Mitglieder im Aufwand', { when: coop, hint: 'Nach dem Umsatz mit jedem Mitglied bemessen und bezahlt (§ 22 Abs. 2 KStG)' }),
  number('memberShare', 'Umsatz mit Mitgliedern in %', { once: true, when: (v) => coop(v) && Number(v.refunds ?? 0) > 0, hint: 'Vom ganzen Umsatz; bei Absatz- und Produktionsgenossenschaften vom Wareneinkauf' }),
  money('sideProfit', 'Gewinn aus Nebengeschäften', { when: (v) => coop(v) && Number(v.refunds ?? 0) > 0, hint: 'Zum Beispiel Vermietung oder Beteiligungen' }),
]

export const kstForm: FormDef = {
  kind: 'kst',
  forms: { GK: 'Anlage GK (Gewinnermittlung)', ZVE: 'Anlage ZVE (Einkommen)', Z: 'Anlage Z (Zuwendungen)', Verluste: 'Anlage Verluste', Zins: 'Anlage Zinsschranke', WA: 'Anlage WA (Anrechnung)', AESt: 'Anlage AESt (ausländische Steuern)', OG: 'Anlage OG (Organgesellschaft)', OT: 'Anlage OT (Organträger)', KSt1F: 'Anlage KSt 1 F (Einlagekonto)' },
  topics: [
    {
      id: 'ergebnis', title: 'Jahresergebnis', text: 'Wer steuerpflichtig ist, und das Ergebnis des Jahresabschlusses mit den Abweichungen der Steuerbilanz. Das Ergebnis kommt aus der Buchführung.',
      groups: [
        { id: 'legal', title: 'Steuerpflicht', form: 'GK', fields: legal },
        {
          id: 'result', title: 'Ergebnis nach Steuern', form: 'GK',
          fields: [money('profit', 'Jahresüberschuss oder Jahresfehlbetrag', { hint: 'Fehlbetrag mit Minus' }), money('taxAdjustments', 'Abweichung der Steuerbilanz', { hint: 'Buchungen, die nur steuerlich gelten' })],
        },
        {
          id: 'taxes', title: 'Steuern im Ergebnis', form: 'GK', hint: 'Diese Steuern mindern das Einkommen nicht und werden wieder hinzugerechnet. Erstattungen mit Minus.',
          fields: [money('corporateTax', 'Körperschaftsteuer'), money('soli', 'Solidaritätszuschlag'), money('tradeTax', 'Gewerbesteuer'), money('capitalTax', 'Kapitalertragsteuer mit Solidaritätszuschlag'), money('surcharges', 'Nachzahlungszinsen, Säumnis- und Verspätungszuschläge darauf')],
        },
      ],
    },
    {
      id: 'aufwand', title: 'Nicht abziehbare Ausgaben', text: 'Ausgaben, die im Ergebnis stehen, steuerlich aber nicht zählen.',
      groups: [
        {
          id: 'refused', title: 'Ausgaben', form: 'GK',
          fields: [
            money('entertainment', 'Bewirtung, voller Betrag', { hint: '30 % werden hinzugerechnet' }), money('gifts', 'Geschenke über 50 € je Person'), money('fines', 'Geldbußen und Geldstrafen'),
            money('supervisoryBoard', 'Vergütungen an Aufsichtsrat oder Beirat, voller Betrag', { hint: 'Die Hälfte wird hinzugerechnet' }), money('interestLimit', 'Zinsen über der Zinsschranke', { hint: 'Berechnet unter „Zinsschranke“. Mit Minus: früher nicht abgezogene Zinsen, die jetzt zählen' }), money('other', 'Übrige nicht abziehbare Ausgaben'),
          ],
        },
        {
          id: 'hidden', title: 'Vorteile für Gesellschafter', form: 'GK',
          fields: [money('distributions', 'Verdeckte Gewinnausschüttungen', { hint: 'Zum Beispiel überhöhtes Gehalt oder zinsloses Darlehen' }), money('contributions', 'Verdeckte Einlagen')],
        },
      ],
    },
    {
      id: 'steuerfrei', title: 'Beteiligungen und Steuerfreies', text: 'Dividenden, Gewinne aus Anteilen, steuerfreie Zuschüsse und Investitionsabzugsbeträge.',
      groups: [
        {
          id: 'shares', title: 'Anteile an Kapitalgesellschaften laut Buchführung', form: 'GK', hint: 'Soweit unten nicht einzeln eingetragen. Gewinne und Dividenden sind zu 95 % steuerfrei, Verluste zählen nicht (§ 8b KStG).',
          fields: [
            money('dividend', 'Dividenden, Beteiligung ab 10 %'), money('gain', 'Gewinne aus Verkauf und Zuschreibung'), money('loss', 'Verluste und Abschreibungen'),
            money('smallDividend', 'Dividenden ohne bekannte Beteiligungsquote', { info: true, hint: 'Voll steuerpflichtig, bis die Quote unter „Beteiligungen“ steht' }),
          ],
        },
        {
          id: 'participation', title: 'Beteiligungen', list: 'Beteiligung', name: 'name', form: 'GK',
          fields: [text('name', 'Gesellschaft'), select('kind', 'Art', { dividend: 'Dividende', saleGain: 'Gewinn aus Verkauf', loss: 'Verlust oder Abschreibung' }), money('amount', 'Betrag im Ergebnis'), number('share', 'Beteiligung am 1. Januar in %', { hint: 'Unter 10 % sind Dividenden steuerpflichtig' }), toggle('eu', 'Sitz in einem anderen EU-Staat', { hint: 'Ab 10 % sind Dividenden dann auch bei der Gewerbesteuer frei (§ 9 Nr. 7 Satz 3 GewStG)', when: (v) => (v.kind ?? 'dividend') === 'dividend' })],
        },
        {
          id: 'exempt', title: 'Weitere Korrekturen', form: 'GK',
          fields: [money('income', 'Steuerfreie Erträge und Zulagen'), money('investment', 'Investitionsabzugsbetrag neu', { hint: 'Bis 50 % geplanter Anschaffungen, bei höchstens 200.000 € Gewinn' }), money('investmentBack', 'Investitionsabzugsbetrag aufgelöst'), money('reserveSurcharge', 'Gewinnzuschlag für aufgelöste Rücklagen', { hint: '6 % je volles Jahr (§ 6b Abs. 7 EStG)' })],
        },
      ],
    },
    {
      id: 'spenden', title: 'Spenden', text: 'Spenden mindern das Einkommen bis 20 % oder bis 4 Promille der Umsätze, Löhne und Gehälter. Der Rest wird vorgetragen.',
      groups: [{ id: 'donations', title: 'Zuwendungen', form: 'Z', fields: [money('amount', 'Spenden im Aufwand', { form: 'GK' }), money('forward', 'Vortrag aus Vorjahren'), money('turnoverAndWages', 'Umsätze, Löhne und Gehälter')] }],
    },
    {
      id: 'verluste', title: 'Verluste', text: 'Der Vortrag kommt aus der Verlustfeststellung des Vorjahres.',
      groups: [
        {
          id: 'loss', title: 'Verlustabzug', form: 'Verluste',
          fields: [money('forward', 'Verlustvortrag aus dem Vorjahr'), money('back', 'Verlustrücktrag aus Folgejahren', { form: 'ZVE' }), toggle('acquired', 'Mehr als die Hälfte der Anteile hat den Inhaber gewechselt', { hint: 'Dann geht der Verlustvortrag unter, wenn keine Ausnahme hilft (§ 8c KStG)', once: true }), ...shareChange, ...continuedLoss],
        },
      ],
    },
    {
      id: 'zinsschranke', title: 'Zinsschranke', text: 'Zinsen sind bis zur Höhe der Zinserträge abziehbar, darüber hinaus nur bis zu 30 % des EBITDA. Das gilt erst, wenn der Zinssaldo 3 Mio. € im Jahr erreicht. Was nicht abziehbar ist, wird vorgetragen.',
      groups: [
        {
          id: 'interest', title: 'Zinsen des Jahres', form: 'Zins',
          fields: [
            money('expenses', 'Zinsaufwand'), money('income', 'Zinserträge'), money('depreciation', 'Abschreibungen', { hint: 'Laufende Absetzungen, geringwertige Güter und Sammelposten; ohne Sonderabschreibungen' }),
            select('exception', 'Ausnahme', { alone: 'Keine nahestehende Person, keine Betriebsstätte im Ausland', equity: 'Eigenkapitalquote nicht unter der des Konzerns' }, { hint: 'Dann sind die Zinsen dieses Jahres frei (§ 4h Abs. 2 EStG)' }),
          ],
        },
        {
          id: 'interestForward', title: 'Vorträge aus Vorjahren', form: 'Zins', hint: 'Zinsvortrag und EBITDA-Vortrag werden jedes Jahr gesondert festgestellt. Ein EBITDA-Vortrag verfällt nach fünf Jahren.',
          fields: [money('interest', 'Zinsvortrag'), ...[1, 2, 3, 4, 5].map((n) => money(`ebitda${n}`, `EBITDA-Vortrag aus ${n === 1 ? 'dem Vorjahr' : `dem ${n}. Jahr davor`}`))],
        },
      ],
    },
    {
      id: 'organschaft', title: 'Organschaft', text: 'Mit einem Gewinnabführungsvertrag versteuert die Mutter das Einkommen der Tochter. Die Tochter versteuert nur, was sie an andere Gesellschafter zahlt.',
      groups: [
        {
          id: 'control', title: 'Tochter in einer Organschaft', form: 'OG',
          fields: [
            toggle('controlled', 'Die Gesellschaft führt ihren ganzen Gewinn an die Mutter ab', { hint: 'Gewinnabführungsvertrag über mindestens fünf Jahre, Mehrheit der Stimmrechte (§§ 14, 17 KStG)' }), date('since', 'Vertrag wirksam seit', { when: controlled }),
            { id: 'parent', label: 'Mutter ist hier Mandant', type: 'client', info: true, hint: 'Dann kommt das Einkommen von selbst in deren Erklärung', when: controlled }, text('parentName', 'Name der Mutter', { when: controlled }), text('parentTaxNumber', 'Steuernummer der Mutter', { when: controlled }),
            money('transferred', 'Abgeführter Gewinn', { form: 'GK', when: controlled }), money('absorbed', 'Von der Mutter ausgeglichener Verlust', { form: 'GK', when: controlled }), money('compensation', 'Ausgleichszahlungen an andere Gesellschafter', { form: 'GK', when: controlled, hint: '20/17 davon versteuert die Tochter selbst (§ 16 KStG)' }),
            toggle('paidByParent', 'Die Mutter zahlt den Ausgleich', { when: controlled }),
          ],
        },
        { id: 'receipts', title: 'Abführungen im eigenen Ergebnis der Mutter', form: 'GK', fields: [money('received', 'Erhaltene Gewinne von Töchtern'), money('covered', 'Ausgeglichene Verluste von Töchtern')] },
        {
          id: 'member', title: 'Töchter, deren Einkommen hier versteuert wird', list: 'Tochtergesellschaft', name: 'name', form: 'OT',
          fields: [
            text('name', 'Name'), text('taxNumber', 'Steuernummer'), money('income', 'Zuzurechnendes Einkommen', { hint: 'Vor der Abführung, Dividenden und Gewinne aus Anteilen in voller Höhe' }), money('dividends', 'Darin Dividenden ab 10 %', { hint: 'Hier zu 95 % steuerfrei (§ 15 Satz 1 Nr. 2 KStG)' }), money('gains', 'Darin Gewinne aus Anteilen', { hint: 'Hier zu 95 % steuerfrei' }), money('shareLosses', 'Darin Verluste aus Anteilen'),
            money('compensation', 'Ausgleichszahlungen, die die Mutter bezahlt hat', { form: 'GK' }), money('capitalTax', 'Einbehaltene Kapitalertragsteuer der Tochter'), money('soli', 'Solidaritätszuschlag darauf'),
            money('interest', 'Zinsaufwand', { form: 'Zins' }), money('interestIncome', 'Zinserträge', { form: 'Zins' }), money('depreciation', 'Abschreibungen und abgezogene Spenden', { form: 'Zins', hint: 'Für das EBITDA; Mutter und Töchter gelten als ein Betrieb' }),
          ],
        },
      ],
    },
    {
      id: 'zahlungen', title: 'Vorauszahlungen und Anrechnung', text: 'Was schon bezahlt ist. Vorauszahlungen kommen aus dem Steuerkonto.',
      groups: [
        { id: 'prepaid', title: 'Vorauszahlungen', form: 'WA', fields: [money('corporateTax', 'Körperschaftsteuer'), money('soli', 'Solidaritätszuschlag')] },
        { id: 'withheld', title: 'Einbehaltene Steuern', form: 'WA', fields: [money('capitalTax', 'Kapitalertragsteuer laut Steuerbescheinigung'), money('soli', 'Solidaritätszuschlag darauf'), money('foreignTax', 'Anrechenbare ausländische Steuern', { form: 'AESt' })] },
      ],
    },
    {
      id: 'einlagekonto', title: 'Einlagekonto', text: 'Einlagen der Gesellschafter, die nicht im Stammkapital stehen, können später steuerfrei zurückfließen (§ 27 KStG).',
      groups: [
        {
          id: 'contribution', title: 'Steuerliches Einlagekonto', form: 'KSt1F',
          fields: [
            money('opening', 'Bestand am Ende des Vorjahres'), money('paidIn', 'Einlagen im Jahr'), money('paidOut', 'Ausschüttungen im Jahr'), money('transfer', 'Minderabführungen, mit Minus Mehrabführungen', { hint: 'Nur in einer Organschaft: Unterschied zwischen Steuerbilanz und abgeführtem Gewinn (§ 27 Abs. 6 KStG)' }), money('equity', 'Eigenkapital der Steuerbilanz am Ende des Vorjahres'), money('nominal', 'Stammkapital', { keep: true }),
          ],
        },
      ],
    },
  ],
}
