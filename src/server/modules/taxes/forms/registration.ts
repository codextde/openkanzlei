import { date, type Field, type FormDef, type Group, money, number, select, text, toggle, type Topic } from './types.ts'

// Questions of the three questionnaires for the tax registration (§ 138 Abs. 1b AO), in the order of their sections.
// The forms exist only in Mein ELSTER: the sections follow the printed versions of 2019 to 2021, lines are not known.

const place = [text('street', 'Straße und Hausnummer'), text('zip', 'Postleitzahl'), text('city', 'Ort')]
const born = date('birthDate', 'Geburtsdatum')
const ids = [text('taxNumber', 'Finanzamt und Steuernummer'), text('taxId', 'Identifikationsnummer')]

export const activity = (form: string): Group => ({ id: 'activity', title: 'Art der Tätigkeit', form, fields: [text('text', 'Genaue Beschreibung', { hint: 'Zum Beispiel „Handel mit Baustoffen“, nicht nur „Handel“' })] })
export const contact = (form: string): Group => ({ id: 'contact', title: 'Erreichbarkeit', form, fields: [text('phone', 'Telefon'), text('email', 'E-Mail'), text('web', 'Internetseite')] })
export const bank = (form: string): Group => ({
  id: 'bank', title: 'Bankverbindung für Erstattungen', form,
  fields: [text('iban', 'IBAN'), text('holder', 'Kontoinhaber'), text('ibanBusiness', 'Andere IBAN für Umsatz- und Lohnsteuer', { hint: 'Leer heißt: dasselbe Konto' }), toggle('sepa', 'Finanzamt soll abbuchen', { hint: 'Das SEPA-Mandat ist ein eigener Vordruck' })],
})
export const adviser = (form: string): Group => ({
  id: 'adviser', title: 'Steuerliche Beratung', form,
  fields: [text('name', 'Kanzlei'), ...place, text('phone', 'Telefon'), text('email', 'E-Mail'), toggle('receives', 'Bescheide gehen an die Kanzlei', { hint: 'Empfangsvollmacht' }), toggle('database', 'Vollmacht steht in der Vollmachtsdatenbank', { hint: 'Sonst fügen Sie sie bei' })],
})
export const sites = (form: string): Group => ({ id: 'site', title: 'Weitere Betriebsstätten', list: 'Betriebsstätte', name: 'name', form, fields: [text('name', 'Bezeichnung'), ...place, text('phone', 'Telefon')] })
export const register = (form: string): Group => ({
  id: 'register', title: 'Handelsregister', form,
  fields: [select('state', 'Eintragung', { none: 'Keine', planned: 'Beabsichtigt', filed: 'Beantragt', entered: 'Eingetragen' }), date('date', 'Eingetragen oder beantragt am'), text('court', 'Amtsgericht'), text('number', 'Registernummer')],
})
export const founding = (form: string): Group => ({
  id: 'founding', title: 'Gründung', form,
  fields: [
    select('kind', 'Form der Gründung', { new: 'Neugründung', takeover: 'Übernahme (Kauf, Pacht, Erbe, Schenkung)', move: 'Verlegung', change: 'Umwandlung oder anderer Vorgang' }), date('date', 'Zum'),
    ...[text('before', 'Vorheriges Unternehmen', { hint: 'Name und Anschrift' }), text('beforeNumber', 'Dessen Finanzamt und Steuernummer'), text('beforeVatId', 'Dessen USt-IdNr.')].map((f): Field => ({ ...f, when: (v) => v.kind !== 'new' })),
  ],
})
export const profit = (form: string): Group => ({
  id: 'profit', title: 'Gewinnermittlung', form,
  fields: [select('method', 'Methode', { euer: 'Einnahmenüberschussrechnung', bilanz: 'Bilanz', flat: 'Durchschnittssätze (Land- und Forstwirtschaft)', other: 'Andere' }, { hint: 'Bei Bilanz geht auch die Eröffnungsbilanz elektronisch ans Finanzamt' }), date('fiscalStart', 'Beginn des Wirtschaftsjahrs, wenn nicht der 1. Januar')],
})
export const exemption = (form: string): Group => ({ id: 'exemption', title: 'Bauleistungen', form, fields: [toggle('wanted', 'Freistellungsbescheinigung nach § 48b EStG beantragen', { hint: 'Dann behalten Auftraggeber keine 15 % ein' })] })
export const wages = (form: string): Group => ({
  id: 'wages', title: 'Lohnsteuer', form,
  fields: [
    number('all', 'Arbeitnehmer insgesamt'), number('family', 'Davon Angehörige'), number('minor', 'Davon Minijobs'), date('start', 'Beginn der Lohnzahlungen'), money('tax', 'Lohnsteuer im Kalenderjahr, voraussichtlich', { info: true }),
    select('rhythm', 'Lohnsteuer-Anmeldung', { month: 'Monatlich (über 5.000 €)', quarter: 'Vierteljährlich (über 1.080 €)', year: 'Jährlich' }), text('place', 'Wo der Lohn abgerechnet wird', { hint: 'Nur wenn nicht am Sitz des Betriebs' }),
  ],
})
export const vat = (form: string): Group => ({
  id: 'vat', title: 'Umsatzsteuer', form,
  fields: [
    money('first', 'Umsatz im Jahr der Eröffnung'), money('next', 'Umsatz im Folgejahr'), toggle('whole', 'Ein ganzer Betrieb wurde gekauft', { hint: 'Geschäftsveräußerung im Ganzen, § 1 Abs. 1a UStG' }),
    select('small', 'Kleinunternehmer, § 19 UStG', { use: 'Regelung nutzen', waive: 'Verzichten', none: 'Umsatz zu hoch' }, { hint: 'Der Verzicht bindet fünf Jahre' }), text('group', 'Organschaft', { hint: 'Name, Anschrift und Steuernummer der Organgesellschaft' }),
    text('exempt', 'Steuerfreie Umsätze', { hint: 'Art und Nummer des § 4 UStG' }), text('reduced', 'Umsätze zu 7 %', { hint: 'Art und Nummer des § 12 Abs. 2 UStG' }), toggle('farm', 'Durchschnittssätze nach § 24 UStG'),
    select('method', 'Berechnung', { soll: 'Nach vereinbarten Entgelten (Soll)', ist: 'Nach vereinnahmten Entgelten (Ist)' }),
    select('reason', 'Grund für die Istversteuerung', { turnover: 'Umsatz bis 800.000 €', books: 'Von der Buchführung befreit (§ 148 AO)', free: 'Freier Beruf ohne Buchführung' }, { when: (v) => v.method === 'ist' }),
    toggle('vatId', 'USt-IdNr. beantragen'), text('oldVatId', 'Schon erteilte USt-IdNr.'), select('reverse', 'Nachweis nach § 13b UStG', { build: 'Bauleistungen', clean: 'Gebäudereinigung', both: 'Beides' }, { hint: 'Vordruck USt 1 TG, bei mehr als 10 % des Umsatzes' }),
    toggle('oss', 'One-Stop-Shop für Verkäufe an Privatleute in der EU'), text('online', 'Handel im Internet', { hint: 'Marktplätze, eigener Shop, Name des Händlerkontos' }),
  ],
})
export const vatTopic = (form: string): Topic => ({ id: 'umsatzsteuer', title: 'Umsatzsteuer', text: 'Erwartete Umsätze und wie sie versteuert werden.', groups: [vat(form)] })
export const enclosures = 'Verträge zur Gründung und Übernahme, SEPA-Mandat und Vollmacht reichen Sie gesondert ein.'

const incomes = (id: string, title: string, form: string): Group => ({
  id, title, perPerson: true, form,
  fields: [money('farm', 'Land- und Forstwirtschaft'), money('trade', 'Gewerbebetrieb'), money('free', 'Selbständige Arbeit'), money('wages', 'Nichtselbständige Arbeit'), money('capital', 'Kapitalvermögen'), money('rent', 'Vermietung und Verpachtung'), money('other', 'Sonstige Einkünfte, etwa Renten'), money('deductions', 'Sonderausgaben'), money('credits', 'Steuerabzugsbeträge')],
})

export const registerPerson: FormDef = {
  kind: 'other',
  forms: { p1: '1. Allgemeine Angaben', p2: '2. Angaben zur Tätigkeit', p3: '3. Vorauszahlungen', p4: '4. Gewinnermittlung', p5: '5. Freistellungsbescheinigung', p6: '6. Lohnsteuer', p7: '7. Umsatzsteuer', p8: '8. Beteiligung an einer Personengesellschaft' },
  topics: [
    {
      id: 'person', title: 'Person', text: 'Wer den Betrieb führt, mit Ehe- oder Lebenspartner.',
      groups: [
        {
          id: 'person', title: 'Person', perPerson: true, name: 'firstName', form: 'p1',
          fields: [text('lastName', 'Name'), text('firstName', 'Vorname'), text('birthName', 'Geburtsname'), text('occupation', 'Ausgeübter Beruf'), born, ...place, text('taxId', 'Identifikationsnummer'), select('religion', 'Religion', { ev: 'Evangelisch', rk: 'Römisch-katholisch', other: 'Andere Kirche', none: 'Nicht kirchensteuerpflichtig' })],
        },
        { id: 'couple', title: 'Familienstand', form: 'p1', fields: [date('married', 'Verheiratet oder verpartnert seit'), date('widowed', 'Verwitwet seit'), date('divorced', 'Geschieden seit'), date('separated', 'Dauernd getrennt lebend seit')] },
        contact('p1'), bank('p1'), adviser('p1'),
        { id: 'before', title: 'Bisherige Verhältnisse', form: 'p1', fields: [date('moved', 'Zugezogen am', { hint: 'Nur in den letzten zwölf Monaten' }), text('oldAddress', 'Frühere Anschrift'), text('oldNumber', 'Finanzamt und Steuernummer der letzten drei Jahre')] },
      ],
    },
    {
      id: 'betrieb', title: 'Betrieb', text: 'Was, wo und seit wann. Der Beginn schließt Vorbereitungen ein, etwa den Mietvertrag für den Laden.',
      groups: [
        activity('p1'), { id: 'business', title: 'Betrieb', form: 'p2', fields: [text('name', 'Bezeichnung'), ...place, text('management', 'Ort der Geschäftsleitung, wenn ein anderer'), date('start', 'Beginn der Tätigkeit')] }, sites('p2'), register('p2'), founding('p2'),
        { id: 'earlier', title: 'Frühere Betriebe und Beteiligungen', list: 'Tätigkeit', name: 'what', form: 'p2', hint: 'Der letzten fünf Jahre, bei Kapitalgesellschaften ab 1 %', fields: [text('what', 'Tätigkeit oder Beteiligung'), text('city', 'Ort'), date('from', 'Von'), date('until', 'Bis'), text('taxNumber', 'Finanzamt und Steuernummer'), text('vatId', 'USt-IdNr.')] },
        { id: 'partnership', title: 'Beteiligung an einer Personengesellschaft', form: 'p8', fields: [text('name', 'Gesellschaft'), ...place, text('taxNumber', 'Finanzamt und Steuernummer')] },
      ],
    },
    { id: 'einkuenfte', title: 'Erwartete Einkünfte', text: 'Daraus setzt das Finanzamt die Vorauszahlungen fest. Vorsichtig schätzen: Zu hohe Zahlen kosten sofort Geld, zu niedrige führen zu einer Nachzahlung.', groups: [incomes('forecastFirst', 'Im Jahr der Eröffnung', 'p3'), incomes('forecastNext', 'Im Folgejahr', 'p3')] },
    { id: 'gewinn', title: 'Gewinn und Löhne', text: enclosures, groups: [profit('p4'), exemption('p5'), wages('p6')] },
    vatTopic('p7'),
  ],
}

export const company = (form: string, extra: Field[] = []): Group => ({
  id: 'company', title: 'Gesellschaft', form,
  fields: [text('name', 'Name'), text('legalForm', 'Rechtsform'), ...place, text('management', 'Ort der Geschäftsleitung, wenn ein anderer'), date('contract', 'Gesellschaftsvertrag vom'), date('start', 'Beginn der Tätigkeit'), ...extra],
})
export const managers = (form: string, title: string): Group => ({ id: 'manager', title, list: 'Person', name: 'name', form, fields: [text('name', 'Name'), ...place, born, text('phone', 'Telefon'), ...ids] })
const natural = select('person', 'Art', { natural: 'Natürliche Person', corporation: 'Kapitalgesellschaft', partnership: 'Personengesellschaft' })

export const registerCompany: FormDef = {
  kind: 'other',
  forms: { c1: '1. Allgemeine Angaben', c2: '2. Anteilseigner', c3: '3. Bar- oder Sachgründung', c4: '4. Betriebsaufspaltung', c5: '5. Weitere Angaben zur Gesellschaft', c6: '6. Vorauszahlungen', c7: '7. Lohnsteuer', c8: '8. Umsatzsteuer', c9: '9. Freistellungsbescheinigung' },
  topics: [
    {
      id: 'gesellschaft', title: 'Gesellschaft', text: 'Sitz, Gegenstand und wer sie vertritt.',
      groups: [company('c1', [date('fiscalStart', 'Beginn des Wirtschaftsjahrs, wenn nicht der 1. Januar')]), activity('c1'), managers('c1', 'Gesetzliche Vertreter'), register('c1'), founding('c1'), sites('c1'), contact('c1'), bank('c1'), adviser('c1')],
    },
    {
      id: 'kapital', title: 'Anteile und Kapital', text: 'Wem die Anteile gehören und wie die Einlagen geleistet werden.',
      groups: [
        { id: 'holder', title: 'Anteilseigner', list: 'Anteilseigner', name: 'name', form: 'c2', fields: [text('name', 'Name'), natural, ...place, born, ...ids, money('nominal', 'Nennbetrag der Anteile'), number('share', 'Anteil in %')] },
        { id: 'capital', title: 'Einlagen', form: 'c3', fields: [money('amount', 'Stammkapital oder Grundkapital'), money('paid', 'Davon eingezahlt'), select('kind', 'Gründung', { cash: 'Bargründung', assets: 'Sachgründung' }), text('assets', 'Eingebrachte Wirtschaftsgüter und ihr Wert', { when: (v) => v.kind === 'assets' })] },
        { id: 'split', title: 'Betriebsaufspaltung', form: 'c4', fields: [toggle('exists', 'Ein Gesellschafter überlässt wichtige Teile des Betriebs', { hint: 'Zum Beispiel das Grundstück' }), text('owner', 'Besitzunternehmen, mit Steuernummer')] },
        { id: 'relations', title: 'Verbindungen', form: 'c5', fields: [text('general', 'Persönlich haftend für', { hint: 'Die GmbH & Co. KG, mit Steuernummer' }), text('silent', 'Atypisch stille Beteiligung', { hint: 'Name und Anschrift' }), text('group', 'Organschaft', { hint: 'Organträger, seit wann, Gewinnabführungsvertrag' }), text('concern', 'Konzern', { hint: 'Name der Muttergesellschaft' })] },
      ],
    },
    {
      id: 'einkuenfte', title: 'Erwarteter Gewinn', text: 'Daraus setzen Finanzamt und Gemeinde die Vorauszahlungen fest.',
      groups: [['forecastFirst', 'Im Jahr der Eröffnung'] as const, ['forecastNext', 'Im Folgejahr'] as const].map(([id, title]) => ({ id, title, form: 'c6', fields: [money('income', 'Zu versteuerndes Einkommen'), money('credits', 'Anrechenbare Steuern'), money('tradeIncome', 'Gewerbeertrag')] })),
    },
    { id: 'loehne', title: 'Löhne und Bau', text: `Auch das Gehalt der Geschäftsführung ist Arbeitslohn. ${enclosures}`, groups: [wages('c7'), exemption('c9')] },
    vatTopic('c8'),
  ],
}

export const registerPartnership: FormDef = {
  kind: 'other',
  forms: { g1: '1. Allgemeine Angaben', g2: '2. Beteiligte (Anlage FB)', g3: '3. Vorauszahlungen', g4: '4. Gewinnermittlung', g5: '5. Freistellungsbescheinigung', g6: '6. Lohnsteuer', g7: '7. Umsatzsteuer' },
  topics: [
    {
      id: 'gesellschaft', title: 'Gesellschaft', text: 'Sitz, Gegenstand und wer sie vertritt.',
      groups: [company('g1'), activity('g1'), managers('g1', 'Geschäftsführung'), register('g1'), founding('g1'), sites('g1'), contact('g1'), bank('g1'), adviser('g1')],
    },
    {
      id: 'beteiligte', title: 'Beteiligte', text: 'Die Reihenfolge bleibt auch in den späteren Feststellungserklärungen so.',
      groups: [{
        id: 'partner', title: 'Beteiligte', list: 'Beteiligte Person', name: 'name', form: 'g2',
        fields: [text('name', 'Name'), natural, select('role', 'Haftung', { unlimited: 'Persönlich haftend', limited: 'Beschränkt haftend' }), ...place, born, ...ids, date('since', 'Beteiligt seit'), text('share', 'Anteil', { hint: 'Als Bruch, zum Beispiel 1/3' }), money('profitFirst', 'Gewinnanteil im Jahr der Eröffnung'), money('profitNext', 'Gewinnanteil im Folgejahr'), money('specialIncome', 'Eigene Einnahmen aus der Gesellschaft', { hint: 'Sonderbetriebseinnahmen, etwa Gehalt oder Miete' }), money('specialCosts', 'Eigene Ausgaben dafür')],
      }],
    },
    { id: 'einkuenfte', title: 'Erwarteter Gewinn', text: 'Daraus setzt die Gemeinde die Vorauszahlungen zur Gewerbesteuer fest.', groups: [{ id: 'forecast', title: 'Gewinn der Gesellschaft', form: 'g3', fields: [money('first', 'Im Jahr der Eröffnung'), money('next', 'Im Folgejahr')] }] },
    { id: 'gewinn', title: 'Gewinn und Löhne', text: enclosures, groups: [profit('g4'), exemption('g5'), wages('g6')] },
    vatTopic('g7'),
  ],
}
