import { activity, adviser, bank, company, contact, enclosures, exemption, founding, managers, profit, register, registerCompany, sites, vat, vatTopic, wages } from './registration.ts'
import { date, type Field, type FormDef, type Group, money, number, select, text, toggle } from './types.ts'

/** The questions of a group with the lines of a printed form; what the form does not ask is left out. */
const lined = (group: Group, lines: Record<string, string>, extra: Field[] = []): Group => ({ ...group, fields: [...group.fields.filter((f) => f.id in lines).map((f) => ({ ...f, line: lines[f.id]! })), ...extra] })
const lived = (street: string, city: string) => ({ street, zip: city, city })

const forecast = (id: string, title: string, form: string): Group => ({
  id, title, form, fields: [money('receipts', 'Einnahmen, steuerpflichtiger Geschäftsbetrieb', { line: '63' }), money('profit', 'Gewinn daraus', { line: '64' }), money('income', 'Zu versteuerndes Einkommen', { line: '65' }), money('credits', 'Anrechenbare Steuern', { line: '66' }), money('tradeIncome', 'Gewerbeertrag', { line: '67' })],
})

// Lines: "Fragebogen zur steuerlichen Erfassung: Verein und andere Körperschaft des privaten Rechts" (2024FsEVER, December 2024), read on 2026-12-29.
export const registerBody: FormDef = {
  kind: 'other',
  forms: { main: 'Fragebogen', tax: 'Fragebogen, Umsatzsteuer' },
  topics: [
    {
      id: 'gesellschaft', title: 'Verein oder Stiftung', text: 'Sitz, Satzung und wer sie vertritt. Auch ein nicht eingetragener Verein füllt den Fragebogen aus.',
      groups: [
        lined({ ...company('main'), title: 'Körperschaft' }, { name: '2', ...lived('3', '5'), management: '7 bis 9', start: '19' }, [date('contract', 'Errichtet durch Satzung oder Stiftungsgeschäft vom', { line: '13' }), date('statutes', 'Geltende Satzung vom', { line: '14', hint: 'Wenn sie seither geändert wurde' })]),
        lined(activity('main'), { text: '12' }), lined({ ...register('main'), title: 'Vereinsregister oder Stiftungsbehörde' }, { state: '15, 16', date: '16', court: '17', number: '18' }),
        lined(managers('main', 'Vertretungsberechtigte Personen'), { name: '20', birthDate: '21', taxId: '21', ...lived('22', '25'), phone: '26' }),
        lined(contact('main'), { phone: '10', web: '11' }), lined(bank('main'), { iban: '43', holder: '46' }), lined(adviser('main'), { name: '28', ...lived('30', '32'), phone: '34', receives: '35' }),
      ],
    },
    {
      id: 'zweck', title: 'Zweck und Steuerbefreiung', text: 'Gemeinnützig ist, wer es in der Satzung festlegt und das Finanzamt es feststellt. Erst danach darf der Verein Zuwendungsbestätigungen ausstellen.',
      groups: [
        {
          id: 'purpose', title: 'Steuerbefreiung', form: 'main',
          fields: [text('exemption', 'Befreit nach § 5 Abs. 1 KStG, Nummer', { line: '54', hint: 'Gemeinnützige Vereine: Nr. 9' }), toggle('statute', 'Satzung feststellen lassen, § 60a AO', { line: '55', hint: 'Satzung und Gründungsprotokoll liegen bei' }), text('text', 'Zweck laut Satzung', { line: '56' })],
        },
        {
          id: 'trade', title: 'Wirtschaftlicher Geschäftsbetrieb', form: 'main', hint: 'Zum Beispiel Vereinsheim, Feste, Werbung',
          fields: [toggle('exists', 'Es gibt einen oder er ist geplant', { line: '57' }), date('from', 'Seit', { line: '57' }), text('kind', 'Geschäftszweig', { line: '58' })],
        },
        lined(profit('main'), { method: '59', fiscalStart: '60' }),
        forecast('forecastFirst', 'Im Jahr der Gründung', 'main'), forecast('forecastNext', 'Im Folgejahr', 'main'),
        { id: 'relations', title: 'Verbindungen', form: 'main', fields: [text('concern', 'Konzern', { line: '48 bis 53', hint: 'Name, Anschrift und Steuernummer der Muttergesellschaft' }), text('group', 'Organträger', { line: '61, 62', hint: 'Name, Finanzamt und Steuernummer' }), text('before', 'Übernommener Betrieb', { line: '76 bis 80', hint: 'Bisheriger Inhaber, Tag der Übernahme, Steuernummer' })] },
      ],
    },
    { id: 'loehne', title: 'Löhne', text: `Auch Übungsleiter und Aushilfen sind Arbeitnehmer, wenn sie angestellt sind. ${enclosures}`, groups: [lined(wages('main'), { all: '68', minor: '69', start: '70', tax: '71', rhythm: '71', place: '72 bis 75' })] },
    {
      id: 'umsatzsteuer', title: 'Umsatzsteuer', text: 'Mitgliedsbeiträge für alle gehören nicht zum Umsatz, Eintritte und Verkäufe schon.',
      groups: [lined(vat('tax'), { first: '81', next: '81', small: '82, 83', exempt: '86, 87', reduced: '88, 89', method: '92', reason: '93, 94', vatId: '96, 97', oldVatId: '98', reverse: '99 bis 101', oss: '102 bis 113', online: '114 bis 125' }, [
        money('expected', 'Umsatzsteuer im Jahr, voraussichtlich', { line: '84' }), toggle('flat', 'Vorsteuer pauschal nach § 23a UStG', { line: '95', hint: '7 % der Umsätze, bis 50.000 € im Vorjahr und ohne Pflicht zur Buchführung' }),
      ])],
    },
  ],
}

const german = registerCompany.topics
/** ELSTER has this questionnaire since January 2024; there is no printed form, so no lines. */
export const registerForeign: FormDef = {
  kind: 'other',
  forms: { ...registerCompany.forms, c1: '1. Allgemeine Angaben und Verhältnisse im Ausland' },
  topics: [
    {
      id: 'gesellschaft', title: 'Gesellschaft', text: 'Nur für Kapitalgesellschaften nach dem Recht eines anderen Staats, etwa eine Ltd. oder eine S.à r.l., die in Deutschland tätig werden.',
      groups: [
        company('c1', [date('fiscalStart', 'Beginn des Wirtschaftsjahrs, wenn nicht der 1. Januar')]),
        {
          id: 'home', title: 'Im Gründungsstaat', form: 'c1',
          fields: [text('state', 'Staat, nach dessen Recht sie gegründet ist'), text('form', 'Rechtsform dort', { hint: 'In der Sprache des Staats' }), text('register', 'Register und Ort'), text('registerNumber', 'Registernummer'), text('taxNumber', 'Steuernummer dort'), text('office', 'Zuständige Steuerbehörde dort')],
        },
        {
          id: 'inland', title: 'Verbindung zu Deutschland', form: 'c1', hint: 'Mindestens eine Angabe. Sie entscheidet, ob die Gesellschaft unbeschränkt oder beschränkt steuerpflichtig ist (§§ 1, 2 KStG).',
          fields: [
            toggle('managed', 'Die Geschäftsleitung ist in Deutschland', { hint: 'Dann unbeschränkt steuerpflichtig' }), text('branch', 'Zweigniederlassung', { hint: 'Anschrift' }), text('site', 'Betriebsstätte', { hint: 'Anschrift und seit wann' }), text('agent', 'Ständiger Vertreter', { hint: 'Name und Anschrift' }),
            text('land', 'Grundstücke in Deutschland', { hint: 'Lage und Nutzung' }), text('receiver', 'Empfangsbevollmächtigte Person im Inland', { hint: '§ 123 AO' }),
          ],
        },
        activity('c1'), managers('c1', 'Gesetzliche Vertreter'), { ...register('c1'), title: 'Zweigniederlassung im deutschen Handelsregister' }, founding('c1'), sites('c1'), contact('c1'), bank('c1'), adviser('c1'),
      ],
    },
    ...german.filter((t) => ['kapital', 'einkuenfte'].includes(t.id)),
    { id: 'loehne', title: 'Löhne und Bau', text: enclosures, groups: [wages('c7'), exemption('c9')] },
    vatTopic('c8'),
  ],
}

const holder = (extra: Field[] = []): Group => ({ id: 'applicant', title: 'Für wen', form: 'main', fields: [text('name', 'Name'), text('street', 'Straße und Hausnummer'), text('zip', 'Postleitzahl'), text('city', 'Ort'), text('taxNumber', 'Steuernummer'), text('agent', 'Vertreten durch', { hint: 'Name und Telefon' }), ...extra] })
const scope: Group = { id: 'scope', title: 'Bescheinigung', form: 'main', fields: [date('from', 'Gültig ab'), number('copies', 'Ausfertigungen', { hint: 'Eine je Bank' }), text('banks', 'Banken', { hint: 'Wo Konten und Depots liegen' }), text('earlier', 'Frühere Bescheinigung', { hint: 'Finanzamt, Ordnungsnummer, gültig bis' })] }

/** Form NV 2 A for bodies free of corporation tax, § 44a Abs. 4, 7 and 8 EStG. The printed form is not public, so no lines. */
export const nvExempt: FormDef = {
  kind: 'other',
  forms: { main: 'Vordruck NV 2 A' },
  topics: [{
    id: 'antrag', title: 'Antrag', text: 'Mit der Bescheinigung NV 2 B zahlt die Bank Zinsen und Dividenden ohne Steuerabzug aus.',
    groups: [
      holder(), {
        id: 'free', title: 'Grund der Befreiung', form: 'main',
        fields: [
          select('kind', 'Art der Körperschaft', { charity: 'Gemeinnützig, mildtätig oder kirchlich (§ 5 Abs. 1 Nr. 9 KStG)', public: 'Juristische Person des öffentlichen Rechts', other: 'Andere befreite Körperschaft' }), text('law', 'Vorschrift', { hint: 'Zum Beispiel § 5 Abs. 1 Nr. 5 KStG', when: (v) => v.kind === 'other' }),
          select('notice', 'Nachweis', { freistellung: 'Freistellungsbescheid', anlage: 'Anlage zum Körperschaftsteuerbescheid', satzung: 'Feststellung nach § 60a AO' }, { when: (v) => v.kind !== 'public' }), date('noticeDate', 'Vom', { when: (v) => v.kind !== 'public' }), text('office', 'Finanzamt'), text('purpose', 'Geförderte Zwecke', { when: (v) => v.kind === 'charity' }),
        ],
      },
      { id: 'capital', title: 'Kapitalerträge', form: 'main', fields: [money('amount', 'Kapitalerträge im Jahr, etwa'), toggle('trade', 'Sie fallen in einem steuerpflichtigen wirtschaftlichen Geschäftsbetrieb an', { hint: 'Dafür gilt die Bescheinigung nicht' })] },
      scope,
    ],
  }],
}
/** Form NV 3 A for associations and foundations whose income stays within § 24 KStG, § 44a Abs. 1 Satz 4 and Abs. 2 EStG. */
export const nvSmall: FormDef = {
  kind: 'other',
  forms: { main: 'Vordruck NV 3 A' },
  topics: [{
    id: 'antrag', title: 'Antrag', text: 'Für steuerpflichtige Vereine und Stiftungen, deren Einkommen den Freibetrag von 5.000 € nicht übersteigt. Gemeinnützige nehmen den Vordruck NV 2 A.',
    groups: [
      holder([date('statutes', 'Satzung vom'), text('purpose', 'Zweck')]),
      {
        id: 'expected', title: 'Erwartetes Einkommen im Jahr', form: 'main', hint: 'Auch Verluste gehören hierher. Mitgliedsbeiträge laut Satzung zählen nicht (§ 8 Abs. 5 KStG).',
        fields: [money('capital', 'Kapitalerträge', { hint: 'Brutto, ohne den Sparer-Pauschbetrag abzuziehen' }), money('trade', 'Gewinn aus Gewerbebetrieb'), money('rent', 'Einkünfte aus Vermietung'), money('farm', 'Einkünfte aus Land- und Forstwirtschaft'), money('other', 'Andere Einkünfte'), money('deductions', 'Abziehbare Spenden')],
      },
      scope,
    ],
  }],
}
