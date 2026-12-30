import { today, year } from '../../../core/dates.ts'
import { wornBy } from '../../../core/public/assets.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { demoEnd, demoIban, demoYear } from '../../demo.ts'
import { addFiscalYear, createClient } from '../clients/index.ts'
import { type Batch, commitBatch, savePartner } from '../ledger/service.ts'
import { townStaff } from '../payroll/townDemo.ts'
import { depreciate, saveAsset } from './assets.ts'
import { type Books, booksOf, configOf, fiscalYearOf, saveConfig } from './base.ts'
import { adopt, createBudget, saveLine } from './budget.ts'
import { carryForward, closeYear, saveOpening, saveText } from './closing.ts'
import { bodies, shareList } from './demoBodies.ts'
import { assetList, openingList, planList, productList, rateList, supplierList, tariffList, yearTexts } from './demoData.ts'
import { day, finishYear, invest, levies, levyRun, runYear, type Town } from './demoYear.ts'
import { businesses, closeTaxes, taxes } from './demoTax.ts'
import { saveRate, saveTariff } from './levies.ts'
import { keepCenter, keepOfficer, saveProduct, setUp } from './setup.ts'

const people = [
  { email: 'voss@auenrode.example', name: 'Renate Voss', role: 'order' }, { email: 'thiele@auenrode.example', name: 'Ingo Thiele', role: null },
  { email: 'lange@auenrode.example', name: 'Petra Lange', role: 'cash' }, { email: 'franke@auenrode.example', name: 'Ole Franke', role: 'cash' },
] as const

/** Small municipality with last year closed and the current one in full swing. */
export async function demo(db: Db): Promise<void> {
  const y = demoYear()
  const end = demoEnd()
  const now = new Date().toISOString()
  const id = createClient(db, {
    number: 10020, name: 'Gemeinde Auenrode', legalForm: 'kommune', chart: 'skr03', profitMethod: 'bilanz', vatMethod: 'none', vatPeriod: 'none', state: 'NW', fiscalYearStart: `${y - 1}-01-01`, taxNumber: '303/5700/0016', taxOffice: '5303', street: 'Marktplatz 1', zip: '59999', city: 'Auenrode',
    email: 'rathaus@auenrode.example', phone: '02999 5550100', contact: 'Renate Voss', industry: 'Gemeinde mit 1.900 Einwohnern', bankName: 'Sparkasse Auental', iban: demoIban('41650001', 5550880), bic: 'WELADED1SOS', creditorId: 'DE98ZZZ09999999999', since: `${y - 1}-01-01`,
  })
  addFiscalYear(db, id, `${y}-01-01`)
  if (year(today()) === y) addFiscalYear(db, id, `${y + 1}-01-01`)
  setUp(db, getClient(db, id), 'NW')
  saveConfig(db, id, { ...configOf(getClient(db, id)), mayor: 'Bürgermeisterin Hilde Brockmann', treasurer: 'Kämmerin Renate Voss' })
  const hash = db.value<string>('SELECT passwordHash FROM users WHERE passwordHash IS NOT NULL LIMIT 1')
  const perms = JSON.stringify({ stammdaten: 'read', belege: 'write', rewe: 'write', bank: 'write', steuern: 'write', abschluss: 'write' })
  const [chief, clerk, cashA, cashB] = people.map((p) => {
    const userId = db.insert('users', { email: p.email, name: p.name, kind: 'client', role: 'client', passwordHash: hash, createdAt: now })
    db.insert('clientAccess', { userId, clientId: id, perms })
    if (p.role) keepOfficer(db, id, userId, p.role, null)
    return userId
  }) as [number, number, number, number]
  // The two people of the firm who show the demo can try both sides.
  for (const [email, role] of [['demo@openkanzlei.example', 'order'], ['mehmet@openkanzlei.example', 'cash']] as const) {
    const userId = db.value<number>('SELECT id FROM users WHERE email = ?', [email])
    if (userId) keepOfficer(db, id, userId, role, null)
  }
  const wages = townStaff(db, getClient(db, id), y, clerk) ?? undefined
  const books = (userId: number): Books => booksOf(db, getClient(db, id), userId)
  const by = { chief: books(chief), clerk: books(clerk), cashA: books(cashA), cashB: books(cashB) }
  const town: Town = { db, by, y, end, partners: new Map(), wages }

  db.tx(() => {
    base(town)
    taxes(town)
    opening(town)
    budget(town, y - 1)
    budget(town, y)
    levies(town)
    levyRun(town, 'annual', y - 1, `${y - 1}-01-13`)
    runYear(town, y - 1)
    depreciate(by.clerk, `${y - 1}-12`)
    closeTaxes(by.clerk, y - 1)
  })
  await day(town, `${y - 1}-12-31`)
  db.tx(() => {
    for (const batch of db.all<Batch>("SELECT * FROM batches WHERE clientId = ? AND status = 'open' ORDER BY start, id", [id])) commitBatch(db, id, batch.id, chief)
    for (const t of yearTexts) saveText(by.chief, fiscalYearOf(by.chief, y + t.year)!, t.key, t.text)
    closeYear(by.chief, fiscalYearOf(by.chief, y - 1)!)
    levyRun(town, 'annual', y, `${y}-01-12`)
    invest(town)
    runYear(town, y)
  })
  await finishYear(town)
  businesses(town, getClient(db, id))
  db.tx(() => bodies(town))
  if (year(today()) === y) {
    carryForward(by.chief, fiscalYearOf(by.chief, y)!)
    createBudget(by.clerk, y + 1, { copy: true })
  }
}

function base(t: Town): void {
  const { clerk } = t.by
  for (const [nr, name, responsible, goal] of productList) saveProduct(clerk, { nr, name, responsible, goal: goal || null })
  for (const [nr, name, product, start, total] of [['S1', 'Ausbau Bachstraße', '541', t.y, 72_000_000], ['F1', 'Fahrzeuge und Geräte Bauhof', '541', t.y, 6_500_000]] as const) {
    t.db.insert('publicMeasures', { clientId: clerk.clientId, nr, name, product, start, end: start + (nr === 'S1' ? 1 : 0), total })
    keepCenter(clerk, 2, nr, name)
  }
  for (const x of tariffList) saveTariff(clerk, x)
  for (const [key, k, value] of rateList) saveRate(clerk, { key, validFrom: `${t.y - 1 + k}-01-01`, value, law: key.startsWith('tarif:') ? null : 'Hebesatzsatzung' })
  for (const s of supplierList) t.partners.set(s.key, savePartner(t.db, clerk.client, { kind: 'supplier', name: s.name, street: s.street, zip: s.zip, city: s.city, iban: demoIban('41650001', s.iban) }))
  t.db.insert('publicPools', { clientId: clerk.clientId, name: 'Grundschule', products: '["211"]', accounts: '["52","54"]', income: false })
  t.db.insert('publicPools', { clientId: clerk.clientId, name: 'Personal', products: '[]', accounts: '["50"]', income: false })
}

function opening(t: Town): void {
  const { clerk } = t.by
  const eve = `${t.y - 2}-12-31`
  const balances: Record<string, number> = { ...openingList, ...shareList }
  const add = (account: string, amount: number) => (balances[account] = (balances[account] ?? 0) + amount)
  for (const a of assetList) {
    const id = saveAsset(clerk, { name: a.name, account: a.account, product: a.product, lifeKey: a.life, acquired: a.start, start: a.start, cost: a.cost, months: a.years && a.years * 12, lifeReason: null, location: a.location, note: null, orderId: null })
    add(a.account, a.cost - wornBy({ cost: a.cost, start: a.start, months: a.years && a.years * 12 }, eve))
    if (!a.grant) continue
    t.db.insert('publicGrants', { clientId: clerk.clientId, assetId: id, ...a.grant, start: a.start })
    add(a.grant.account, wornBy({ cost: a.grant.amount, start: a.start, months: a.years! * 12 }, eve) - a.grant.amount)
  }
  add('2011', -Object.values(balances).reduce((n, x) => n + x, 0))
  saveOpening(clerk, fiscalYearOf(clerk, t.y - 1)!, Object.entries(balances).map(([account, amount]) => ({ account, amount })))
}

function budget(t: Town, y: number): void {
  const { clerk, chief } = t.by
  const id = createBudget(clerk, y)
  const none = { measure: '', commit1: 0, commit2: 0, commit3: 0, note: null }
  const grow = (n: number, k: number) => Math.round(n * 1.02 ** k) * 100
  const k = y - t.y + 1
  for (const [product, account, amount] of planList) saveLine(clerk, { ...none, budgetId: id, product, account, amount: grow(amount, k), plan1: grow(amount, k + 1), plan2: grow(amount, k + 2), plan3: grow(amount, k + 3) })
  if (y === t.y) {
    const line = { ...none, budgetId: id, plan1: 0, plan2: 0, plan3: 0 }
    saveLine(clerk, { ...line, product: '541', account: '7852', measure: 'S1', amount: 42_000_000, plan1: 30_000_000, commit1: 30_000_000, note: 'Zwei Bauabschnitte' })
    saveLine(clerk, { ...line, product: '541', account: '6811', measure: 'S1', amount: 14_000_000, plan1: 10_000_000 })
    saveLine(clerk, { ...line, product: '541', account: '7831', measure: 'F1', amount: 6_500_000 })
    saveLine(clerk, { ...line, product: '612', account: '6927', amount: 25_000_000, plan1: 15_000_000 })
  }
  t.db.update('publicBudgets', id, { liquidityLimit: 40_000_000, report: `Der Haushalt ${y} ist ausgeglichen. Größter Posten sind die Gewerbesteuer auf der einen und die Kreisumlage auf der anderen Seite.${y === t.y ? '\n\nDie Gemeinde baut die Bachstraße in zwei Abschnitten aus. Das Land fördert den ersten Abschnitt mit 140.000 Euro.' : ''}` })
  adopt(chief, id, { adoptedOn: `${y - 1}-12-11` })
  t.db.update('publicBudgets', id, { status: 'published', notifiedOn: `${y - 1}-12-12`, publishedOn: `${y - 1}-12-29` })
}
