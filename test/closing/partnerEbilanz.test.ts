import { beforeAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { partnerElements } from '../../src/core/closing/ebilanz/partner.ts'
import type { TaxonomyVersion } from '../../src/core/closing/ebilanz/taxonomy.ts'
import { bookAccounts, type BookKind } from '../../src/core/closing/partnerBook.ts'
import { xml } from '../../src/core/xml.ts'
import type { Client } from '../../src/server/module.ts'
import { type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { closeChecks } from '../../src/server/modules/closing/close.ts'
import { ebilanzOf, instanceOf, saveMasterExtras, saveYearChoices, yearChoices } from '../../src/server/modules/closing/ebilanz.ts'
import { savePartnerAsset, savePartnerEntry } from '../../src/server/modules/closing/partnerBooks.ts'
import { partnerEbilanz, partnerRecord, partnerRecords } from '../../src/server/modules/closing/partnerEbilanz.ts'
import { saveShareholder, type ShareholderInput } from '../../src/server/modules/closing/shareholders.ts'
import { loadTaxonomy } from '../../src/server/modules/closing/taxonomy.ts'
import { filings } from '../../src/server/modules/elster/service.ts'
import { testClient, type World, world } from '../helpers.ts'

const missing = ['6.9', '6.10'].some((v) => !existsSync(join(import.meta.dir, `../../src/data/ebilanz/taxonomy-${v}.json`)))
let w: World
beforeAll(async () => void (w = await world()))
const address = { taxNumber: '192/5000/1265', state: 'NW', taxOffice: '5192', street: 'Musterstraße 1', zip: '40476', city: 'Düsseldorf', industry: 'Handel' }
const person = (extra: Partial<ShareholderInput>): ShareholderInput => ({
  name: 'Muster', firstName: null, role: 'unlimited', person: 'natural', manager: true, numerator: 1, denominator: 2, nominal: null, advance: 0, interest: 0, capitalAccount: '0880', privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null, ...extra,
})
const yearOf = (c: Client): FiscalYear => fiscalYears(w.db, c.id)[0]!

function firm(): { c: Client; anna: number; bernd: number } {
  const c = testClient(w.db, { name: 'Muster OHG', legalForm: 'ohg', ...address })
  const anna = saveShareholder(w.db, c, person({ firstName: 'Anna', name: 'Muster', taxNumber: '192/5000/1273', taxId: '12345678995', street: 'Am Markt 4', zip: '40476', city: 'Düsseldorf' }))
  return { c, anna, bernd: saveShareholder(w.db, c, person({ name: 'Bernd', capitalAccount: '0890', taxId: '12345678995' })) }
}
const book = (c: Client, shareholderId: number, kind: BookKind, debit: string, credit: string, euro: number, opening = false) =>
  savePartnerEntry(w.db, c, yearOf(c), { shareholderId, kind, date: opening ? '2026-01-01' : '2026-06-30', debit, credit, amount: euro * 100, opening, text: 'Test' }, null)
const own = (c: Client, shareholderId: number, kind: BookKind, account: string, name: string, euro: number, more: object = {}) =>
  savePartnerAsset(w.db, c, yearOf(c), { shareholderId, kind, account, name, acquired: '2026-01-01', cost: euro * 100, months: null, rate: null, takenOn: null, takenValue: null, leftOn: null, ...more })

describe.skipIf(missing)('E-Bilanz der Sonder- und Ergänzungsbilanzen', () => {
  test('jedes Konto hat in beiden Taxonomien eine zulässige Position', () => {
    for (const version of ['6.9', '6.10'] as TaxonomyVersion[]) {
      const positions = new Map(loadTaxonomy(w.db, version)!.positions.map((p) => [p.id, p]))
      for (const kind of ['special', 'supplement'] as BookKind[]) {
        const accounts = bookAccounts[kind].filter((a) => a.side !== 'capital')
        expect(accounts.filter((a) => !positions.get(partnerElements[kind][a.nr] ?? '')?.calc).map((a) => a.nr)).toEqual([])
        expect(accounts.filter((a) => (kind === 'supplement' && positions.get(partnerElements[kind][a.nr]!)!.special) || positions.get(partnerElements[kind][a.nr]!)!.notFor?.includes('steuerlich')).map((a) => a.nr)).toEqual([])
      }
    }
  })

  test('Sonderbilanz: eigene Kapitalkonten, Sondererlöse, Bezug zur Gesellschaft (Technischer Leitfaden B.14.3.1.20 und B.17)', async () => {
    const { c, anna } = firm()
    own(c, anna, 'special', '0100', 'Grundstück', 50_000)
    own(c, anna, 'special', '0200', 'Halle', 200_000, { rate: 300 })
    own(c, anna, 'special', '0300', 'Pkw Anna', 36_000, { months: 72, car: { drive: 'electric', listPrice: 40_000_00, commuteKm: 0, commuteDays: null, logbook: null } })
    for (const [debit, credit, euro] of [['2200', '3100', 100_000], ['2200', '4100', 18_000], ['2200', '4000', 12_000], ['5100', '2100', 3_000], ['0500', '2100', 5_000], ['5400', '2100', 900]] as const) book(c, anna, 'special', debit, credit, euro)
    saveYearChoices(w.db, yearOf(c), { ...yearChoices(w.db, yearOf(c)), final: true })
    saveMasterExtras(w.db, c, { business: 'Handel', income: 'trade', houseNo: '', businessId: '', option1a: false })
    const record = partnerRecord(w.db, c, yearOf(c), anna, 'special')
    const r = partnerEbilanz(w.db, c, yearOf(c), record)
    const value = (id: string) => (r.report.values.get(id) ?? 0) / 100
    expect(r.findings.filter((f) => f.level === 'error')).toEqual([])
    expect([value('bs.ass'), value('bs.eqLiab.equity'), value('is.netIncome'), value('fplgm.netmethod')]).toEqual([279_000, 179_000, 15_300, 15_300])
    expect(value('bs.ass.fixAss.tan.landBuildings.buildingsOnOwnLand.land')).toBe(50_000)
    expect(value('bs.ass.fixAss.tan.otherEquipm.passengerCars')).toBe(30_000)
    expect(value('bs.ass.currAss.receiv.colEntity')).toBe(5_000)
    expect(value('is.netIncome.regular.operatingTC.otherOpRevenue.specialPurpose')).toBe(30_000)
    expect([value('is.netIncome.regular.operatingTC.deprAmort.fixAss.tan.buildings'), value('is.netIncome.regular.operatingTC.deprAmort.fixAss.tan.otherMisc')]).toEqual([6_000, 6_000])
    expect(r.report.parts).toEqual(['B', 'GuV', 'BVV', 'KS', 'SGE', 'SGEP'])
    const text = xml(instanceOf(r))
    for (const part of ['statementTypeTax.SB', 'legalStatus.legalStatus.MU', 'accountingStandard.accountingStandard.AO', 'accordingTo.name contextRef="D">Muster OHG<', 'currentnumber contextRef="D" unitRef="pure" decimals="0">1<', 'company.id.name contextRef="D">Anna Muster<', 'shareholder.name contextRef="D">Anna Muster<', 'ST13 contextRef="D">5192050001265<', 'ST13 contextRef="D">5192050001273<', 'accordingTo.yearEnd contextRef="D">2026-12-31<']) expect(text).toContain(part)
    expect(text).not.toContain('table.kke')

    const [listed] = await w.call('closing.ebilanzPartners', { clientId: c.id, fiscalYearId: yearOf(c).id })
    expect(listed).toMatchObject({ title: 'Sonderbilanz 2026 Anna Muster', number: 1, profit: 15_300_00, filing: null })
    const waiting = () => closeChecks(w.db, c, yearOf(c)).find((x) => x.key === 'ebilanzPartners')!
    expect(waiting()).toMatchObject({ state: 'hint', text: 'Es fehlt: Sonderbilanz 2026 Anna Muster' })
    await w.call('closing.filePartnerEbilanz', { clientId: c.id, fiscalYearId: yearOf(c).id, shareholderId: anna, kind: 'special' })
    const [filing] = filings(w.db, c.id, { type: 'EBilanz' })
    expect(filing).toMatchObject({ period: '2026-S1', title: 'E-Bilanz, Sonderbilanz 2026 Anna Muster' })
    w.db.update('filings', filing!.id, { status: 'manual' })
    expect(waiting().state).toBe('ok')
    // Once filed, the next record of the year is a corrected one.
    expect(partnerEbilanz(w.db, c, yearOf(c), partnerRecord(w.db, c, yearOf(c), anna, 'special')).master.revision).toBe('B')
    expect(ebilanzOf(w.db, c, yearOf(c)).findings.some((f) => f.text.includes('Sonderbilanzen'))).toBe(true)
  })

  test('Ergänzungsbilanz mit Mehr- und Minderwert, Sonderbilanz mit Schulden über dem Vermögen', () => {
    const { c, anna, bernd } = firm()
    own(c, bernd, 'supplement', '0100', 'Firmenwert', 30_000, { months: 180 })
    own(c, bernd, 'supplement', '0400', 'Maschinen', -10_000, { months: 60 })
    book(c, anna, 'special', '2000', '3100', 40_000, true)
    book(c, anna, 'special', '5100', '2100', 2_000)
    expect(partnerRecords(w.db, c, yearOf(c)).map((r) => [r.title, r.period])).toEqual([['Sonderbilanz 2026 Anna Muster', '2026-S1'], ['Ergänzungsbilanz 2026 Bernd', '2026-E2']])
    const [special, supplement] = partnerRecords(w.db, c, yearOf(c)).map((r) => partnerEbilanz(w.db, c, yearOf(c), r)) as [ReturnType<typeof partnerEbilanz>, ReturnType<typeof partnerEbilanz>]
    for (const r of [special, supplement]) expect(r.findings.filter((f) => f.level === 'error')).toEqual([])
    expect(supplement.report.values.get('bs.ass.fixAss.intan.goodwill')).toBe(28_000_00)
    expect(supplement.report.values.get('is.netIncome')).toBe(0)
    expect(xml(instanceOf(supplement))).toContain('statementTypeTax.EB')
    expect([special.report.values.get('bs.eqLiab.equity'), special.report.values.get('bs.ass.deficitNotCoveredByCapital.privateAccountSP')]).toEqual([0, 40_000_00])
    expect(special.report.values.get('BVV.profitLoss')).toBe(-2_000_00)
  })
})
