import { addFiscalYear, createClient } from '../clients/index.ts'
import { endOfMonth, pad } from '../../../core/dates.ts'
import type { EntryInput } from '../../../core/ledger/types.ts'
import { figureKeys, type BaseFigures } from '../../../core/public/groupFigures.ts'
import { getClient } from '../../access.ts'
import { demoIban } from '../../demo.ts'
import { suggestLinks } from '../costing/groupSetup.ts'
import { post, savePartner } from '../ledger/service.ts'
import { groupIdOf, saveGroupYear } from './bodies.ts'
import type { Town } from './demoYear.ts'

/** Shares of the town in its opening balance. */
export const shareList: Record<string, number> = { '1011': 990_000_00, '1111': 165_000_00 }
const figures = (f: Partial<BaseFigures>): BaseFigures => Object.fromEntries(figureKeys.map((key) => [key, (f[key] ?? 0) * 100])) as BaseFigures

/** What the town holds: 60 % of the energy supplier with books here, 30 % of the tourist company, and its part of the waste association, both only with figures. */
export function bodies(t: Town): void {
  const { db, y } = t
  const { clerk, chief } = t.by
  const start = `${y - 1}-01-01`
  const found = (number: number, name: string, street: string, industry: string, account: number) => {
    const id = createClient(db, { number, name, legalForm: 'gmbh', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'none', state: 'NW', fiscalYearStart: start, since: start, taxOffice: '5303', tradeTaxRate: 418, street, zip: '59998', city: 'Hohenau', industry, contact: 'Ingo Thiele', bankName: 'Sparkasse Auental', iban: demoIban('41650001', account), bic: 'WELADED1SOS' })
    addFiscalYear(db, id, `${y}-01-01`)
    return id
  }
  const [energy, visitors] = [found(10023, 'Energie Auental GmbH', 'Werkstraße 20', 'Strom, Gas und Wärme', 700330), found(10024, 'Touristik Auental GmbH', 'Kurpark 1', 'Fremdenverkehr', 700340)]
  supplier(t, energy)

  const row = (r: { name: string; bodyId: number | null; kind: string; influence: string; share: number; price: number; nominal: number | null; outside?: string; texts: Record<string, string> }) => db.insert('publicBodies', { clientId: clerk.clientId, via: null, outside: null, rows: '{}', ...r, texts: JSON.stringify(r.texts) })
  const year = (rowId: number, k: number, data: object) => db.insert('publicBodyYears', { clientId: clerk.clientId, rowId, year: y + k, data: JSON.stringify(data) })
  const one = row({ name: 'Energie Auental GmbH', bodyId: energy, kind: 'company', influence: 'control', share: 60, price: 990_000_00, nominal: 1_000_000_00, texts: {
    base: 'Werkstraße 20, 59998 Hohenau, gegründet 1998', purpose: 'Versorgung mit Strom, Gas und Wärme im Auental.', aim: 'Die Gesellschaft sichert die Versorgung der Gemeinde und baut das Wärmenetz aus. Der öffentliche Zweck ist erfüllt.', owners: 'Gemeinde Auenrode 60 %, Stadt Hohenau 40 %.',
    organs: 'Geschäftsführung: Karin Feld. Aufsichtsrat: Bürgermeisterin Hilde Brockmann (Vorsitz), Jens Adler, Petra Sommerfeld, Uwe Kranz, Lena Voigt.',
  } })
  const two = row({ name: 'Touristik Auental GmbH', bodyId: visitors, kind: 'company', influence: 'significant', share: 30, price: 45_000_00, nominal: 100_000_00, texts: { base: 'Kurpark 1, 59998 Hohenau, gegründet 2011', purpose: 'Werbung für das Auental und Betrieb der Gästeinformation.', aim: 'Mehr Gäste für die Betriebe der Region.', owners: 'Gemeinde Auenrode 30 %, Stadt Hohenau 50 %, Verkehrsverein 20 %.', organs: 'Geschäftsführung: Mira Lindt. Die Gesellschafterversammlung entscheidet, einen Aufsichtsrat gibt es nicht.' } })
  const three = row({ name: 'Zweckverband Entsorgung Auental', bodyId: null, kind: 'union', influence: 'significant', share: 20, price: 120_000_00, nominal: null, outside: 'von untergeordneter Bedeutung, der Verband deckt seine Kosten durch Umlagen', texts: { base: 'Deponieweg 3, 59997 Talheim an der Aue, gegründet 1979', purpose: 'Abfuhr und Verwertung von Abfall und Betrieb des Klärwerks.', aim: 'Entsorgung zu gleichen Bedingungen für alle Mitglieder.', owners: 'Fünf Gemeinden zu je 20 %.', organs: 'Verbandsvorsteher: Rolf Behrens. Verbandsversammlung mit je zwei Vertretern der Mitglieder.' } })
  year(one, -1, { staff: 6, seats: 5, women: 3, texts: { course: 'Der Absatz lag auf dem Niveau des Vorjahres. Das Wärmenetz im Neubaugebiet ging im Herbst in Betrieb.', outlook: 'Risiken liegen in den Einkaufspreisen für Gas, Chancen im Ausbau des Wärmenetzes.' } })
  const supplierYear = { fixed: 2_100_000, current: 240_000, equity: 1_500_000, debts: 840_000, loans: 840_000, long: 540_000, sales: 1_012_000, materials: 482_000, staffCosts: 304_000, depreciation: 96_000, otherCosts: 58_000, interest: 27_000, taxes: 13_800 }
  year(one, -2, { staff: 6, figures: figures(supplierYear), texts: {} })
  const guests = { fixed: 96_000, current: 88_000, equity: 158_000, provisions: 6_000, debts: 20_000, sales: 212_000, otherIncome: 40_000, materials: 71_000, staffCosts: 118_000, depreciation: 12_000, otherCosts: 43_000 }
  year(two, -2, { staff: 3, figures: figures({ ...guests, current: 80_000, equity: 150_000 }), texts: {} })
  year(two, -1, { staff: 3, figures: figures(guests), relation: { claims: 0, debts: 0, income: 0, expense: 12_000_00, profit: 0 }, texts: { course: 'Die Zahl der Übernachtungen stieg um vier Prozent.', outlook: 'Die Gesellschaft plant eine gemeinsame Gästekarte.', relations: 'Die Gemeinde zahlt einen jährlichen Zuschuss von 12.000 €.' } })
  const waste = { fixed: 2_140_000, current: 460_000, equity: 620_000, special: 310_000, provisions: 540_000, debts: 1_130_000, loans: 980_000, long: 610_000, otherIncome: 1_860_000, materials: 890_000, staffCosts: 520_000, depreciation: 244_000, otherCosts: 158_000, interest: 38_000 }
  year(three, -2, { staff: 11, figures: figures({ ...waste, fixed: 2_230_000, equity: 610_000, debts: 1_230_000, loans: 1_080_000, long: 710_000 }), texts: {} })
  const paid = db.value<number>("SELECT SUM(amount) FROM publicItems WHERE clientId = ? AND direction = 'out' AND partnerId = ? AND date LIKE ?", [clerk.clientId, t.partners.get('zweckverband')!, `${y - 1}-%`]) ?? 0
  year(three, -1, { staff: 11, figures: figures(waste), relation: { claims: 0, debts: 0, income: 0, expense: paid, profit: 0 }, texts: { course: 'Die Menge des Restabfalls ging leicht zurück, die Umlage blieb unverändert.', outlook: 'Die vierte Reinigungsstufe des Klärwerks wird geprüft.', relations: 'Die Gemeinde zahlt die Umlagen für Abfall und Klärwerk.' } })

  const groupId = db.insert('consolidationGroups', { name: 'Gesamtabschluss', parentId: clerk.clientId, taxRate: 0, shareView: 'purchase', municipal: 1, createdAt: `${y}-02-10T09:00:00.000Z`, createdBy: chief.userId })
  const member = { groupId, acquired: start, reserves: 0, reserveYears: 10, goodwillYears: 15, currency: 'EUR', equityRate: 1, reason: '' }
  db.insert('groupMembers', { ...member, clientId: energy, share: 60, price: 990_000_00, equity: 1_500_000_00, reserves: 100_000_00, method: 'full', influence: 'control' })
  const small = db.insert('groupMembers', { ...member, clientId: visitors, share: 30, price: 45_000_00, equity: 150_000_00, method: 'equity', influence: 'significant' })
  for (const [k, equity, result] of [[-1, 158_000_00, 8_000_00], [0, 163_000_00, 5_000_00]] as const) db.insert('groupFigures', { memberId: small, year: `${y + k}-12-31`, equity, result, paid: 0 })
  suggestLinks(db, groupIdOf(clerk)!)
  saveGroupYear(clerk, y - 2, { town: { assets: 13_420_557_58, income: 2_561_000_00, expenses: 2_318_000_00, provisions: 480_000_00, debts: 2_100_000_00, loans: 2_100_000_00 } })
  saveGroupYear(clerk, y - 1, { path: 'holdings', decidedOn: `${y}-06-25`, decision: 'Beschluss des Rates, Vorlage 31', adoptedOn: `${y}-10-29` > t.end ? null : `${y}-10-29` })
}

/** Books of the energy supplier: its other customers month by month, and the town exactly as the town has booked it. */
function supplier(t: Town, id: number): void {
  const { db, y, end } = t
  const { clerk } = t.by
  const client = getClient(db, id)
  const town = { name: clerk.client.name, street: clerk.client.street, zip: clerk.client.zip, city: clerk.client.city }
  savePartner(db, client, { kind: 'customer', account: '10001', ...town, defaultAccount: '8400' })
  savePartner(db, client, { kind: 'supplier', account: '70001', ...town, defaultAccount: '3400' })
  const opening = [['0210', 2_100_000, 'S'], ['1200', 240_000, 'S'], ['0800', 1_000_000, 'H'], ['0840', 200_000, 'H'], ['0860', 300_000, 'H'], ['0630', 840_000, 'H']] as const
  post(db, id, opening.map(([account, euro, side]): EntryInput => ({ date: `${y - 1}-01-01`, amount: euro * 100, side, account, contra: '9000', text: 'Eröffnungsbilanz', phase: 'open' })), { userId: clerk.userId, origin: 'opening' })
  const list: EntryInput[] = []
  const add = (date: string, account: string, contra: string, cents: number, text: string, taxKey?: string) => void (date <= end && list.push({ date, amount: cents, side: 'S', account, contra, text, taxKey }))
  for (const k of [-1, 0]) for (let m = 1; m <= 12; m++) {
    const day = (d: number) => `${y + k}-${pad(m)}-${pad(d)}`
    const last = endOfMonth(day(1))
    // More heat in winter.
    const sales = 9_996_000 + Math.round(Math.cos(((m - 1) / 12) * 2 * Math.PI) * 1_800_000) + k * 119_000
    add(day(15), '1200', '8400', sales, 'Abschläge der Kunden')
    add(day(18), '3400', '1200', Math.round(sales * 0.49), 'Strom- und Gasbezug', '9')
    add(day(20), '4900', '1200', 595_000, 'Netzbetrieb und Wartung', '9')
    add(day(26), '4120', '1200', 2_140_000, 'Gehälter')
    add(day(26), '4130', '1200', 455_000, 'Sozialversicherung')
    const [output, input] = [Math.round((sales * 19) / 119), Math.round((Math.round(sales * 0.49) * 19) / 119) + 95_000]
    add(last, '1776', '1576', input, 'Verrechnung Vorsteuer')
    add(last, '1776', '1200', output - input, 'Umsatzsteuer des Monats')
    if (m % 3 === 0) add(day(10), '2203', '1200', 180_000, 'Körperschaftsteuer, Vorauszahlung'), add(day(15), '4320', '1200', 165_000, 'Gewerbesteuer, Vorauszahlung')
    if (m % 6 === 0) add(day(28), '0630', '1200', 3_000_000, 'Tilgung Netzkredit'), add(day(28), '2120', '1200', 1_260_000, 'Zinsen Netzkredit')
    if (m === 12) add(last, '4830', '0210', 9_600_000, 'Abschreibung Netze und Kessel')
  }
  const partnerId = t.partners.get('stadtwerke')!
  for (const i of db.all<{ id: number; direction: 'in' | 'out'; date: string; amount: number; text: string }>("SELECT id, direction, date, amount, text FROM publicItems WHERE clientId = ? AND partnerId = ? AND cancelled = 0 AND kind = 'main' ORDER BY date, id", [clerk.clientId, partnerId])) {
    i.direction === 'out' ? add(i.date, '10001', '8400', i.amount, i.text) : add(i.date, '3400', '70001', i.amount, i.text, '9')
    for (const s of db.all<{ date: string; amount: number }>('SELECT date, amount FROM publicSettlements WHERE itemId = ? AND reversed = 0 ORDER BY date, id', [i.id])) i.direction === 'out' ? add(s.date, '1200', '10001', s.amount, i.text) : add(s.date, '70001', '1200', s.amount, i.text)
  }
  post(db, id, list.toSorted((a, b) => a.date.localeCompare(b.date)), { userId: clerk.userId })
}
