import { beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { mapAccount } from '../../src/core/closing/ebilanz/mapping.ts'
import { type Taxonomy, type TaxonomyVersion, versionFor } from '../../src/core/closing/ebilanz/taxonomy.ts'
import { xml } from '../../src/core/xml.ts'
import { type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { ebilanzOf, fileEbilanz, instanceOf, saveMasterExtras, saveYearChoices, yearChoices, type YearChoices } from '../../src/server/modules/closing/ebilanz.ts'
import { saveShareholder, type ShareholderInput } from '../../src/server/modules/closing/shareholders.ts'
import { loadTaxonomy } from '../../src/server/modules/closing/taxonomy.ts'
import { filings } from '../../src/server/modules/elster/service.ts'
import { standardChart } from '../../src/server/modules/ledger/chart.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import type { Client } from '../../src/server/module.ts'
import { testClient, type World, world } from '../helpers.ts'

const folder = join(import.meta.dir, '../../src/data/ebilanz')
const missing = !existsSync(join(folder, 'taxonomy-6.10.json')) || !existsSync(join(folder, 'taxonomy-6.9.json'))
let w: World
let taxonomy: Taxonomy
beforeAll(async () => {
  w = await world()
  if (!missing) taxonomy = loadTaxonomy(w.db, '6.10')!
})

const address = { taxNumber: '192/5000/1265', state: 'NW', taxOffice: '5192', street: 'Musterstraße 1', zip: '40476', city: 'Düsseldorf' }
const person = (extra: Partial<ShareholderInput>): ShareholderInput => ({ name: 'Muster', firstName: 'Erika', role: 'shareholder', person: 'natural', manager: false, numerator: 1, denominator: 1, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: '12345678911', street: null, zip: null, city: null, since: null, until: null, ...extra })
const yearOf = (c: Client): FiscalYear => fiscalYears(w.db, c.id)[0]!
const choose = (c: Client, choices: Partial<YearChoices>) => saveYearChoices(w.db, yearOf(c), { ...yearChoices(w.db, yearOf(c)), ...choices })
/** With XBRL_OUT set, every tested instance is written there for a check with an XBRL processor. */
function report(c: Client, name: string) {
  const r = ebilanzOf(w.db, c, yearOf(c), taxonomy)
  const text = xml(instanceOf(r))
  if (process.env.XBRL_OUT) void Bun.write(join(process.env.XBRL_OUT, `${name}.xml`), text)
  return { ...r, text, errors: r.findings.filter((f) => f.level === 'error').map((f) => f.text), value: (id: string) => r.report.values.get(id) }
}

test('Taxonomie nach Wirtschaftsjahr und Sendetag', () => {
  const cases: [string, string, TaxonomyVersion][] = [['2025-01-01', '2026-12-01', '6.9'], ['2026-01-01', '2027-03-01', '6.9'], ['2026-01-01', '2027-06-01', '6.10'], ['2027-01-01', '2028-01-15', '6.10']]
  for (const [start, sent, version] of cases) expect(versionFor(start, sent)).toBe(version)
})

describe.skipIf(missing)('E-Bilanz, § 5b EStG', () => {
  test('jedes Konto beider Kontenrahmen findet eine Position, die es in der Taxonomie gibt und in die Summe eingeht', () => {
    for (const version of ['6.9', '6.10'] as const) {
      const positions = loadTaxonomy(w.db, version)!.positions.filter((p) => p.statement !== 'gcd')
      const byId = new Map(positions.map((p) => [p.id, p]))
      const sums = new Set(positions.filter((p) => p.calc && p.must).map((p) => p.parent))
      for (const chart of ['skr03', 'skr04'] as const) {
        for (const [form, group] of [['KSt', 'kapges'], ['PG', 'persges'], ['EU', 'einzel']] as const) {
          for (const account of standardChart(chart)) {
            const hgb = account.hgbLegal?.[group] ?? account.hgb
            if (!hgb) continue
            const element = mapAccount(account, hgb, form, version)?.element
            const p = element && byId.get(element)
            if (!p || !p.calc || sums.has(p.id) || p.format === 'UKV') throw new Error(`${version} ${chart} ${form} ${account.nr} ${account.name}: ${element}`)
          }
        }
      }
    }
  })

  test('Muster GmbH aus der Anleitung: Summen, Pflichtfelder, Kontennachweis', () => {
    const c = testClient(w.db, { chart: 'skr04', industry: 'Beratung', ...address })
    saveShareholder(w.db, c, person({}))
    post(w.db, c.id, [
      { date: '2026-01-01', amount: 30_000_00, side: 'S', account: '1800', contra: '9000', phase: 'open' },
      { date: '2026-01-01', amount: 25_000_00, side: 'H', account: '2900', contra: '9000', phase: 'open' },
      { date: '2026-01-01', amount: 5_000_00, side: 'H', account: '2970', contra: '9000', phase: 'open' },
      { date: '2026-06-01', amount: 11_900_00, side: 'S', account: '1200', contra: '4400', taxKey: '40' },
      { date: '2026-06-01', amount: 88_100_00, side: 'S', account: '1800', contra: '4400', taxKey: '40' },
      { date: '2026-07-01', amount: 80_000_00, side: 'H', account: '1800', contra: '6300', taxKey: '40' },
      { date: '2026-07-01', amount: 10_000_00, side: 'H', account: '3300', contra: '6300', taxKey: '40' },
      { date: '2026-12-31', amount: 1_500_00, side: 'S', account: '7600', contra: '3040', phase: 'close' },
      { date: '2026-12-31', amount: 1_500_00, side: 'S', account: '7610', contra: '3035', phase: 'close' },
    ])
    choose(c, { final: true })
    const r = report(c, 'gmbh')
    expect(r.errors).toEqual([])
    const example = {
      'bs.ass': 50_000_00, 'bs.ass.currAss.receiv.trade.other': 11_900_00, 'bs.ass.currAss.cashEquiv.bank': 38_100_00, 'bs.eqLiab.equity': 37_000_00, 'bs.eqLiab.equity.subscribed.corp': 25_000_00,
      'bs.eqLiab.equity.retainedEarnings': 5_000_00, 'bs.eqLiab.equity.netIncome': 7_000_00, 'bs.eqLiab.accruals.tax.gewst': 1_500_00, 'bs.eqLiab.accruals.tax.kst': 1_500_00, 'bs.eqLiab.liab.trade.genOther': 10_000_00,
      'is.netIncome': 7_000_00, 'is.netIncome.eat': 7_000_00, 'is.netIncome.regular.operatingTC': 10_000_00, 'is.netIncome.tax': 3_000_00,
      'is.netIncome.regular.operatingTC.grossTradingProfit.totalOutput.netSales.grossSales.generalRateVAT': 100_000_00, 'is.netIncome.regular.operatingTC.otherCost': 90_000_00,
      'BVV.profitLoss': 7_000_00, 'BVV.profitLoss.assetsCurrentYear': 37_000_00, 'BVV.profitLoss.assetsPreviousYear': 30_000_00,
    }
    for (const [id, amount] of Object.entries(example)) expect([id, r.value(id)]).toEqual([id, amount])
    expect(r.report.nil.has('bs.ass.fixAss.tan.machinery')).toBe(true)
    expect(r.text).toContain('<xbrli:identifier scheme="http://www.rzf-nrw.de/Steuernummer">5192050001265</xbrli:identifier>')
    expect(r.text).toContain('<de-gcd:genInfo.report.id.reportStatus.reportStatus.E contextRef="D">endgültig')
    expect(r.report.proofs.filter((p) => p.element === 'bs.ass.currAss.cashEquiv.bank')).toEqual([{ element: 'bs.ass.currAss.cashEquiv.bank', nr: '1800', name: 'Bank', amount: 38_100_00 }])

    fileEbilanz(w.db, c, yearOf(c), null)
    const [filing] = filings(w.db, c.id, { type: 'EBilanz' })
    expect(filing?.period).toBe('2026')
    expect(filing?.xml).toContain('<ebilanz:stichtag>20261231</ebilanz:stichtag>')
  })

  test('Einzelunternehmen: steuerlicher Gewinn mit Gewerbesteuer und nicht abzugsfähigen Ausgaben (§ 4 Abs. 5, 5b EStG)', () => {
    const c = testClient(w.db, { legalForm: 'einzelunternehmen', industry: 'Handel', ...address })
    post(w.db, c.id, [
      { date: '2026-01-01', amount: 20_000_00, side: 'S', account: '1200', contra: '0880', phase: 'open' },
      { date: '2026-02-02', amount: 60_000_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' },
      { date: '2026-03-02', amount: 30_000_00, side: 'H', account: '1200', contra: '1800' },
      { date: '2026-03-03', amount: 2_000_00, side: 'S', account: '1200', contra: '1890' },
      { date: '2026-04-02', amount: 700_00, side: 'H', account: '1200', contra: '4650', taxKey: '40' },
      { date: '2026-04-02', amount: 300_00, side: 'H', account: '1200', contra: '4654', taxKey: '40' },
      { date: '2026-12-31', amount: 4_000_00, side: 'S', account: '4320', contra: '0956', phase: 'close' },
    ])
    choose(c, { final: true })
    const r = report(c, 'einzel')
    expect(r.errors).toEqual([])
    expect(r.value('is.netIncome')).toBe(55_000_00)
    expect(r.value('fpl')).toBe(59_300_00)
    expect(r.value('fpl.additions.nonDeductableExpEStG4_5EStG4_7')).toBe(300_00)
    expect(r.value('fpl.additions.tradeTaxEStG4_5b')).toBe(4_000_00)
    expect(r.value('bs.eqLiab.equity.subscribed.privateAccountSP')).toBe(47_000_00)
    expect(r.value('bs.eqLiab.equity.subscribed.privateAccountSP.incomeUseWithdrawals')).toBe(30_000_00)
    expect(r.value('BVV.profitLoss')).toBe(55_000_00)
  })

  test('Einzelunternehmen mit negativem Kapital: Ausweis auf der Aktivseite', () => {
    const c = testClient(w.db, { legalForm: 'einzelunternehmen', ...address })
    post(w.db, c.id, [
      { date: '2026-02-02', amount: 5_000_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' },
      { date: '2026-03-02', amount: 9_000_00, side: 'H', account: '1200', contra: '1800' },
    ])
    const r = report(c, 'einzel-minus')
    expect(r.errors).toEqual([])
    expect(r.value('bs.ass.deficitNotCoveredByCapital')).toBe(4_000_00)
    expect(r.value('bs.eqLiab.equity')).toBe(0)
  })

  test('KG: Kapitalkonten je Gesellschafter ergeben Eigenkapital und Jahresergebnis', () => {
    const c = testClient(w.db, { legalForm: 'kg', industry: 'Handel', ...address })
    saveShareholder(w.db, c, person({ name: 'Voll', role: 'unlimited', numerator: 3, denominator: 4, capitalAccount: '0880', privateAccounts: ['1800'] }))
    saveShareholder(w.db, c, person({ name: 'Teil', role: 'limited', numerator: 1, denominator: 4, capitalAccount: '0900', privateAccounts: ['1910'] }))
    post(w.db, c.id, [
      { date: '2026-01-01', amount: 30_000_00, side: 'S', account: '1200', contra: '0880', phase: 'open' },
      { date: '2026-01-01', amount: 10_000_00, side: 'S', account: '1200', contra: '0900', phase: 'open' },
      { date: '2026-02-02', amount: 40_000_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' },
      { date: '2026-03-02', amount: 12_000_00, side: 'H', account: '1200', contra: '1800' },
    ])
    choose(c, { final: true })
    const r = report(c, 'kg')
    expect(r.errors).toEqual([])
    expect(r.report.parts).toContain('KKE')
    expect(r.report.partners.filter((p) => p.kind === 'netIncomeLoss').map((p) => p.share)).toEqual([30_000_00, 10_000_00])
    expect(r.value('fplgm.netmethod')).toBe(40_000_00)
    expect(r.text).toContain('<de-gaap-ci:dim_keyType>')
  })

  test('Überleitungsrechnung: Rückstellung 8.000 € nur in der Handelsbilanz (Beispiel der Anleitung, § 5 Abs. 4a EStG)', () => {
    const c = testClient(w.db, { ...address })
    saveShareholder(w.db, c, person({}))
    post(w.db, c.id, [
      { date: '2026-01-01', amount: 25_000_00, side: 'S', account: '1200', contra: '0800', phase: 'open' },
      { date: '2026-12-31', amount: 8_000_00, side: 'H', account: '0970', contra: '4900', phase: 'close', book: 'hgb', taxKey: '40' },
    ])
    choose(c, { standard: 'HAOE' })
    expect(report(c, 'hgb-tax').errors.join()).toContain('nur in der Handels- oder nur in der Steuerbilanz')
    choose(c, { standard: null })
    const r = report(c, 'hgb-tax')
    expect(r.errors).toEqual([])
    expect(r.report.transfers).toHaveLength(1)
    const current = Object.fromEntries(r.report.transfers[0]!.current)
    expect(current['bs.eqLiab.accruals']).toBe(-8_000_00)
    expect(current['bs.eqLiab.equity']).toBe(8_000_00)
    expect(current['bs.eqLiab.equity.netIncome.taxBalanceGenerally.transferDiffTaxAccounts']).toBe(8_000_00)
    expect(current['is.netIncome']).toBe(8_000_00)
    expect(current['bs.eqLiab'] ?? 0).toBe(0)
    choose(c, { standard: 'AO' })
    expect(report(c, 'tax').value('is.netIncome')).toBe(0)
  })

  test('UG mit gesetzlicher Rücklage zeigt den Bilanzgewinn (§ 268 Abs. 1 HGB, § 5a GmbHG)', () => {
    const c = testClient(w.db, { legalForm: 'ug', ...address })
    saveShareholder(w.db, c, person({}))
    post(w.db, c.id, [
      { date: '2026-01-01', amount: 1_000_00, side: 'S', account: '1200', contra: '0800', phase: 'open' },
      { date: '2026-02-02', amount: 10_000_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' },
      { date: '2026-12-31', amount: 2_500_00, side: 'S', account: '2496', contra: '0846', phase: 'close' },
    ])
    const r = report(c, 'ug')
    expect(r.errors).toEqual([])
    expect(r.report.parts).toContain('EV')
    expect(r.value('bs.eqLiab.equity.profitLoss')).toBe(7_500_00)
    expect(r.value('incomeUse.gainLoss')).toBe(7_500_00)
    expect(r.value('incomeUse.gainLoss.additionRevenReserves.legalRes')).toBe(2_500_00)
    expect(r.value('BVV.profitLoss')).toBe(10_000_00)
  })

  test('GmbH mit Fehlbetrag: Eigenkapital null, Fehlbetrag auf der Aktivseite (§ 268 Abs. 3 HGB)', () => {
    const c = testClient(w.db, { ...address })
    post(w.db, c.id, [
      { date: '2026-01-01', amount: 25_000_00, side: 'S', account: '1200', contra: '0800', phase: 'open' },
      { date: '2026-02-02', amount: 40_000_00, side: 'H', account: '1200', contra: '4900', taxKey: '40' },
    ])
    const r = report(c, 'gmbh-minus')
    expect(r.errors).toEqual([])
    expect(r.value('bs.ass.deficitNotCoveredByCapital')).toBe(15_000_00)
    expect(r.value('bs.eqLiab.equity')).toBe(0)
    expect(r.value('BVV.profitLoss')).toBe(-40_000_00)
  })

  test('fehlende Stammdaten sind bei einem endgültigen Bericht Fehler', () => {
    const c = testClient(w.db, { taxNumber: null, street: null })
    choose(c, { final: true })
    expect(report(c, 'leer').errors).toEqual(expect.arrayContaining(['Die Straße fehlt.', 'Es sind keine Gesellschafter erfasst.']))
    saveMasterExtras(w.db, c, { business: 'Handel', income: 'trade', houseNo: '1', businessId: '', option1a: false })
  })
})
