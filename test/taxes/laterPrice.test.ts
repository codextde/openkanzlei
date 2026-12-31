import { beforeAll, describe, expect, test } from 'bun:test'
import { type EstYear, tariffTax } from '../../src/core/tax/est.ts'
import type { Client } from '../../src/server/module.ts'
import { saveAssessment } from '../../src/server/modules/taxes/assessments.ts'
import { ensureReturn } from '../../src/server/modules/taxes/returns.ts'
import { estOutcome, estSuggestions } from '../../src/server/modules/taxes/est.ts'
import { usufructOf } from '../../src/server/modules/taxes/estAnnexes.ts'
import { estFormFor } from '../../src/server/modules/taxes/forms/est.ts'
import { aroundOf, type Data, findGroup, Reader, type Values } from '../../src/server/modules/taxes/forms/types.ts'
import { hintsFor } from '../../src/server/modules/taxes/hints.ts'
import { annexes, entriesCsv } from '../../src/server/modules/taxes/entries.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let household: Client
beforeAll(async () => {
  w = await world()
  household = testClient(w.db, { name: 'Muster, Eva', legalForm: 'privat' })
})
const e = (euro: number) => Math.round(euro * 100)
const eva = { 'person:A': [{ id: '1', values: { firstName: 'Eva', birthDate: '1970-03-04' } }] }
const list = (...values: Values[]) => values.map((v, i) => ({ id: `x${i + 1}`, values: v }))
const readerOf = (data: Data, year: number, client = household) => new Reader(estFormFor(data), { ...eva, ...data }, estSuggestions(w.db, client, year, { ...eva, ...data }))
const est = (data: Data, year: EstYear = 2027) => estOutcome(readerOf(data, year), household, year).results[0]!
const step = (data: Data, law: string, year?: EstYear) => est(data, year).steps.find((s) => s.law.startsWith(law))?.amount
const texts = (data: Data, year = 2027) => hintsFor(w.db, { kind: 'est', year, form: null }, household, readerOf(data, year), null, null).map((h) => h.text).join('\n')

describe('§ 16 Abs. 2 Satz 4 EStG: Kaufpreisteile, die von einer Bedingung abhängen', () => {
  const firm = (extra: Values = {}) => list({ name: 'Tischlerei', kind: 'trade', saleGain: e(130_000), saleAllowance: true, saleTariff: 'fifth', ...extra })
  const part = (values: Values) => ({ what: 'Gewinn 2028', sale: 'business/x1', ...values })

  test('ein eingetretener Teil zählt im Jahr des Verkaufs und kürzt den Freibetrag nach Abs. 4', () => {
    // 130,000 alone: the full 45,000. With 20,000 more: 45,000 - (150,000 - 136,000) = 31,000
    expect(step({ 'business:A': firm() }, '§ 16 Abs. 4')).toBe(-e(45_000))
    const data = { 'business:A': firm(), 'laterPrice:A': list(part({ met: '2029-03-15', amount: e(20_000) })) }
    expect(step(data, '§ 16 Abs. 1, 2')).toBe(e(150_000))
    expect(step(data, '§ 16 Abs. 2 Satz 4')).toBe(e(20_000))
    expect(step(data, '§ 16 Abs. 4')).toBe(-e(31_000))
    expect(est(data).totalIncome).toBe(e(119_000))
  })
  test('§ 34 Abs. 1 EStG gilt auch für den späteren Teil', () => {
    const data = { 'business:A': firm(), 'laterPrice:A': list(part({ met: '2029-03-15', amount: e(20_000) })) }
    // Nothing else: five times the tax on a fifth of 119,000 - 36 (§ 34 Abs. 1 Satz 3 EStG)
    expect(est(data).tariffTax).toBe(5 * tariffTax(e(118_964 / 5), 2027))
  })
  test('§ 34 Abs. 3 EStG: 56 % des Durchschnittssatzes auf den ganzen Gewinn', () => {
    const reduced = firm({ saleAllowance: false, saleTariff: 'reduced', saleGain: e(500_000) })
    const plain = est({ 'business:A': reduced })
    const later = est({ 'business:A': reduced, 'laterPrice:A': list(part({ met: '2028-05-02', amount: e(100_000) })) })
    expect(later.totalIncome - plain.totalIncome).toBe(e(100_000))
    const taxable = 600_000 - 36
    const rate = Math.floor((Math.floor((tariffTax(e(taxable), 2027) / 100 / taxable) * 1e6) * 56) / 100)
    expect(later.tariffTax).toBe(Math.floor((taxable * rate) / 1e6) * 100)
  })
  test('solange die Bedingung offen ist, zählt nichts; der Hinweis nennt, was dann geschieht', () => {
    const data = { 'business:A': firm(), 'laterPrice:A': list(part({ most: e(20_000) })) }
    expect(est(data).totalIncome).toBe(e(130_000 - 45_000))
    expect(texts(data)).toContain('Gewinn 2028')
    expect(texts(data)).toContain('§ 175 Abs. 1 Satz 1 Nr. 2 AO')
  })
  test('zwei Teile, zwei Betriebe: jeder Teil gehört zu seinem Verkauf', () => {
    const data = {
      'business:A': list({ name: 'Eins', saleGain: e(100_000), saleTariff: 'fifth' }, { name: 'Zwei', saleGain: e(50_000), saleTariff: 'none' }),
      'laterPrice:A': list(part({ sale: 'business/x2', met: '2028-04-01', amount: e(7_000) }), part({ what: 'Gewinn 2029', sale: 'business/x1', met: '2029-04-01', amount: e(9_000) })),
    }
    expect(est(data).steps.filter((s) => s.law === '§ 16 Abs. 1, 2 EStG').map((s) => s.amount)).toEqual([e(109_000), e(57_000)])
  })
  test('Verkauf zum Buchwert: Freibetrag und ermäßigter Satz lassen sich wählen, sobald ein Teil dazugehört', () => {
    // Aged 62: other profit 60,000 and later 60,000, of which 45,000 are free
    const older = { 'person:A': [{ id: '1', values: { firstName: 'Ali', birthDate: '1965-03-04' } }] }
    const shop = { name: 'Laden', kind: 'trade', profit: e(60_000) }
    const later = { 'laterPrice:A': list({ what: 'Umsatz', sale: 'business/x1', met: '2028-05-01', amount: e(60_000) }) }
    const tax = (values: Values) => est({ ...older, 'business:A': list({ ...shop, ...values }), ...later }).incomeTax
    expect([tax({}), tax({ saleAllowance: true })]).toEqual([e(38_569), e(20_079)])
    const form = estFormFor({})
    const shown = (group: string, data: Data) => {
      const r = readerOf(data, 2027)
      const entry = r.list(group, 'A')[0]!
      const around = aroundOf(form, r.data, 2027, entry.key, entry.id, r.at)
      return findGroup(form, group)!.fields.filter((f) => ['saleAllowance', 'saleTariff', 'gainShares', 'gainFunds'].includes(f.id) && f.when!(entry.item.values, around)).map((f) => f.id)
    }
    const all = ['saleAllowance', 'saleTariff', 'gainShares', 'gainFunds']
    expect(shown('business', { 'business:A': list(shop) })).toEqual([])
    expect(shown('business', { 'business:A': list({ ...shop, saleGain: e(1) }) })).toEqual(all)
    expect(shown('business', { 'business:A': list(shop), ...later })).toEqual(all)
    expect(shown('farm', { 'farm:A': list({ name: 'Hof' }), 'laterPrice:A': list({ sale: 'farm/x1' }) })).toEqual(all)
    // The part of somebody else's sale
    expect(shown('business', { 'business:A': list(shop, { name: 'Zwei' }), 'laterPrice:A': list({ sale: 'business/x2' }) })).toEqual([])
    // What was chosen there is part of the printed annex too
    expect(entriesCsv(annexes(readerOf({ 'business:A': list({ ...shop, saleAllowance: true }), ...later }, 2027), 2027))).toContain('Freibetrag nutzen')
  })
  test('die Anlage folgt dem Verkauf und nennt den ganzen Gewinn', () => {
    const rows = (data: Data) => entriesCsv(annexes(readerOf(data, 2027), 2027)).replaceAll('"', '').split('\n')
    const practice = rows({ 'business:A': list({ name: 'Praxis', kind: 'free', saleGain: e(130_000) }), 'laterPrice:A': list({ what: 'Umsatz', sale: 'business/x1', met: '2028-05-01', amount: e(20_000) }) })
    expect(practice.filter((x) => x.includes('150000,00') || x.includes('150.000,00')).map((x) => x.split(';')[0])).toEqual(['Anlage S'])
    expect(practice.filter((x) => x.startsWith('Anlage G'))).toEqual([])
    const farm = rows({ 'farm:A': list({ name: 'Hof', method: 'books', saleGain: e(100_000) }), 'laterPrice:A': list({ what: 'Baurecht', met: '2028-04-01', amount: e(10_000) }) })
    expect(farm.filter((x) => x.includes('110.000,00') || x.includes('110000,00')).map((x) => x.split(';')[0])).toEqual([expect.stringContaining('Anlage L')])
    expect(farm.filter((x) => x.startsWith('Anlage G'))).toEqual([])
    const shares = rows({ 'shares17:A': list({ company: 'Muster GmbH', gain: e(40_000), share: 100 }), 'laterPrice:A': list({ what: 'Umsatz', met: '2028-04-01', amount: e(30_000) }) })
    expect(shares.filter((x) => x.includes('70.000,00') || x.includes('70000,00')).map((x) => x.split(';')[0])).toEqual(['Anlage G'])
  })
  test('ohne Angabe des Verkaufs gilt der einzige in der Erklärung', () => {
    const data = { 'business:A': firm(), 'laterPrice:A': list({ what: 'Umsatz', met: '2028-04-01', amount: e(1_000) }) }
    expect(step(data, '§ 16 Abs. 1, 2')).toBe(e(131_000))
  })
  test('§ 14, § 18 Abs. 3 EStG verweisen auf § 16: auch Hof und Praxis', () => {
    const farm = { 'farm:A': list({ name: 'Hof', method: 'books', saleGain: e(100_000), saleTariff: 'fifth' }), 'laterPrice:A': list({ what: 'Baurecht', sale: 'farm/x1', met: '2028-04-01', amount: e(10_000) }) }
    expect(step(farm, '§ 16 Abs. 1, 2')).toBe(e(110_000))
    const practice = { 'business:A': list({ name: 'Praxis', kind: 'free', saleGain: e(100_000) }), 'laterPrice:A': list(part({ met: '2028-04-01', amount: e(10_000) })) }
    expect(step(practice, '§ 16 Abs. 1, 2')).toBe(e(110_000))
  })
  test('§ 52 Abs. 25a EStG: Verkäufe bis 31.12.2026 bleiben, wie sie waren', () => {
    const data = { 'business:A': firm(), 'laterPrice:A': list(part({ met: '2027-03-15', amount: e(20_000) })) }
    expect(est(data, 2026).totalIncome).toBe(e(130_000 - 45_000))
    expect(texts(data, 2026)).toContain('IV R 9/21')
    // 2027 does not ask for it, so its section says where the older ones go
    expect(findGroup(estFormFor({}), 'laterPrice')!.hint).toContain('bis 2026')
  })
})

describe('§ 17 Abs. 2 Satz 7 EStG: dasselbe beim Verkauf von Anteilen', () => {
  const shares = list({ company: 'Muster GmbH', gain: e(40_000), share: 100 })
  test('60 % des ganzen Gewinns, und der Freibetrag schmilzt mit', () => {
    expect(step({ 'shares17:A': shares }, '§ 17 Abs. 3')).toBe(-e(9_060))
    const data = { 'shares17:A': shares, 'laterPrice:A': list({ what: 'Umsatz 2028', sale: 'shares17/x1', met: '2029-02-01', amount: e(30_000) }) }
    // 60 % of 70,000 = 42,000; 9,060 - (42,000 - 36,100) = 3,160
    expect(step(data, '§ 17, § 3 Nr. 40')).toBe(e(42_000))
    expect(step(data, '§ 17 Abs. 2 Satz 7')).toBe(e(18_000))
    expect(step(data, '§ 17 Abs. 3')).toBe(-e(3_160))
    expect(est(data).totalIncome).toBe(e(38_840))
  })
})

describe('§ 34 Abs. 2 Nr. 1 EStG: teilweise steuerfreie Gewinne haben keinen ermäßigten Satz', () => {
  const firm = (extra: Values) => ({ 'business:A': list({ name: 'Tischlerei', kind: 'trade', profit: e(60_000), saleGain: e(100_000), saleTariff: 'fifth', ...extra }) })
  /** Tax with one fifth of `favoured`, everything else at the full rate. */
  const byHand = (favoured: number, year: EstYear) => {
    const rest = 160_000 - 36 - favoured
    return tariffTax(e(rest), year) + 5 * (tariffTax(e(rest + favoured / 5), year) - tariffTax(e(rest), year))
  }
  test('Fonds nach §§ 20, 49 InvStG erst ab 2027', () => {
    expect(est(firm({ gainFunds: e(30_000) }), 2026).tariffTax).toBe(byHand(100_000, 2026))
    expect(est(firm({ gainFunds: e(30_000) }), 2027).tariffTax).toBe(byHand(70_000, 2027))
  })
  test('Anteile nach § 3 Nr. 40 Buchst. b EStG schon immer', () => {
    expect(est(firm({ gainShares: e(30_000) }), 2025).tariffTax).toBe(byHand(70_000, 2025))
  })
  test('ohne Angabe ändert sich nichts', () => {
    for (const year of [2024, 2025, 2026, 2027] as const) expect(est(firm({}), year).tariffTax).toBe(byHand(100_000, year))
  })
  test('Beispiel H 16 (13) EStH „Teileinkünfteverfahren“: 118.000 €, davon 18.000 € aus Anteilen', () => {
    // 45,000 come off the 18,000 first and 27,000 off the 100,000: 73,000 are left, all of them at the reduced rate
    const result = est({ 'business:A': list({ name: 'Tischlerei', kind: 'trade', saleGain: e(118_000), gainShares: e(18_000), saleAllowance: true, saleTariff: 'reduced' }) }, 2025)
    expect(result.totalIncome).toBe(e(73_000))
    const taxable = 73_000 - 36
    const average = Math.floor((tariffTax(e(taxable), 2025) / 100 / taxable) * 1e6)
    const rate = Math.max(140_000, Math.floor((average * 56) / 100))
    expect(result.tariffTax).toBe(Math.floor((taxable * rate) / 1e6) * 100)
  })
  test('der Freibetrag nach § 16 Abs. 4 EStG geht zuerst vom nicht begünstigten Teil ab (BFH X R 61/08)', () => {
    // Allowance 45,000 on 100,000: of 55,000 taxable nothing is left of the 30,000 without the reduced rate
    const data = firm({ gainFunds: e(30_000), saleAllowance: true })
    const rest = 60_000 - 36
    expect(est(data).tariffTax).toBe(tariffTax(e(rest), 2027) + 5 * (tariffTax(e(rest + 11_000), 2027) - tariffTax(e(rest), 2027)))
  })
})

describe('§ 22 Nr. 6 EStG: Geld für die Aufgabe eines Nießbrauchs', () => {
  const paid = (values: Values) => ({ 'usufruct:A': list({ what: 'Muster GmbH', paid: '2027-05-03', amount: e(100_000), ...values }) })
  test('voll steuerpflichtig, soweit der Zahler Anschaffungskosten hat', () => {
    expect(step(paid({ kind: 'capital' }), '§ 22 Nr. 6')).toBe(e(100_000))
    expect(step(paid({ kind: 'business' }), '§ 22 Nr. 6')).toBe(e(100_000))
    expect(step(paid({ kind: 'business', costs: e(1_500) }), '§ 22 Nr. 6')).toBe(e(98_500))
  })
  test('zu 60 %, wo der Zahler nur 60 % der Anschaffungskosten abzieht (§ 3c Abs. 2 EStG)', () => {
    const result = est(paid({ kind: 'shares17' }))
    expect(result.steps.find((s) => s.law.startsWith('§ 22 Nr. 6'))!.amount).toBe(e(60_000))
    // No lump sum of § 9a, no reduced rate of § 34
    expect(result.totalIncome).toBe(e(60_000))
    expect(result.tariffTax).toBe(tariffTax(e(60_000 - 36), 2027))
  })
  test('private Immobilie: nicht nach Nr. 6, der Hinweis sagt, wohin', () => {
    expect(step(paid({ kind: 'property' }), '§ 22 Nr. 6')).toBeUndefined()
    expect(texts(paid({ kind: 'property' }))).toContain('§ 24 Nr. 1 Buchst. a EStG')
  })
  test('§ 52 Abs. 30 EStG: erst für Zahlungen ab 2027', () => {
    expect(est(paid({ kind: 'capital', paid: '2026-12-31' })).totalIncome).toBe(0)
    expect(est(paid({ kind: 'capital' }), 2026).totalIncome).toBe(0)
    expect(texts(paid({ kind: 'capital', paid: '2026-12-31' }))).toContain('31.12.2026')
  })
  test('§ 11 Abs. 1 EStG: es zählt das Jahr, in dem das Geld kommt', () => {
    const next = paid({ kind: 'capital', paid: '2028-05-01' })
    expect(est(next).incomeTax).toBe(0)
    expect(texts(next)).toContain('gehört in die Erklärung für 2028')
    expect(usufructOf(readerOf(next, 2028), 'A', 2028)).toBe(e(100_000))
    expect(est(paid({ kind: 'capital' })).incomeTax).toBe(e(30_849))
    expect(texts(paid({ kind: 'capital' }))).not.toContain('gehört in die Erklärung')
  })
})

test('ein offener Kaufpreisteil taucht in späteren Jahren wieder auf, bis er eingetragen ist', () => {
  const owner = testClient(w.db, { name: 'Nord, Ute', legalForm: 'privat' })
  const id = ensureReturn(w.db, owner, 2027, 'est')
  const store = (values: Values) => w.db.update('taxReturns', id, { data: JSON.stringify({ ...eva, 'business:A': list({ name: 'Praxis', saleGain: e(90_000) }), 'laterPrice:A': list({ what: 'Umsatz 2029', sale: 'business/x1', ...values }) }) })
  const later = () => hintsFor(w.db, { kind: 'est', year: 2029, form: null }, owner, readerOf({}, 2029, owner), null, null).map((h) => h.text).join('\n')
  store({ most: e(50_000) })
  expect(later()).toContain('Umsatz 2029')
  expect(later()).toContain('2027')
  store({ met: '2029-12-01', amount: e(50_000) })
  expect(later()).not.toContain('Umsatz 2029')
})

test('§ 233a Abs. 2a AO: Zinsen auf den späteren Teil laufen erst 15 Monate nach dem Jahr, in dem die Bedingung eintrat', async () => {
  const owner = testClient(w.db, { name: 'Süd, Olaf', legalForm: 'privat' })
  const id = ensureReturn(w.db, owner, 2027, 'est')
  const data = (part: Values) => ({ ...eva, 'business:A': list({ name: 'Praxis', kind: 'free', saleGain: e(200_000) }), 'laterPrice:A': list({ what: 'Umsatz 2029', sale: 'business/x1', ...part }) })
  const store = (part: Values) => w.db.update('taxReturns', id, { data: JSON.stringify(data(part)) })
  const save = (main: number, date: string, amends: number | null = null) => saveAssessment(w.db, owner, { kind: 'est', year: 2027, date, delivery: 'electronic', received: null, missingInstruction: false, lines: [], main, soli: 0, church: 0, credited: 0, interest: 0, provisional: null, reserved: false, basis: null, amends, documentId: null, note: null }, undefined, null)
  const interest = async (n: number) => (await w.call('taxes.assessment', { clientId: owner.id, id: n })).expectedInterest
  store({ most: e(50_000) })
  const before = est(data({ most: e(50_000) })).incomeTax
  const after = est(data({ met: '2029-11-30', amount: e(50_000) })).incomeTax
  const first = save(before, '2029-02-01')
  expect((await interest(first)).amount).toBe(0)
  store({ met: '2029-11-30', amount: e(50_000) })
  // From 1 April 2031 to 14 January 2032 nine full months at 0.30 % (§ 238 Abs. 1a Nr. 3 AO), not from 1 April 2029
  const second = save(after, '2032-01-10', first)
  expect(await interest(second)).toMatchObject({ amount: Math.floor((Math.floor((after - before) / 5_000) * 5_000 * 0.003 * 9) / 100) * 100, months: 9, start: '2031-04-01' })
  // A mistake of 10,000 corrected with it goes on from the regular start: 33 months
  const third = save(after + e(10_000), '2032-01-10', first)
  expect((await interest(third)).amount).toBe((await interest(second)).amount + e(10_000 * 0.003 * 33))
})

test('§ 233a Abs. 2a AO: eine Bedingung von vor dem ersten Bescheid zählt als neu, wenn er sie nicht enthielt', async () => {
  const owner = testClient(w.db, { name: 'West, Ada', legalForm: 'privat' })
  const id = ensureReturn(w.db, owner, 2027, 'est')
  const data = (part: Values) => ({ ...eva, 'business:A': list({ name: 'Praxis', kind: 'free', saleGain: e(200_000) }), 'laterPrice:A': list({ what: 'Umsatz 2028', sale: 'business/x1', ...part }) })
  const met = data({ met: '2028-06-30', amount: e(50_000) })
  w.db.update('taxReturns', id, { data: JSON.stringify(met) })
  const [without, withPart] = [est(data({ most: e(50_000) })).incomeTax, est(met).incomeTax]
  const save = (main: number, date: string, credited: number, amends: number | null = null) => saveAssessment(w.db, owner, { kind: 'est', year: 2027, date, delivery: 'electronic', received: null, missingInstruction: false, lines: [], main, soli: 0, church: 0, credited, interest: 0, provisional: null, reserved: false, basis: null, amends, documentId: null, note: null }, undefined, null)
  const interest = async (n: number) => (await w.call('taxes.assessment', { clientId: owner.id, id: n })).expectedInterest
  // The first notice does not know of it: nothing to pay, nothing to pay interest on
  const first = save(without, '2029-06-01', without)
  expect((await interest(first)).amount).toBe(0)
  expect(withPart - without).toBe(e(16_690))
  // The tax for it runs from 1 April 2030, two full months to 14 June 2030: 16,650 x 0.6 %, and not 14 months from 1 April 2029
  const second = save(withPart, '2030-06-10', 0, first)
  expect(await interest(second)).toMatchObject({ start: '2030-04-01', months: 2, amount: e(99) })
  // Known in the first notice: a later correction of 10,000 is an ordinary one, 14 months
  const known = save(withPart, '2029-02-01', 0)
  const fixed = save(withPart + e(10_000), '2030-06-10', 0, known)
  expect(await interest(fixed)).toMatchObject({ start: '2029-04-01', months: 14, amount: e(10_000 * 0.003 * 14) })
})
