import { nvExempt, nvSmall, registerBody, registerForeign } from './bodies.ts'
import { burdens, home, special } from './estDeductions.ts'
import { family, work } from './estPeople.ts'
import { corporateOption } from './option.ts'
import { registerCompany, registerPartnership, registerPerson } from './registration.ts'
import { taxClass } from './taxClass.ts'
import { date, type Field, type FormDef, type Group, money, number, select, text, toggle, type Topic } from './types.ts'

/** Forms beside the annual returns. They are kept as "other" returns with one of these keys. */
export type RequestKey = 'registerPerson' | 'registerPartnership' | 'registerCompany' | 'registerForeign' | 'registerBody' | 'wageRelief' | 'taxClass' | 'nv' | 'nvExempt' | 'nvSmall' | 'corporateOption' | 'exemption48b' | 'clearance'
export interface RequestDef {
  title: string
  /** When somebody needs it, in one sentence. */
  text: string
  legalForms: readonly string[]
  /** elster: a form of its own in Mein ELSTER. paper: printed form or a message in ELSTER. letter: no form needed. */
  way: 'elster' | 'paper' | 'letter'
  how: string
  /** The printed form the line numbers come from. */
  lines?: string
  form: FormDef
}

const persons = ['privat', 'einzelunternehmen', 'freiberufler'] as const
const partnerships = ['gbr', 'ohg', 'kg', 'gmbh_co_kg', 'partg'] as const
const companies = ['gmbh', 'ug', 'ag', 'eg'] as const
const bodies = ['verein', 'stiftung'] as const

type Line = NonNullable<Field['line']>
/** A group of the income tax return on another form: only the fields that form asks for. */
function borrow(topic: Topic, id: string, form: string, lines: Record<string, Line | null>, change: Partial<Group> = {}): Group {
  const group = topic.groups.find((g) => g.id === id)!
  const { formOf: _, ...rest } = group
  return { ...rest, form, ...change, fields: group.fields.filter((f) => f.id in lines).map(({ form: _own, ...f }) => ({ ...f, ...(lines[f.id] ? { line: lines[f.id]! } : {}) })) }
}
const pair = (a: number, b: number): [string, string] => [String(a), String(b)]
const lived = (first: number): Field[] => [text('street', 'Straße und Hausnummer', { line: pair(first, first + 6) }), text('zip', 'Postleitzahl', { line: pair(first + 1, first + 7) }), text('city', 'Wohnort', { line: pair(first + 1, first + 7) })]
const status = (line: string): Group => ({
  id: 'couple', title: 'Familienstand', form: 'main',
  fields: [date('married', 'Verheiratet oder verpartnert seit', { line }), date('widowed', 'Verwitwet seit', { line }), date('divorced', 'Geschieden seit', { line }), date('separated', 'Dauernd getrennt lebend seit', { line })],
})

// Lines: "Antrag auf Lohnsteuer-Ermäßigung und zu den Lohnsteuerabzugsmerkmalen", form for 2026 (main form June 2024, annexes 6.24 and 8.25), read on 2026-12-29.
const wageRelief: FormDef = {
  kind: 'other',
  forms: { main: 'Hauptvordruck', simple: 'Anlage Vereinfachter Antrag / Sonstiges', children: 'Anlage Kinder', work: 'Anlage Werbungskosten', special: 'Anlage Sonderausgaben / außergewöhnliche Belastungen', home: 'Anlage Haushaltsnahe Aufwendungen / Energetische Maßnahmen' },
  topics: [
    {
      id: 'person', title: 'Person', text: 'Für wen der Freibetrag gilt und wie lange.',
      groups: [
        {
          id: 'person', title: 'Person', perPerson: true, name: 'firstName', form: 'main',
          fields: [text('taxId', 'Identifikationsnummer', { line: pair(9, 15) }), date('birthDate', 'Geburtsdatum', { line: pair(9, 15) }), text('lastName', 'Name', { line: pair(10, 16) }), text('firstName', 'Vorname', { line: pair(11, 17) }), ...lived(12), toggle('twoYears', 'Freibetrag für zwei Jahre', { line: '4' })],
        },
        status('14'),
        { id: 'income', title: 'Erwarteter Jahresarbeitslohn', perPerson: true, form: 'special', fields: [money('gross', 'Bruttoarbeitslohn', { line: '46', hint: 'Mit Sachbezügen und Einmalzahlungen' }), money('pension', 'Darin Versorgungsbezüge', { line: '46' })] },
        {
          id: 'simple', title: 'Vereinfachter Antrag', perPerson: true, form: 'simple', hint: 'Wenn sich gegenüber dem Vorjahr wenig geändert hat. Dann entfallen die übrigen Anlagen.',
          fields: [toggle('same', 'Freibetrag wie im Vorjahr', { line: '5' }), money('less', 'Oder weniger, und zwar', { line: '5' })],
        },
        { id: 'losses', title: 'Verluste aus anderen Einkunftsarten', form: 'simple', hint: 'Zum Beispiel aus Vermietung, ab dem Jahr nach der Anschaffung (§ 39a Abs. 1 Nr. 5 EStG)', fields: [money('amount', 'Verlust im Jahr', { line: '8' })] },
      ],
    },
    {
      id: 'arbeit', title: 'Werbungskosten', text: 'Nur was über dem Arbeitnehmer-Pauschbetrag von 1.230 € liegt, ergibt einen Freibetrag.',
      groups: [
        borrow(work, 'commute', 'work', { place: '5', days: '7', km: '7', car: '7', tickets: '7' }),
        borrow(work, 'costs', 'work', { union: '11', tools: '12', room: '14', homeOffice: '15', training: '16', other: '17', travel: '21 bis 35', household: '37 bis 51', refunded: null }),
      ],
    },
    {
      id: 'sonderausgaben', title: 'Sonderausgaben', text: 'Krankenversicherung und Altersvorsorge berücksichtigt schon der Arbeitgeber.',
      groups: [
        borrow(special, 'special', 'special', { other: '6', exSpouse: '7', exSpouseInsurance: null, churchPaid: '9', churchRefund: null, party: '13' }), borrow(special, 'donation', 'special', { recipient: '11', amount: '11' }), borrow(special, 'education', 'special', { amount: '10' }),
        borrow(family, 'child', 'children', { firstName: '4', taxId: '4a', birthDate: '4a', share: null, childcare: '14', schoolFees: '15', training: '48', alone: '41', degree: null, helpless: null }),
      ],
    },
    {
      id: 'belastungen', title: 'Krankheit, Pflege, Behinderung', text: 'Pauschbeträge zählen ohne Mindestbetrag. Krankheitskosten erst über der zumutbaren Belastung.',
      groups: [
        borrow(burdens, 'disability', 'special', { degree: pair(16, 18), helpless: pair(16, 18), survivor: pair(16, 18), travel: '49 bis 51' }), borrow(burdens, 'careFor', 'special', { level: '19', name: '20' }),
        borrow(burdens, 'support', 'special', { name: '31', paid: '38', insurance: '39', months: '38', ownIncome: '40', grants: '40', country: null }), borrow(burdens, 'burden', 'special', { what: '47', kind: null, amount: '47', refunded: '47' }),
      ],
    },
    { id: 'haushalt', title: 'Handwerker und Haushalt', text: 'Eingetragen wird das Vierfache der Steuerermäßigung.', groups: [borrow(home, 'household', 'home', { what: billLine, kind: null, labour: billLine })] },
  ],
}
function billLine(v: Record<string, unknown>): string {
  return v.kind === 'minijob' ? '4' : v.kind === 'services' ? '5' : '6 bis 8'
}

// Lines: form NV 1 A, October 2024, read on 2026-12-29.
const nv: FormDef = {
  kind: 'other',
  forms: { main: 'Allgemeine Angaben', income: 'Angaben zum voraussichtlich zu versteuernden Einkommen' },
  topics: [
    {
      id: 'person', title: 'Person', text: 'Für ein Kind mit eigenen Kapitalerträgen einen eigenen Antrag anlegen. Unterschreiben müssen alle, für Kinder die Eltern.',
      groups: [
        {
          id: 'person', title: 'Person', perPerson: true, name: 'firstName', form: 'main',
          fields: [text('taxId', 'Identifikationsnummer', { line: pair(3, 9) }), text('lastName', 'Name', { line: pair(4, 10) }), date('birthDate', 'Geburtsdatum', { line: pair(4, 10) }), text('firstName', 'Vorname', { line: pair(5, 11) }), text('occupation', 'Ausgeübter Beruf', { line: pair(5, 11) }), ...lived(6), text('phone', 'Telefon tagsüber', { line: pair(6, 12) })],
        },
        status('8'),
        { id: 'child', title: 'Kinder', list: 'Kind', name: 'firstName', form: 'main', fields: [text('firstName', 'Vorname', { line: '14 bis 16' }), date('birthDate', 'Geburtsdatum', { line: '14 bis 16' }), text('reason', 'Ab 18 Jahren: Grund', { line: '14 bis 16', hint: 'Zum Beispiel Studium' })] },
        {
          id: 'before', title: 'Bisher', form: 'main',
          fields: [toggle('assessed', 'Schon zur Einkommensteuer veranlagt', { line: '21' }), text('office', 'Finanzamt', { line: '22' }), text('taxNumber', 'Steuernummer', { line: '23' }), text('earlier', 'Frühere NV-Bescheinigung', { line: '24', hint: 'Finanzamt, Ordnungsnummer, gültig bis' }), number('copies', 'Benötigte Bescheinigungen', { line: '25', hint: 'Eine je Bank' })],
        },
        { id: 'send', title: 'Andere Empfänger', form: 'main', hint: 'Wenn die Bescheinigung nicht an die antragstellende Person gehen soll', fields: [text('name', 'Name', { line: '17' }), text('firstName', 'Vorname', { line: '18' }), text('street', 'Straße und Hausnummer', { line: '19' }), text('city', 'Postleitzahl und Ort', { line: '20' })] },
      ],
    },
    {
      id: 'einkommen', title: 'Erwartetes Einkommen', text: 'Für das erste Jahr. Auch Verluste gehören hierher.',
      groups: [
        {
          id: 'expected', title: 'Einkünfte und Einnahmen', perPerson: true, form: 'income',
          fields: [
            money('farm', 'Einkünfte aus Land- und Forstwirtschaft', { line: '32' }), money('trade', 'Einkünfte aus Gewerbebetrieb', { line: '33' }), money('free', 'Einkünfte aus selbständiger Arbeit', { line: '34' }), money('wages', 'Bruttoarbeitslohn', { line: '35' }), money('wageCosts', 'Werbungskosten dazu', { line: '36', hint: 'Wenn mehr als 1.230 €' }),
            money('civil', 'Pensionen', { line: '37' }), date('civilStart', 'Beginn der Pension', { line: '38' }), money('civilCosts', 'Werbungskosten dazu', { line: '39', hint: 'Wenn mehr als 102 €' }),
            money('dividends', 'Dividenden, Zinsen', { line: '40', hint: 'Brutto, ohne den Sparer-Pauschbetrag abzuziehen' }), money('gains', 'Gewinne aus Verkäufen von Wertpapieren', { line: '41' }), money('funds', 'Erträge aus Investmentfonds nach Teilfreistellung', { line: '42' }), money('rent', 'Einkünfte aus Vermietung', { line: '43' }),
            money('pension', 'Gesetzliche Rente, Versorgungswerk', { line: '44', hint: 'Brutto im Jahr' }), date('pensionStart', 'Beginn der Rente', { line: '45' }), money('annuity', 'Private Rente', { line: '46', hint: 'Brutto im Jahr' }), date('annuityStart', 'Beginn der privaten Rente', { line: '47' }), money('company', 'Riester, Betriebsrente', { line: '50' }), money('recurring', 'Andere wiederkehrende Bezüge', { line: '51' }),
          ],
        },
        { id: 'more', title: 'Weitere Angaben', form: 'income', fields: [money('deductions', 'Sonderausgaben und außergewöhnliche Belastungen', { line: '52', hint: 'Auch Kranken- und Pflegeversicherung' }), text('changes', 'Änderungen in den beiden Folgejahren', { line: '53' })] },
      ],
    },
  ],
}

const applicant = (extra: Field[]): Group => ({ id: 'applicant', title: 'Für wen', form: 'main', fields: [text('name', 'Name oder Firma'), text('street', 'Straße und Hausnummer'), text('zip', 'Postleitzahl'), text('city', 'Ort'), text('taxNumber', 'Steuernummer'), ...extra] })
const exemption48b: FormDef = {
  kind: 'other',
  forms: { main: 'Antrag nach § 48b EStG' },
  topics: [
    {
      id: 'antrag', title: 'Antrag', text: 'Ohne die Bescheinigung behalten Auftraggeber 15 % jeder Rechnung ein und führen sie an das Finanzamt ab (§ 48 EStG).',
      groups: [
        applicant([text('activity', 'Art der Bauleistungen')]),
        { id: 'scope', title: 'Umfang', form: 'main', fields: [select('kind', 'Gilt für', { period: 'Alle Aufträge eines Zeitraums', order: 'Einen bestimmten Auftrag' }), date('from', 'Von'), date('until', 'Bis', { hint: 'Höchstens drei Jahre' }), date('old', 'Bisherige Bescheinigung gilt bis')] },
        { id: 'order', title: 'Auftrag', list: 'Auftrag', name: 'customer', form: 'main', fields: [text('customer', 'Leistungsempfänger, mit Anschrift'), text('work', 'Bauvorhaben'), money('amount', 'Auftragssumme')] },
        { id: 'abroad', title: 'Sitz im Ausland', form: 'main', fields: [toggle('outside', 'Der Betrieb sitzt im Ausland'), text('agent', 'Empfangsbevollmächtigte Person im Inland'), toggle('resident', 'Ansässigkeitsbescheinigung liegt bei')] },
      ],
    },
  ],
}
const clearance: FormDef = {
  kind: 'other',
  forms: { main: 'Antrag auf Bescheinigung in Steuersachen' },
  topics: [
    {
      id: 'antrag', title: 'Antrag', text: 'Das Finanzamt bestätigt, ob Steuern offen sind und Erklärungen fehlen. Auftraggeber, Behörden und Banken verlangen sie.',
      groups: [
        applicant([date('founded', 'Geboren oder gegründet am')]),
        { id: 'use', title: 'Verwendung', form: 'main', fields: [text('recipient', 'Zur Vorlage bei'), text('reason', 'Grund', { hint: 'Zum Beispiel die Nummer der Vergabe oder die Gaststättenerlaubnis' }), number('copies', 'Ausfertigungen')] },
      ],
    },
  ],
}

const electronic = 'Geht nur elektronisch: In Mein ELSTER unter „Alle Formulare“ den gleichnamigen Fragebogen öffnen und die Werte übertragen.'
export const requests: Record<RequestKey, RequestDef> = {
  registerPerson: { title: 'Fragebogen zur steuerlichen Erfassung', text: 'Beginn eines Betriebs oder freien Berufs, spätestens einen Monat danach.', legalForms: persons, way: 'elster', how: electronic, form: registerPerson },
  registerPartnership: { title: 'Fragebogen zur steuerlichen Erfassung', text: 'Gründung einer Personengesellschaft, spätestens einen Monat danach.', legalForms: partnerships, way: 'elster', how: electronic, form: registerPartnership },
  registerCompany: { title: 'Fragebogen zur steuerlichen Erfassung', text: 'Gründung einer Kapitalgesellschaft oder Genossenschaft, spätestens einen Monat danach.', legalForms: companies, way: 'elster', how: electronic, form: registerCompany },
  registerForeign: { title: 'Fragebogen für eine ausländische Gesellschaft', text: 'Nur für Kapitalgesellschaften nach ausländischem Recht, die in Deutschland tätig werden, spätestens einen Monat danach.', legalForms: companies, way: 'elster', how: 'Geht nur elektronisch: In Mein ELSTER unter „Alle Formulare“ den Fragebogen „Körperschaft nach ausländischem Recht“ öffnen und die Werte übertragen.', form: registerForeign },
  registerBody: {
    title: 'Fragebogen zur steuerlichen Erfassung', text: 'Gründung eines Vereins oder einer Stiftung, spätestens einen Monat danach. Damit geht auch der Antrag auf Gemeinnützigkeit.', legalForms: bodies, way: 'elster', lines: 'Zeilen nach dem Vordruck vom Dezember 2024.',
    how: 'In Mein ELSTER unter „Alle Formulare“ den Fragebogen für „Verein und andere Körperschaft des privaten Rechts“ öffnen und die Werte übertragen. Satzung und Gründungsprotokoll gehören dazu.', form: registerBody,
  },
  wageRelief: {
    title: 'Antrag auf Lohnsteuer-Ermäßigung', text: 'Hohe Ausgaben gleich beim monatlichen Lohn berücksichtigen, statt auf die Erstattung zu warten.', legalForms: persons, way: 'elster', lines: 'Zeilen nach dem Vordruck für 2026, in anderen Jahren können sie abweichen.',
    how: 'In Mein ELSTER den gleichnamigen Antrag öffnen und die Werte übertragen, oder den Vordruck des Finanzamts ausfüllen und unterschreiben lassen. Zeit ist vom 1. November des Vorjahres bis zum 30. November.', form: wageRelief,
  },
  taxClass: {
    title: 'Antrag auf Steuerklassenwechsel', text: 'Ehepaare wählen zwischen III und V, IV und IV oder dem Faktorverfahren.', legalForms: persons, way: 'paper', lines: 'Zeilen nach dem Vordruck vom März 2020.',
    how: 'Die Werte in den Vordruck „Antrag auf Steuerklassenwechsel bei Ehegatten/Lebenspartnern“ übertragen (formulare-bfinv.de), beide unterschreiben lassen und an das Finanzamt schicken, oder den Antrag in Mein ELSTER stellen. Die neuen Klassen gelten ab dem Monat nach dem Antrag, für das laufende Jahr geht er bis zum 30. November.', form: taxClass,
  },
  nv: {
    title: 'Nichtveranlagungsbescheinigung', text: 'Banken zahlen Zinsen und Dividenden ohne Steuerabzug aus, wenn das Einkommen unter dem Grundfreibetrag bleibt.', legalForms: persons, way: 'paper', lines: 'Zeilen nach dem Vordruck NV 1 A, Stand Oktober 2024.',
    how: 'Die Werte in den Vordruck NV 1 A übertragen (formulare-bfinv.de), unterschreiben lassen und an das Finanzamt schicken. Die Bescheinigung gilt höchstens drei Jahre.', form: nv,
  },
  nvExempt: { title: 'Nichtveranlagungsbescheinigung für befreite Körperschaften', text: 'Gemeinnützige Vereine und Stiftungen bekommen Zinsen und Dividenden ohne Steuerabzug.', legalForms: bodies, way: 'paper', how: 'Die Werte in den Vordruck NV 2 A des Finanzamts übertragen, unterschreiben lassen und mit dem Freistellungsbescheid hinschicken. Die Bank bekommt die Bescheinigung NV 2 B; sie gilt höchstens drei Jahre. Oft genügt der Bank auch eine beglaubigte Kopie des Freistellungsbescheids.', form: nvExempt },
  nvSmall: { title: 'Nichtveranlagungsbescheinigung bei kleinem Einkommen', text: 'Für steuerpflichtige Vereine und Stiftungen, die unter dem Freibetrag von 5.000 € bleiben (§ 24 KStG).', legalForms: bodies, way: 'paper', how: 'Die Werte in den Vordruck NV 3 A des Finanzamts übertragen, unterschreiben lassen und hinschicken. Die Bank bekommt die Bescheinigung NV 3 B; sie gilt höchstens drei Jahre.', form: nvSmall },
  corporateOption: { title: 'Option zur Körperschaftsteuer', text: 'Eine Personengesellschaft wird besteuert wie eine Kapitalgesellschaft, oder kehrt zurück (§ 1a KStG).', legalForms: partnerships, way: 'elster', how: 'Geht nur elektronisch: In Mein ELSTER unter „Alle Formulare“ den Antrag nach § 1a KStG suchen und die Werte übertragen. Er muss spätestens einen Monat vor Beginn des Wirtschaftsjahrs beim Finanzamt sein.', form: corporateOption },
  exemption48b: { title: 'Freistellungsbescheinigung für Bauleistungen', text: 'Auftraggeber zahlen Baurechnungen ohne den Steuerabzug von 15 %.', legalForms: ['einzelunternehmen', 'freiberufler', ...partnerships, ...companies], way: 'letter', how: 'Einen Vordruck gibt es für den Antrag nicht. Ein Brief genügt, ebenso eine Nachricht in Mein ELSTER.', form: exemption48b },
  clearance: { title: 'Bescheinigung in Steuersachen', text: 'Nachweis für Vergaben, Behörden und Banken, früher Unbedenklichkeitsbescheinigung.', legalForms: [...persons, ...partnerships, ...companies, 'verein', 'stiftung'], way: 'letter', how: 'Ein Brief genügt. Einige Länder verlangen eine Gebühr, Berlin zum Beispiel 17,90 €.', form: clearance },
}
export const requestOf = (form: string | null | undefined): RequestDef | null => requests[form as RequestKey] ?? null
export const requestsFor = (legalForm: string): RequestKey[] => (Object.keys(requests) as RequestKey[]).filter((k) => requests[k].legalForms.includes(legalForm))
