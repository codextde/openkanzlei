import { assessCrisis, crisisFindings, crisisLetter, type CrisisInput } from '../../../core/advisory/crisis.ts'
import { emptyProgramme, type Programme } from '../../../core/advisory/subsidies.ts'
import { emptyTransfer, type GiftCase } from '../../../core/advisory/cases.ts'
import type { Item, Transfer } from '../../../core/advisory/giftTax.ts'
import type { Reserved } from '../../../core/advisory/capital.ts'
import { today } from '../../../core/dates.ts'
import { round } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoYear } from '../../demo.ts'
import { addCase } from './cases.ts'
import { suggest } from './books.ts'
import { saveClientSetting } from '../clients/index.ts'
import { createLetter } from '../practice/post.ts'

export function demo(db: Db): void {
  const userId = db.value<number>("SELECT id FROM users WHERE kind = 'staff' ORDER BY id") ?? null
  brandt(db, userId)
  kern(db, userId)
  nordlicht(db, userId)
  subsidies(db, userId)
}

/** The largest customer leaves: the plan runs dry although today's bills are covered. */
function nordlicht(db: Db, userId: number | null) {
  const client = demoClient(db, 'nordlicht')
  const books = suggest(db, client, 'crisis') as CrisisInput
  const input: CrisisInput = {
    ...books, creditFree: 10_000_00, goingConcern: 'open', reasons: 'Zwei Angebote an neue Kunden sind offen, die Gesellschafterin prüft ein Darlehen über 30.000 €. Entscheidung bis Ende des Monats.',
    months: books.months.map((_, n) => ({ in: n < 1 ? 24_600_00 : round(13_900_00 * 1.02 ** (n / 12)), out: 21_300_00, financing: 0 })),
  }
  const caseId = addCase(db, { clientId: client.id, kind: 'crisis', title: 'Größter Auftraggeber hat gekündigt', input, notes: 'Ohne neuen Auftrag oder frisches Geld sind die Mittel in zwei Jahren aufgebraucht. Gespräch mit Frau Harms führen, Kosten senken, Darlehen mit Nachrang vereinbaren.', userId })
  const result = assessCrisis(input)
  const body = `${crisisLetter(input, result, { salutation: 'Sehr geehrte Frau Harms', company: client.name, year: String(demoYear() - 1) })}\n\nMit freundlichen Grüßen\n\n\nJohanna Sommer`
  const postId = createLetter(db, { clientId: client.id, templateKey: null, subject: 'Hinweis auf einen möglichen Insolvenzgrund', body, userId: userId!, userName: 'Johanna Sommer' })
  db.insert('advisoryNotices', { clientId: client.id, caseId, date: today(), findings: JSON.stringify(crisisFindings(input, result)), body, postId, createdAt: new Date().toISOString(), createdBy: userId })
}

function brandt(db: Db, userId: number | null) {
  const client = demoClient(db, 'brandt')
  const add = (kind: Parameters<typeof addCase>[1]['kind'], title: string, input: unknown, notes?: string) => addCase(db, { clientId: client.id, kind, title, input, notes, userId })
  const start = suggest(db, client, 'legalForm')
  add('legalForm', 'GmbH behalten oder umwandeln?', { ...start, year: demoYear() + 1, profit: 150_000_00, growth: 3, joint: true, children: 2, church: 'ev', otherIncome: 26_000_00, pensionSaving: 6_000_00, privateNeed: 66_000_00, gmbh: { ...start.gmbh, salary: 78_000_00 } },
    'Solange der Gewinn im Betrieb arbeitet, liegt die GmbH unter dem Einzelunternehmen; mit der sinkenden Körperschaftsteuer wächst der Abstand ab 2028. Wird alles ausgeschüttet, kehrt sich das um. Wegen der Haftung und der Kosten einer Umwandlung raten wir, bei der GmbH zu bleiben.')
  const v = suggest(db, client, 'valuation')
  const market: Record<string, number> = { 'Technische Anlagen und Maschinen': 1.35, 'Andere Anlagen, Betriebs- und Geschäftsausstattung': 1.15 }
  add('valuation', 'Wert für die Aufnahme eines Teilhabers', {
    ...v, share: 25,
    // The two years before come from the old annual accounts, they are not in the books here.
    simplified: { ...v.simplified, years: [
      { name: String(demoYear() - 3), profit: 47_300_00, adjustments: { taxes: 19_850_00, oneOffCosts: 8_400_00 } }, { name: String(demoYear() - 2), profit: 52_900_00, adjustments: { taxes: 22_100_00, oneOffIncome: 3_200_00 } },
      ...v.simplified.years.slice(0, 1),
    ] },
    discount: { ...v.discount, extra: 4, cash: 60_000_00, years: v.discount.years.map((y, n) => ({ ...y, ebit: 78_000_00 + n * 4_000_00, depreciation: 31_000_00, investment: 34_000_00, workingCapital: 2_500_00 })) },
    multiples: [{ label: 'EBIT', basis: 78_000_00, low: 3.5, high: 5, entity: true, source: 'Übliche Spanne für Handwerksbetriebe, Annahme der Kanzlei' }],
    assets: v.assets.map((a) => (market[a.label] ? { ...a, market: Math.round((a.book * market[a.label]!) / 100_000) * 100_000 } : a)),
  }, 'Für den Einstieg mit 25 % halten wir einen Preis in der Mitte zwischen Ertragswert und vereinfachtem Verfahren für vertretbar.')
  add('loans', 'CNC-Bearbeitungszentrum', { amount: 140_000_00, offers: [
    { id: '1', name: 'Hausbank, Annuität', amount: 140_000_00, rate: 4.65, kind: 'annuity', months: 84, grace: 0, payout: 100, fees: 0, grant: 0, fixed: 60 },
    { id: '2', name: 'Förderkredit, 1 Jahr tilgungsfrei', amount: 140_000_00, rate: 4.12, kind: 'linear', months: 96, grace: 12, payout: 100, fees: 350_00, grant: 0, fixed: 0 },
    { id: '3', name: 'Händler', amount: 140_000_00, rate: 2.99, kind: 'annuity', months: 60, grace: 0, payout: 96, fees: 490_00, grant: 0, fixed: 0 },
  ] })
  add('investment', 'Lohnt sich das Bearbeitungszentrum?', { amount: 140_000_00, flows: [22_000_00, 31_000_00, 34_000_00, 34_000_00, 33_000_00, 31_000_00, 29_000_00], residual: 24_000_00, rate: 6, tax: 30, life: 7 }, 'Die Zahlen gelten, wenn die Maschine ab dem zweiten Jahr einen Auftrag im Monat zusätzlich möglich macht. Bleibt der aus, trägt sie sich nicht.')
  add('lease', 'Transporter: Leasing oder Kauf', { price: 46_800_00, months: 48, life: 6, declining: 0, tax: 30, rate: 4, residual: 15_500_00, lease: { special: 4_000_00, monthly: 689_00, months: 48, buyout: null }, loan: { down: 9_000_00, rate: 4.9, months: 48, final: 0 } })
}

const thomas = 'Thomas Kern'
const lena = 'Lena Kern'
function kern(db: Db, userId: number | null) {
  const client = demoClient(db, 'kern')
  const y = demoYear()
  const day = `${y + 1}-03-15`
  const house = (value: number, reserved?: Reserved): Item => ({ id: '1', label: 'Mehrfamilienhaus Crailsheim', kind: 'rented', value, debts: 0, reserved: reserved ?? null })
  const give = (id: string, giver: string, receiver: string, relation: Transfer['relation'], item: Item, date = day): Transfer => ({ ...emptyTransfer(id, date), giver, receiver, relation, items: [item] })
  const usufruct = (yearly: number): Reserved => ({ yearly, until: 'life', birthDate: '1964-05-12', sex: 'm' })
  const scenarios: GiftCase['scenarios'] = [
    { id: 'a', name: 'Haus sofort an beide Kinder', transfers: [give('1', thomas, 'Anna Kern', 'child', house(700_000_00)), give('2', thomas, 'Jakob Kern', 'child', house(700_000_00))] },
    { id: 'b', name: 'Mit Nießbrauch für Thomas', transfers: [give('1', thomas, 'Anna Kern', 'child', house(700_000_00, usufruct(23_400_00))), give('2', thomas, 'Jakob Kern', 'child', house(700_000_00, usufruct(23_400_00)))] },
    { id: 'c', name: 'Über Lena, beide Eltern schenken', transfers: [
      give('1', thomas, lena, 'spouse', house(540_000_00)), give('2', thomas, 'Anna Kern', 'child', house(430_000_00)), give('3', thomas, 'Jakob Kern', 'child', house(430_000_00)),
      give('4', lena, 'Anna Kern', 'child', house(270_000_00), `${y + 2}-02-01`), give('5', lena, 'Jakob Kern', 'child', house(270_000_00), `${y + 2}-02-01`),
    ] },
  ]
  const add = (kind: Parameters<typeof addCase>[1]['kind'], title: string, input: unknown, notes?: string) => addCase(db, { clientId: client.id, kind, title, input, notes, userId })
  add('gift', 'Übertragung des Mehrfamilienhauses', { scenarios }, 'Der Nießbrauch sichert Thomas die Mieten und spart die Steuer ganz. Der Weg über Lena kostet auch nichts, braucht aber eine freie Entscheidung von ihr und genug Abstand zwischen beiden Schenkungen.')
  add('succession', 'Wenn Thomas zuerst stirbt', {
    date: `${y + 1}-01-01`, estate: 2_010_000_00, debts: 96_000_00, gainsQuarter: true, gifts: [{ receiver: 'Anna Kern', date: `${y - 4}-06-01`, value: 60_000_00, toSpouse: false }],
    family: { spouse: lena, regime: 'gains', children: [{ name: 'Anna Kern', alive: true, children: [] }, { name: 'Jakob Kern', alive: true, children: [] }], mother: { name: 'Mutter', alive: true, children: [] }, father: { name: 'Vater', alive: false, children: [] }, grandparents: { mother: 0, father: 0 } },
  })
  add('wealth', `Vermögen und Ruhestand ${y}`, {
    date: `${y}-12-01`, persons: [{ name: thomas, birthDate: '1964-05-12' }, { name: lena, birthDate: '1967-09-03' }],
    assets: [
      { label: 'Einfamilienhaus Lindenweg', kind: 'home', owner: 'Gemeinsam', value: 540_000_00 }, { label: 'Mehrfamilienhaus Crailsheim', kind: 'rented', owner: thomas, value: 1_400_000_00 }, { label: 'Tagesgeld', kind: 'cash', owner: 'Gemeinsam', value: 48_500_00 },
      { label: 'Fondsdepot', kind: 'securities', owner: thomas, value: 186_000_00 }, { label: 'Fondsdepot Lena', kind: 'securities', owner: lena, value: 74_000_00 }, { label: 'Lebensversicherung, Rückkaufswert', kind: 'insurance', owner: lena, value: 62_300_00 }, { label: 'Zwei Autos', kind: 'movables', owner: 'Gemeinsam', value: 34_000_00 },
    ],
    debts: [{ label: 'Darlehen Mehrfamilienhaus', owner: thomas, rest: 192_000_00, rate: 1.65, monthly: 1_640_00 }],
    income: [{ label: 'Gehalt Thomas, netto', monthly: 4_180_00 }, { label: 'Gehalt Lena, netto', monthly: 2_260_00 }, { label: 'Miete nach Kosten', monthly: 3_900_00 }],
    expenses: [{ label: 'Lebensmittel und Haushalt', group: 'living', monthly: 1_250_00 }, { label: 'Haus, Strom, Heizung', group: 'home', monthly: 620_00 }, { label: 'Autos', group: 'mobility', monthly: 540_00 }, { label: 'Urlaub und Freizeit', group: 'leisure', monthly: 900_00 }, { label: 'Jakob, Studium', group: 'children', monthly: 750_00 }, { label: 'Einkommensteuer auf Mieten', group: 'taxes', monthly: 1_050_00 }],
    insurance: [{ label: 'Haftpflicht', kind: 'liability', person: 'Familie', sum: 50_000_000_00, premiumYear: 96_00 }, { label: 'Risikoleben', kind: 'life', person: thomas, sum: 150_000_00, premiumYear: 420_00 }, { label: 'Wohngebäude, zwei Häuser', kind: 'home', person: thomas, sum: 0, premiumYear: 2_180_00 }, { label: 'Hausrat', kind: 'household', person: 'Familie', sum: 90_000_00, premiumYear: 185_00 }],
    pensions: [
      { label: 'Gesetzliche Rente', person: thomas, monthly: 2_140_00, fromAge: 67, deduction: 20, rise: 1.5 }, { label: 'Betriebsrente', person: thomas, monthly: 460_00, fromAge: 67, deduction: 25, rise: 1 },
      { label: 'Gesetzliche Rente', person: lena, monthly: 1_180_00, fromAge: 67, deduction: 15, rise: 1.5 }, { label: 'Miete nach Steuern', person: thomas, monthly: 2_100_00, fromAge: 60, deduction: 0, rise: 1.5 },
    ],
    goal: { retireAge: 66, untilAge: 92, need: 5_600_00, inflation: 2, returnBefore: 4, returnAfter: 2.5, saving: 900_00, savingRise: 2, use: ['cash', 'securities', 'insurance'] },
  })
}

/** Real programmes, read on the pages of KfW, BAFA and L-Bank on 29 December 2026. */
function subsidies(db: Db, userId: number | null) {
  const sme = { maxEmployees: 249, maxTurnover: 50_000_000_00, maxBalance: 43_000_000_00 }
  const list: Partial<Programme>[] = [
    { name: 'Förderung von Unternehmensberatungen für KMU', provider: 'BAFA', kind: 'grant', link: 'https://www.bafa.de/DE/Wirtschaft/Beratung_Finanzierung/Unternehmensberatung/unternehmensberatung_node.html', amount: '50 %, höchstens 1.750 € je Beratung; in den neuen Ländern und einigen Regionen 80 %, höchstens 2.800 €', ...sme,
      conditions: 'Zuschuss für Beratung zu wirtschaftlichen, finanziellen, personellen und organisatorischen Fragen. Bis Ende 2028 höchstens fünf Beratungen, zwei im Jahr. Den Vertrag erst schließen, wenn die Leitstelle geantwortet hat. Steuerberatung und Rechtsfragen sind ausgenommen.' },
    { name: 'ERP-Förderkredit KMU (365, 366)', provider: 'KfW', kind: 'loan', link: 'https://www.kfw.de/inlandsfoerderung/Unternehmen/Gr%C3%BCndung-und-Nachfolge/F%C3%B6rderprodukte/ERP-F%C3%B6rderkredit-KMU-(365-366)/', amount: 'bis 25 Mio. €', ...sme, conditions: 'Antrag über die Hausbank. In der Variante 366 übernimmt die KfW einen Teil des Risikos.' },
    { name: 'ERP-Gründerkredit – StartGeld (067)', provider: 'KfW', kind: 'loan', link: 'https://www.kfw.de/inlandsfoerderung/Unternehmen/Gr%C3%BCnden-Nachfolgen/F%C3%B6rderprodukte/ERP-Gr%C3%BCnderkredit-Startgeld-(067)/', amount: 'bis 200.000 €, davon 80.000 € für Betriebsmittel', maxEmployees: 50, maxTurnover: 10_000_000_00, maxAge: 5, conditions: 'Für Gründung, Übernahme und junge Unternehmen. Antrag über die Hausbank, die KfW übernimmt 80 % des Risikos.' },
    { name: 'Digitalisierungsfinanzierung', provider: 'L-Bank', kind: 'loan', link: 'https://www.l-bank.de/produkte/wirtschaftsfoerderung/digitalisierungsfinanzierung.html', amount: '10.000 € bis 5 Mio. €, für kleine und mittlere Unternehmen mit 2 bis 4 % Tilgungszuschuss', maxTurnover: 500_000_000_00, states: ['BW'], beforeStart: false, conditions: 'Für Hardware, Software, Netze, IT-Sicherheit und Schulung an einem Standort in Baden-Württemberg. Antrag über die Hausbank.' },
  ]
  for (const p of list) db.insert('advisoryProgrammes', { name: p.name!, data: JSON.stringify({ ...emptyProgramme('2026-12-29'), ...p }), changedAt: new Date().toISOString(), changedBy: userId })
  saveClientSetting(db, demoClient(db, 'brandt').id, 'advisory.subsidies', { profile: { sectors: ['craft'], employees: 8, turnover: 742_000_00, balance: 318_000_00, founded: 1998 } })
}
