import type { TemplateData } from '../../../core/costing/babTemplate.ts'
import type { PriceInput } from '../../../core/costing/overhead.ts'
import { addMonths, endOfMonth } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'
import { demoClient, demoEnd, demoYear, random } from '../../demo.ts'
import type { Client } from '../../module.ts'
import { fiscalYearAt, saveClientSetting } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { type Batch, commitBatch } from '../ledger/service.ts'
import { executeRuns } from './allocation.ts'
import { type Share, store } from './assignments.ts'
import { bab } from './bab.ts'
import { planFromLastYear } from './centers.ts'
import { seedGroup } from './demoGroup.ts'
import { postImputed } from './imputed.ts'
import { costSettings } from './lines.ts'
import { newPlan } from './planBase.ts'
import { createPlan } from './planning.ts'

/** Last month that is over; everything monthly is done up to there. */
const lastDone = () => (demoEnd() === endOfMonth(demoEnd()) ? demoEnd() : addMonths(`${demoEnd().slice(0, 7)}-01`, -1)).slice(0, 7)

export function demo(db: Db): void {
  db.tx(() => {
    const brandt = demoClient(db, 'brandt')
    const chief = db.value<number>("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
    seedCosts(db, brandt, chief)
    seedTemplate(db, brandt, chief)
    seedPlans(db, brandt, demoClient(db, 'nordlicht'), chief)
    seedGroup(db, brandt, chief)
  })
}

function seedCosts(db: Db, c: Client, userId: number | null) {
  const y = demoYear()
  const r = random(71)
  const partner = (account: string) => db.value<number>('SELECT id FROM partners WHERE clientId = ? AND account = ?', [c.id, account])
  const center = (dimension: 1 | 2, nr: string, name: string, info: Record<string, string | number | null>) => {
    db.run('INSERT INTO costCenters (clientId, dimension, nr, name) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING', [c.id, dimension, nr, name])
    db.insert('costCenterInfo', { clientId: c.id, dimension, nr, ...info })
  }
  center(1, '050', 'Gebäude', { area: 'general', type: 'Hilfskostenstelle', responsible: 'Jonas Brandt' })
  center(1, '060', 'Fuhrpark', { area: 'general', type: 'Hilfskostenstelle', responsible: 'Emre Yildiz', space: 40 })
  center(1, '100', 'Werkstatt', { area: 'production', type: 'Hauptkostenstelle', responsible: 'Katrin Vogel', space: 620, staff: 3, groupName: 'Fertigung' })
  center(1, '200', 'Montage', { area: 'production', type: 'Hauptkostenstelle', responsible: 'Emre Yildiz', space: 80, staff: 2, groupName: 'Fertigung' })
  center(1, '300', 'Verwaltung', { area: 'admin', type: 'Hauptkostenstelle', responsible: 'Jonas Brandt', space: 95, staff: 1 })
  center(1, '400', 'Vertrieb', { area: 'sales', type: 'Hauptkostenstelle', responsible: 'Jonas Brandt', space: 25, staff: 0.5 })
  const jobs = [
    ['P-101', 'Hotel Goldener Adler, Zimmer', '10001', 96_000, 82_000, 'laufend'], ['P-102', 'Wohnbau Hohenlohe, Innentüren', '10003', 128_000, 108_000, 'laufend'],
    ['P-103', 'Rathaus Rosengarten, Treppe', '10004', 112_000, 94_000, 'abgeschlossen'], ['P-104', 'Möbelhaus Dietrich, Tischserie', '10005', 94_000, 84_000, 'laufend'], ['P-900', 'Kleinaufträge', null, 190_000, 172_000, 'laufend'],
  ] as const
  for (const [nr, name, account, planRevenue, planCost, status] of jobs) {
    center(2, nr, name, { type: 'Projekt', partnerId: account && partner(account), planRevenue: planRevenue * 100, planCost: planCost * 100, status, start: `${y}-01-05`, end: status === 'abgeschlossen' ? `${y}-09-30` : null, groupName: nr === 'P-900' ? 'Sonstiges' : 'Projekte' })
  }

  const key = (name: string, kind: string, shares: Record<string, number>, unit: string | null = null) => db.insert('costKeys', { clientId: c.id, name, kind, unit, shares: JSON.stringify(shares) })
  const space = key('Fläche', 'space', {})
  const distance = key('Gefahrene Kilometer', 'quantity', { 100: 4_200, 200: 21_500, 300: 1_100, 400: 6_400 }, 'km')
  const people = key('Arbeitszeit', 'fixed', { 100: 48, 200: 30, 300: 14, 400: 8 }, null)
  db.insert('costAllocations', { clientId: c.id, position: 1, name: 'Umlage Gebäude', sender: '050', method: 'step', keyId: space })
  db.insert('costAllocations', { clientId: c.id, position: 2, name: 'Umlage Fuhrpark', sender: '060', method: 'step', keyId: distance })

  // Locked entries get their new keys beside the ledger.
  const chart = getChart(db, c)
  const centers: Record<string, string> = { '4210': '050', '4240': '050', '4530': '060', '4570': '060', '4600': '400', '4650': '400' }
  for (const [account, cost1] of Object.entries(centers)) db.insert('costRules', { clientId: c.id, account, cost1 })
  const units = [['P-101', 16], ['P-102', 22], ['P-103', 18], ['P-104', 16], ['P-900', 28]] as const
  const wages: Share[] = [['100', 48], ['200', 30], ['300', 14], ['400', 8]].flatMap(([cost1, weight]): Share[] => (Number(cost1) < 300 ? units.map(([cost2, part]) => ({ cost1: String(cost1), cost2, share: (Number(weight) * part) / 100 })) : [{ cost1: String(cost1), cost2: null, share: Number(weight) }]))
  const centersOnly: Share[] = [['100', 48], ['200', 30], ['300', 14], ['400', 8]].map(([cost1, share]) => ({ cost1: String(cost1), cost2: null, share: Number(share) }))
  const office: Share[] = [{ cost1: '300', cost2: null, share: 70 }, { cost1: '400', cost2: null, share: 30 }]
  const direct = new Set(costSettings(c).wages)
  const rules = new Set<string>()
  const seen = new Set<number>()
  for (const p of db.all<{ entryId: number; account: string; cost1: string | null; partner: string; year: number }>(
    "SELECT p.entryId, p.account, p.cost1, CASE WHEN e.account IN (SELECT account FROM partners WHERE clientId = e.clientId) THEN e.account ELSE e.contra END AS partner, f.start >= ? AS year FROM postings p JOIN entries e ON e.id = p.entryId JOIN fiscalYears f ON f.id = p.fiscalYearId WHERE p.clientId = ? AND p.phase <> 'open' AND p.cost2 IS NULL ORDER BY p.entryId", [`${y}-01-01`, c.id])) {
    const row = chart.get(p.account)?.bwa
    if (!row || seen.has(p.entryId)) continue
    seen.add(p.entryId)
    const unit = p.year ? (jobs.find((j) => j[2] === p.partner)?.[0] ?? 'P-900') : null
    if (row === 'personal') {
      // Hours are written down per order, the social cost reaches the orders by the rates.
      const director = /Geschäftsführer/.test(chart.get(p.account)!.name)
      if (!p.cost1 && !director) rules.add(p.account)
      store(db, c.id, p.entryId, director ? office : p.year && direct.has(p.account) ? wages : centersOnly, 'manual', userId)
    } else if (centers[p.account]) store(db, c.id, p.entryId, [{ cost1: centers[p.account]!, cost2: null, share: 1 }], 'manual', userId)
    else if (unit && row === 'umsatz') store(db, c.id, p.entryId, [{ cost1: p.cost1, cost2: unit, share: 1 }], 'manual', userId)
    else if (unit && row === 'material' && r.next() < 0.93) store(db, c.id, p.entryId, [{ cost1: p.cost1, cost2: r.pick(['P-101', 'P-102', 'P-102', 'P-103', 'P-104', 'P-900', 'P-900']), share: 1 }], 'manual', userId)
  }
  for (const account of rules) db.run('INSERT INTO costRules (clientId, account, keyId) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [c.id, account, people])

  db.insert('imputedCosts', { clientId: c.id, kind: 'depreciation', name: 'Maschinenpark', base: 26_400_000, years: 10, cost1: '100', start: `${y}-01` })
  db.insert('imputedCosts', { clientId: c.id, kind: 'depreciation', name: 'Fahrzeuge', base: 7_800_000, years: 6, cost1: '060', start: `${y}-01` })
  db.insert('imputedCosts', { clientId: c.id, kind: 'interest', name: 'Betriebskapital', base: 16_500_000, rate: 5, cost1: '300', start: `${y}-01` })
  const last = lastDone()
  if (last < `${y}-01`) return
  postImputed(db, c, `${y}-01`, last, userId)
  for (const batch of db.all<Batch>("SELECT * FROM batches WHERE clientId = ? AND name LIKE 'Kalkulatorische Kosten%' AND status = 'open' AND start < ? ORDER BY start", [c.id, `${last}-01`])) commitBatch(db, c.id, batch.id, userId)
  executeRuns(db, c, `${y}-01`, last, userId)
  const fy = fiscalYearAt(db, c.id, `${y}-01-01`)!
  planFromLastYear(db, c, fy, 1, 3)
  const { rates } = bab(db, c, fy, fy.start, endOfMonth(`${last}-01`))
  const rate = (n: number | null) => Math.round((n ?? 0) * 10) / 10
  saveClientSetting(db, c.id, 'costing', { ...costSettings(c), rates: { material: rate(rates.material), production: rate(rates.production), admin: rate(rates.admin), sales: rate(rates.sales) } })
  const table: PriceInput = {
    material: [{ text: 'Eiche massiv, 26 mm', quantity: 2.4, price: 9_800 }, { text: 'Gestell Stahl', quantity: 1, price: 18_500 }, { text: 'Hartwachsöl', quantity: 0.4, price: 3_200 }],
    wages: [{ text: 'Zuschnitt und Verleimen', hours: 3.5, rate: 3_100 }, { text: 'Oberfläche', hours: 2, rate: 2_800 }, { text: 'Lieferung', hours: 1.5, rate: 2_800 }],
    materialRate: rate(rates.material), productionRate: rate(rates.production), specialProduction: 0, adminRate: rate(rates.admin), salesRate: rate(rates.sales), specialSales: 2_500, profit: 12, cashDiscount: 2, commission: 0, discount: 5, vat: 19,
  }
  db.insert('priceCalculations', { clientId: c.id, name: 'Esstisch Eiche 200 × 100 cm', data: JSON.stringify(table), updatedAt: new Date().toISOString(), updatedBy: userId })
}

/** The sheet as the workshop reads it: office and sales together, and what an hour on the machines costs. */
function seedTemplate(db: Db, c: Client, userId: number | null) {
  const hours = db.insert('costKeys', { clientId: c.id, name: 'Maschinenstunden', kind: 'quantity', unit: 'h', shares: JSON.stringify({ 100: 118 }) })
  const key = (name: string) => db.value<number>('SELECT id FROM costKeys WHERE clientId = ? AND name = ?', [c.id, name])!
  const row = (id: string, label: string, bwa: string[], accounts: string[] = []) => ({ id, label, kind: 'cost' as const, bwa, accounts })
  const total = (id: string, label: string) => ({ id, label, kind: 'sum' as const, bwa: [], accounts: [] })
  const data: TemplateData = {
    rows: [
      row('r1', 'Löhne und Gehälter', [], ['4100-4129']), row('r2', 'Sozialabgaben und übriges Personal', ['personal']), total('r3', 'Personal'),
      row('r4', 'Räume und Energie', ['raum']), row('r5', 'Fahrzeuge', ['kfz']), row('r6', 'Maschinen und Reparaturen', ['abschreibung', 'reparatur']), total('r7', 'Betrieb'),
      row('r8', 'Werbung, Reisen, Versand', ['werbung_reise', 'warenabgabe']), row('r9', 'Verwaltung', ['versicherung', 'besondere', 'sonstige', 'betr_steuern']),
    ],
    columns: [
      { id: 'c1', label: 'Gebäude', centers: ['050'] }, { id: 'c2', label: 'Fuhrpark', centers: ['060'] }, { id: 'c3', label: 'Werkstatt', centers: ['100'] }, { id: 'c4', label: 'Montage', centers: ['200'] }, { id: 'c5', label: 'Büro und Vertrieb', centers: ['300', '400'] },
    ],
    allocation: { source: 'own', steps: [{ name: 'Gebäude nach Fläche', column: 'c1', keyId: key('Fläche'), percent: null }, { name: 'Fuhrpark nach Kilometern', column: 'c2', keyId: key('Gefahrene Kilometer'), percent: null }] },
    rates: [
      { id: 's1', label: 'Fertigung', columns: ['c3', 'c4'], base: 'wages', keyId: null, perMonth: false, use: 'production' },
      { id: 's2', label: 'Maschinenstunde', columns: ['c3'], base: 'key', keyId: hours, perMonth: true, use: null },
      { id: 's3', label: 'Büro und Vertrieb', columns: ['c5'], base: 'productionCost', keyId: null, perMonth: false, use: null },
    ],
  }
  db.insert('babTemplates', { clientId: c.id, name: 'Werkstattbogen', data: JSON.stringify(data), updatedAt: new Date().toISOString(), updatedBy: userId })
}

function seedPlans(db: Db, brandt: Client, nordlicht: Client, userId: number | null) {
  const y = demoYear()
  const fy = fiscalYearAt(db, brandt.id, `${y}-01-01`)!
  const plan = newPlan(db, brandt, fy, 3)
  const loan = plan.opening.loans
  Object.assign(plan.rows, { umsatz: { method: 'percent', percent: 6 }, material: { method: 'share', share: 35 }, personal: { method: 'percent', percent: 3 }, zinsaufwand: { method: 'lists' }, werbung_reise: { method: 'year', year: 560_000, spread: 'even' } })
  plan.staff = [{ name: 'Geselle Montage', count: 1, pay: 310_000, from: `${y + 1}-03`, to: null, extra: 0.5, raise: 0, raiseFrom: null }]
  plan.investments = [{ name: 'CNC-Bearbeitungszentrum', amount: 8_500_000, month: `${y + 1}-04`, years: 8 }]
  plan.loans = [
    ...(loan > 0 ? [{ name: 'Darlehen VR Bank', amount: loan, rate: 4.5, kind: 'linear' as const, months: Math.max(12, Math.round(loan / 150_000)), grace: 0, start: `${y}-01`, existing: true }] : []),
    { name: 'Investitionskredit CNC', amount: 7_000_000, rate: 4.6, kind: 'annuity', months: 84, grace: 6, start: `${y + 1}-04`, existing: false },
  ]
  Object.assign(plan.params, { creditLine: 4_000_000, overdraftRate: 9.5, taxPrepayment: 650_000, growthRevenue: 4, growthCosts: 2.5 })
  const id = createPlan(db, brandt.id, fy.id, `Planung ${y} bis ${y + 2}`, plan, userId)
  db.update('businessPlans', id, { note: 'Der Umsatz wächst durch zwei Rahmenverträge mit Wohnbau Hohenlohe und dem Möbelhaus Dietrich. Das neue Bearbeitungszentrum ersetzt Fremdleistungen und wird zu gut 80 % über einen Kredit bezahlt.' })
  saveClientSetting(db, brandt.id, 'liquidity', { creditLine: 4_000_000, minimum: 1_500_000, delay: 5, discount: true, plan: true })
  const item = (name: string, amount: number, kind: string, date: string, repeat: string) => db.insert('liquidityItems', { clientId: brandt.id, name, amount: amount * 100, kind, date, repeat })
  item('Gewerbesteuer-Vorauszahlung', -3_150, 'tax', `${y}-02-15`, 'quarter')
  item('Berufsgenossenschaft', -2_480, 'payroll', `${y + 1}-02-15`, 'year')
  item('Wartung Absauganlage', -1_190, 'cost', `${y + 1}-01-20`, 'none')

  const year = fiscalYearAt(db, nordlicht.id, `${y}-01-01`)!
  const software = newPlan(db, nordlicht, year, 2)
  Object.assign(software.rows, { umsatz: { method: 'percent', percent: 8 }, personal: { method: 'lists' } })
  software.staff = [{ name: 'Entwicklung', count: 2, pay: 520_000, from: null, to: null, extra: 0, raise: 3, raiseFrom: `${y}-07` }, { name: 'Büro und Support', count: 0.5, pay: 260_000, from: null, to: null, extra: 0, raise: 0, raiseFrom: null }]
  createPlan(db, nordlicht.id, year.id, `Planung ${y}`, software, userId)
}
