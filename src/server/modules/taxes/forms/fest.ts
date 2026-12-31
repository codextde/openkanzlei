import { type Data, type Field, type FormDef, money, number, select, text, toggle, type Values } from './types.ts'

export const incomeKinds = {
  trade: 'Gewerbebetrieb (§ 15 EStG)', free: 'Selbständige Arbeit (§ 18 EStG)', farm: 'Land- und Forstwirtschaft (§ 13 EStG)', rent: 'Vermietung (§ 21 EStG)', capital: 'Kapitalvermögen (§ 20 EStG)', sale: 'Private Veräußerungen (§ 23 EStG)', service: 'Sonstige Leistungen (§ 22 Nr. 3 EStG)',
} as const
export type IncomeKind = keyof typeof incomeKinds
const { capital: _, ...mainKinds } = incomeKinds
const { trade: _trade, ...otherKinds } = incomeKinds
const isCapital = (v: Values) => v.kind === 'capital'
const isFarm = (v: Values) => v.kind === 'farm'

export const specialKinds = { pay: 'Tätigkeitsvergütung', rent: 'Miete für überlassene Räume und Güter', interest: 'Zinsen für Darlehen an die Gesellschaft', sale: 'Verkauf aus dem Sondervermögen', other: 'Andere Einnahme', costs: 'Ausgabe' } as const
const partner: Field = { id: 'partner', label: 'Beteiligte Person', type: 'entry', from: 'partner' }

const { trade, free, farm } = incomeKinds
/** ESt 1 D: the business of one person whose tax office is not the one of the business (§ 180 Abs. 1 Satz 1 Nr. 2 Buchst. b AO). */
export const soleForm: FormDef = {
  kind: 'fest', sheet: 'sole',
  forms: { ESt1D: 'Hauptvordruck ESt 1 D', FG: 'Einkünfte', FGS: 'Spenden und Steueranrechnung', FEG: 'Gewerbesteuer (§ 35 EStG)' },
  topics: [
    {
      id: 'gewinn', title: 'Einkünfte des Betriebs', text: 'Der Gewinn aus der EÜR oder dem Jahresabschluss. Das Finanzamt des Betriebs stellt ihn fest, das Finanzamt am Wohnsitz übernimmt ihn in die Einkommensteuer.',
      groups: [{
        id: 'result', title: 'Gewinn', form: 'FG',
        fields: [
          select('kind', 'Art der Einkünfte', { trade, free, farm }, { once: true }), money('profit', 'Laufender Gewinn', { hint: 'Ohne Gewinn aus dem Verkauf des Betriebs' }), money('ending', 'Davon aus dem Wirtschaftsjahr, das in diesem Jahr endet', { when: isFarm }), money('beginning', 'Davon aus dem Wirtschaftsjahr, das in diesem Jahr beginnt', { when: isFarm }),
          money('saleGain', 'Gewinn aus Verkauf oder Aufgabe des Betriebs', { hint: 'Bei Verkäufen ab 2027 auch Kaufpreisteile, deren Bedingung später eintritt (§ 16 Abs. 2 Satz 4 EStG)' }),
        ],
      }],
    },
    {
      id: 'inhaber', title: 'Inhaber und Wohnsitz', text: 'Name, private Anschrift und das Finanzamt, das für die Einkommensteuer zuständig ist.',
      groups: [{ id: 'owner', title: 'Inhaber', form: 'ESt1D', fields: [text('name', 'Name'), text('street', 'Straße und Hausnummer, privat'), text('city', 'Postleitzahl und Ort, privat'), text('office', 'Finanzamt des Wohnsitzes'), text('taxNumber', 'Steuernummer der Einkommensteuer', { hint: 'Die Nummer beim Finanzamt des Wohnsitzes' }), text('taxId', 'Identifikationsnummer')] }],
    },
    {
      id: 'anrechnung', title: 'Gewerbesteuer, Spenden, Anrechnung', text: 'Beträge des Betriebs, die in der Einkommensteuer zählen.',
      groups: [
        { id: 'trade', title: 'Gewerbesteuer', form: 'FEG', fields: [money('base', 'Gewerbesteuer-Messbetrag'), money('paid', 'Tatsächlich zu zahlende Gewerbesteuer')] },
        { id: 'credits', title: 'Spenden und einbehaltene Steuern', form: 'FGS', fields: [money('donations', 'Spenden des Betriebs'), money('capitalTax', 'Kapitalertragsteuer auf betriebliche Erträge'), money('soli', 'Solidaritätszuschlag darauf')] },
      ],
    },
  ],
}
/** A sole owner's Feststellung always names the owner. */
export const festFormFor = (data: Data): FormDef => (data.owner ? soleForm : festForm)

export const festForm: FormDef = {
  kind: 'fest',
  forms: { FB: 'Anlage FB (Beteiligte)', FE1: 'Einkünfte', FE2: 'Spenden und Steueranrechnung', FE15a: 'Verrechenbare Verluste (§ 15a EStG)', FEG: 'Gewerbesteuer (§ 35 EStG)' },
  topics: [
    {
      id: 'gewinn', title: 'Einkünfte der Gesellschaft', text: 'Der Gewinn aus der EÜR oder dem Jahresabschluss, bevor er auf die Beteiligten verteilt wird. Verwaltet die Gesellschaft nur Vermögen, stehen hier auch mehrere Arten von Einkünften nebeneinander.',
      groups: [
        {
          id: 'result', title: 'Gemeinsamer Gewinn', form: 'FE1',
          fields: [select('kind', 'Art der Einkünfte', mainKinds, { once: true }), money('profit', 'Gewinn oder Überschuss der Gesellschaft'), money('offBalance', 'Darin Korrekturen außerhalb der Bilanz', { hint: 'Nicht abziehbare Ausgaben, Investitionsabzugsbetrag und Ähnliches. Sie ändern das Kapitalkonto nicht' }), money('ending', 'Darin aus dem Wirtschaftsjahr, das in diesem Jahr endet', { when: isFarm, info: true }), money('beginning', 'Darin aus dem Wirtschaftsjahr, das in diesem Jahr beginnt', { when: isFarm, info: true }), money('saleGain', 'Darin Gewinn aus Verkauf oder Aufgabe des Betriebs', { when: isFarm, info: true, hint: '§ 14 EStG; hat eigene Zeilen in der Anlage FE-L' })],
        },
        {
          id: 'income', title: 'Weitere Einkünfte', list: 'Weitere Einkünfte', name: 'name', form: 'FE1', hint: 'Zum Beispiel Zinsen neben der Vermietung. Ein Gewerbebetrieb hat nur gewerbliche Einkünfte.',
          fields: [
            text('name', 'Bezeichnung'), select('kind', 'Art der Einkünfte', otherKinds), money('amount', 'Überschuss', { when: (v) => !isCapital(v), hint: 'Verlust mit Minus' }),
            money('taxed', 'Erträge mit deutschem Steuerabzug', { when: isCapital, hint: 'Verlust mit Minus' }), money('stocks', 'Darin Gewinne aus Aktien', { when: isCapital, hint: 'Verlust mit Minus' }), money('untaxed', 'Erträge ohne deutschen Steuerabzug', { when: isCapital, hint: 'Verlust mit Minus' }),
            money('tax', 'Kapitalertragsteuer', { form: 'FE2', when: isCapital }), money('soli', 'Solidaritätszuschlag darauf', { form: 'FE2', when: isCapital }),
          ],
        },
      ],
    },
    {
      id: 'beteiligte', title: 'Beteiligte', text: 'Wer beteiligt ist und mit welchem Anteil.',
      groups: [
        {
          id: 'partner', title: 'Beteiligte', list: 'Beteiligte Person', name: 'name', form: 'FB',
          fields: [
            number('number', 'Laufende Nummer', { hint: 'Zeile 3 der Anlage FB; sie bleibt über die Jahre gleich' }), text('name', 'Name'), text('taxNumber', 'Steuernummer'), text('taxId', 'Identifikationsnummer'),
            number('numerator', 'Anteil, Zähler'), number('denominator', 'Anteil, Nenner', { hint: 'Zum Beispiel 1 von 2' }),
            { id: 'client', label: 'Ist selbst Mandant', type: 'client', info: true, hint: 'Dann lässt sich der Anteil in die Einkommensteuer übergeben' },
            select('person', 'Person in dessen Erklärung', { A: 'Erste Person', B: 'Zweite Person' }, { info: true, when: (v) => Boolean(v.client) }),
            money('advance', 'Vorabgewinn', { form: 'FE1', hint: 'Wird vor der Verteilung nach Anteilen abgezogen' }),
          ],
        },
      ],
    },
    {
      id: 'sonderbereich', title: 'Sonder- und Ergänzungsbereich', text: 'Was jede Person für sich mit der Gesellschaft verdient oder für sie ausgibt, Posten für Posten. Sonder- und Ergänzungsbilanzen aus dem Jahresabschluss stehen schon da.',
      groups: [
        {
          id: 'special', title: 'Sonderbetriebseinnahmen und -ausgaben', list: 'Posten', name: 'what', form: 'FE1', hint: 'Vergütungen nur, wenn die Gesellschaft sie als Ausgabe gebucht hat',
          fields: [partner, select('kind', 'Art', specialKinds), text('what', 'Wofür'), money('amount', 'Betrag', { hint: 'Ausgaben ohne Minus' }), select('of', 'Gehört zu', mainKinds, { hint: 'Leer heißt: zum gemeinsamen Gewinn' })],
        },
        { id: 'supplement', title: 'Ergänzungsbilanz', list: 'Posten der Ergänzungsbilanz', name: 'what', form: 'FE1', fields: [partner, text('what', 'Wofür'), money('amount', 'Ergebnis', { hint: 'Mehr-AfA mit Minus' })] },
      ],
    },
    {
      id: 'kommanditisten', title: 'Beschränkte Haftung', text: 'Ein Kommanditist zieht Verluste nur bis zur Höhe seiner Einlage ab, darüber hinaus bis zur Haftsumme. Der Rest wartet auf spätere Gewinne dieser Gesellschaft (§ 15a EStG).',
      groups: [
        {
          id: 'limited', title: 'Kommanditisten', list: 'Kommanditist', name: 'partner', form: 'FE15a',
          fields: [
            partner, money('opening', 'Kapitalkonto am Jahresanfang', { hint: 'Steuerbilanz mit Ergänzungsbilanz, ohne Sonderbilanz' }), money('deposits', 'Einlagen im Jahr'), money('withdrawals', 'Entnahmen im Jahr'),
            money('registeredBefore', 'Haftsumme im Handelsregister am Jahresanfang'), money('registered', 'Haftsumme am Jahresende', { keep: true }), money('paidBefore', 'Davon eingezahlt am Jahresanfang'), money('paid', 'Davon eingezahlt am Jahresende', { hint: 'Zurückgeflossene Einlagen zählen nicht mehr (§ 172 Abs. 4 HGB)' }),
            toggle('unlikely', 'Haftung ist ausgeschlossen oder unwahrscheinlich', { hint: 'Dann zählt nur die geleistete Einlage (§ 15a Abs. 1 Satz 3 EStG)' }),
            money('forward', 'Verrechenbarer Verlust aus Vorjahren'), money('extendedUsed', 'Wegen der Haftung schon abgezogene Verluste', { hint: 'Dieser Rahmen gilt nur einmal' }), money('deductedBefore', 'Abgezogene Verluste der zehn Vorjahre', { hint: 'Grenze für den Gewinn aus Entnahmen (§ 15a Abs. 3 Satz 2 EStG)' }),
          ],
        },
      ],
    },
    {
      id: 'anrechnung', title: 'Gewerbesteuer, Spenden, Anrechnung', text: 'Beträge der Gesellschaft, die jede Person anteilig in der eigenen Erklärung nutzt.',
      groups: [
        { id: 'trade', title: 'Gewerbesteuer', form: 'FEG', fields: [money('base', 'Gewerbesteuer-Messbetrag'), money('paid', 'Tatsächlich zu zahlende Gewerbesteuer')] },
        { id: 'credits', title: 'Spenden und einbehaltene Steuern', form: 'FE2', fields: [money('donations', 'Spenden der Gesellschaft'), money('capitalTax', 'Kapitalertragsteuer auf betriebliche Erträge'), money('soli', 'Solidaritätszuschlag darauf')] },
      ],
    },
  ],
}
