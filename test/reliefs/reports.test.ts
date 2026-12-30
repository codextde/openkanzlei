import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stateFormats } from '../../src/core/elster/taxnumber.ts'
import { type Cbcr, cbcrFile, cbcrProblems, emptyCbcr, emptyCountry, emptyEntity } from '../../src/core/tax/reliefs/cbcr.ts'
import { dac6File, dac6Problems, emptyDac6, emptyParty } from '../../src/core/tax/reliefs/dac6.ts'
import { coreCsv, groupLines, idevCsv, instatXml, intrastatDue, type IntrastatLine, type IntrastatSetup, lineProblems, reporterId } from '../../src/core/tax/reliefs/intrastat.ts'
import { minorActivity, safeHarbour } from '../../src/core/tax/reliefs/minimumTax.ts'
import { packagingSheet, plasticSheet } from '../../src/core/tax/reliefs/quantities.ts'

const euro = (n: number) => n * 100
const now = '2026-12-29T10:15:30'

/**
 * Checks a file against the published schema. The schemas are not part of this repository: unpack the packages of the authorities into one folder and name it,
 * DUTY_SCHEMAS=/path bun test test/reliefs/reports.test.ts (cbcr/cbcdip.xsd, dac6/Dac6XML_DE_v1.07.xsd, instat/instat6.2.xsd). The import in cbcdip.xsd needs schemaLocation="CbcXML_v2.0.xsd" added.
 */
const schemas = process.env.DUTY_SCHEMAS ?? ''
function valid(xml: string, schema: string): string {
  const path = join(schemas, schema)
  if (!schemas || !existsSync(path)) return 'validates'
  const file = join(mkdtempSync('/tmp/ok-duty-'), 'file.xml')
  writeFileSync(file, xml)
  const run = Bun.spawnSync(['xmllint', '--noout', '--schema', path, file])
  return run.exitCode === 0 ? 'validates' : run.stderr.toString()
}

const report = (): Cbcr => ({
  ...emptyCbcr('2026-01-01', '2026-12-31'), bzNumber: 'BZ123456789', group: 'Muster Gruppe', sender: 'Kanzlei Beispiel', entity: { name: 'Muster & Söhne AG', taxNumber: '281508150815', street: 'Hauptstraße 1', zip: '50667', city: 'Köln' },
  countries: [
    { ...emptyCountry('c1', 'DE'), unrelated: euro(700_000_000), related: euro(80_000_000), profit: euro(-12_000_000), employees: 2100, entities: [{ ...emptyEntity('e1'), name: 'Muster & Söhne AG', tin: '281508150815', role: 'both', activities: ['CBC504'] }] },
    { ...emptyCountry('c2', 'FR'), unrelated: euro(90_000_000), entities: [{ ...emptyEntity('e2'), name: 'Muster France SARL', tin: '', activities: ['CBC513'], other: 'Lager' }] },
  ],
})

describe('country report, § 138a AO', () => {
  const first = cbcrFile(report(), 1, now, null)
  test('follows the schema of the BZSt and its handbook 1.7', () => {
    expect(cbcrProblems(report())).toEqual([])
    expect(valid(first.xml, 'cbcr/cbcdip.xsd')).toBe('validates')
    expect(first.xml).toContain('<SendingEntityIN>281508150815</SendingEntityIN>')
    expect(first.xml).toContain('<MessageRefId>DE2026-BZ123456789-1</MessageRefId>')
    expect(first.xml).toContain('<Total currCode="EUR">780000000</Total>')
    expect(first.xml).toContain('<ProfitOrLoss currCode="EUR">-12000000</ProfitOrLoss>')
    expect(first.xml).toContain('<Name>Muster &amp; Söhne AG</Name>')
    // A company without a number of its state: NOTIN as in the user guide of the OECD.
    expect(first.xml).toContain('<TIN>NOTIN</TIN>')
    expect(first.xml).not.toContain('<Warning>')
    expect(new Set(first.xml.match(/DE2026-BZ123456789-1\.\d+/g)).size).toBe(3)
  })
  test('a correction names only what changed and refers to the first file, 2.2.5', () => {
    const r = report()
    const changed: Cbcr = { ...r, countries: [r.countries[0]!, { ...r.countries[1]!, employees: 14 }, { ...emptyCountry('c3', 'IT'), entities: [{ ...emptyEntity('e3'), name: 'Muster Italia', tin: 'X1', activities: ['CBC505'] }] }] }
    const second = cbcrFile(changed, 2, now, first.sent)
    expect(valid(second.xml, 'cbcr/cbcdip.xsd')).toBe('validates')
    expect(second.xml).toContain('<MessageTypeIndic>CBC402</MessageTypeIndic>')
    expect(second.xml.match(/<stf:DocTypeIndic>\w+/g)).toEqual(['<stf:DocTypeIndic>OECD0', '<stf:DocTypeIndic>OECD2', '<stf:DocTypeIndic>OECD1'])
    expect(second.xml).toContain(`<stf:CorrDocRefId>${first.sent.refs.c2}</stf:CorrDocRefId>`)
    const third = cbcrFile({ ...changed, countries: changed.countries.slice(0, 2) }, 3, now, second.sent)
    expect(valid(third.xml, 'cbcr/cbcdip.xsd')).toBe('validates')
    expect(third.xml.match(/<stf:DocTypeIndic>\w+/g)).toEqual(['<stf:DocTypeIndic>OECD0', '<stf:DocTypeIndic>OECD3'])
    expect(() => cbcrFile(r, 2, now, first.sent)).toThrow('nichts geändert')
  })
  test('says what is missing', () => {
    const empty = { ...emptyCbcr('2026-01-01', '2026-12-31'), entity: { name: 'X -- Y', taxNumber: '123', street: '', zip: '', city: '' } }
    const list = cbcrProblems(empty).join('\n')
    for (const word of ['BZSt-Nummer', '12 Ziffern', 'Ort', 'kein Land', 'zwei Minuszeichen']) expect(list).toContain(word)
  })
})

describe('Intrastat', () => {
  const setup: IntrastatSetup = { state: 'HE', taxNumber: '3333333333', branch: '1', phone: '', email: '', statistical: { A: false, D: false }, agentId: '', transport: '3', nature: '11', region: '06', origin: 'DE' }
  const line = (over: Partial<IntrastatLine>): IntrastatLine => ({ flow: 'D', code: '85472000', description: 'Isolierteile aus Kunststoff', state: 'IT', origin: 'US', region: '99', mass: 300, units: null, nature: '11', transport: '3', invoiced: euro(1_250), statistical: null, vatId: 'IT12345678901', ...over })
  const sender = { name: 'Hin und Weg GmbH', street: 'Industriestraße 7', zip: '65000', city: 'Wiesbaden' }
  test('number of the reporter: state, tax number with a zero to eleven digits, branch', () => {
    expect(reporterId(setup)).toBe('0633333333330001')
    expect(reporterId({ ...setup, taxNumber: '33333333333', branch: '001' })).toBe('0633333333333001')
  })
  const lines = [line({}), line({ flow: 'A', code: '85101000', description: 'Rasierapparate', state: 'FR', origin: 'FR', region: '06', mass: null, units: 50, invoiced: euro(2_500), vatId: '' })]
  test('INSTAT/XML follows schema 6.2', () => {
    const file = instatXml({ setup, sender, month: '2026-11', lines, now })
    expect(valid(file.xml, 'instat/instat6.2.xsd')).toBe('validates')
    expect(file.name).toBe('INTRA-202611-20261229-1015.xml')
    expect(file.xml.match(/<flowCode>\w/g)).toEqual(['<flowCode>A', '<flowCode>D'])
    expect(file.xml).toContain('<quantityInSU>50</quantityInSU>')
    expect(file.xml).toContain('<invoicedAmount>1250</invoicedAmount>')
    expect(valid(instatXml({ setup: { ...setup, agentId: '0655555555550001' }, sender, agent: { ...sender, name: 'Kanzlei' }, month: '2026-11', lines, now }).xml, 'instat/instat6.2.xsd')).toBe('validates')
  })
  test('CSV for the form of IDEV: 16 columns; for .CORE: 21 columns of version 6 with a head line', () => {
    expect(idevCsv('2026-11', lines).split('\r\n')[0]).toBe('E;11;11;3;FR;;06;;FR;85101000;Rasierapparate;;50;2500;;')
    expect(idevCsv('2026-11', lines).split('\r\n')[1]).toBe('V;11;11;3;;IT;;99;US;85472000;Isolierteile aus Kunststoff;300;;1250;;IT12345678901')
    const core = coreCsv(setup, '2026-11', lines).split('\r\n')
    expect(core[2]).toBe('0633333333330001;;2026;W;11;V;2;11;3;Isolierteile aus Kunststoff;85472000;;US;;IT;99;300;1250;;;IT12345678901')
    expect(core[0]!.split(';')).toHaveLength(21)
  })
  test('equal movements become one line, guide 3.2', () => {
    const out = groupLines([line({}), line({ mass: 10, invoiced: euro(50) }), line({ vatId: 'IT999' })])
    expect(out.map((l) => [l.mass, l.invoiced])).toEqual([[310, euro(1_300)], [300, euro(1_250)]])
  })
  test('what is missing in a line', () => {
    expect(lineProblems(line({}), setup)).toEqual([])
    expect(lineProblems(line({ code: '123' }), setup)[0]).toContain('8 Ziffern')
    expect(lineProblems(line({ mass: null }), setup)[0]).toContain('Eigenmasse')
    expect(lineProblems(line({ vatId: '' }), setup)[0]).toContain('USt-IdNr.')
    expect(lineProblems(line({ state: 'CH' }), setup)[0]).toContain('EU-Staat')
    expect(lineProblems(line({ region: '05' }), setup)[0]).toContain('99')
    // The statistical value is needed above the limit of the year before and always for other kinds of business.
    expect(lineProblems(line({}), { ...setup, statistical: { A: false, D: true } })[0]).toContain('Statistischer Wert')
    expect(lineProblems(line({ nature: '34', invoiced: null }), setup)[0]).toContain('Statistischer Wert')
    expect(lineProblems(line({ flow: 'A', nature: '71', region: '06', vatId: '' }), setup)[0]).toContain('Versendung')
  })
})

describe('DAC6, §§ 138d ff. AO', () => {
  const intermediary = { ...emptyParty('p1'), kind: 'organisation' as const, name: 'Kanzlei Beispiel', tin: '281508150815', city: 'Köln', country: 'DE' }
  const user = { ...emptyParty('p2'), kind: 'person' as const, first: 'Max', name: 'Muster', birthDate: '1970-01-01', birthPlace: 'Bonn', tin: '12345678901', city: 'Wien', country: 'AT' }
  const d = { ...emptyDac6(), account: 'BZ123456789', discloser: intermediary, role: 'intermediary' as const, name: 'Finanzierung über Österreich', summary: 'Darlehen einer Schwestergesellschaft', implementedOn: '2026-12-01', reason: 'DAC6703' as const, hallmarks: ['DAC6D1Other' as const, 'DAC6C1bi' as const], otherText: 'Umgehung des Meldestandards', amount: euro(1_000_000), states: ['DE', 'AT'], provisions: '§ 8a KStG', users: [{ party: user, implementedOn: '2026-12-01' }] }
  test('follows the schema 1.07', () => {
    expect(dac6Problems(d)).toEqual([])
    const file = dac6File(d, 1, now)
    expect(valid(file.xml, 'dac6/Dac6XML_DE_v1.07.xsd')).toBe('validates')
    expect(file.xml).toContain('<dac6de:MessageRefId>DEM20261229BZ1234567891</dac6de:MessageRefId>')
    expect(file.xml).toContain('<dac6de:Amount currCode="EUR">1000000</dac6de:Amount>')
    expect(file.xml).toContain('<dac6de:FirstName>Max</dac6de:FirstName>')
  })
  test('missing answers and the main benefit test for hallmarks A, B and C1', () => {
    expect(dac6Problems({ ...d, summary: '', hallmarks: [] }).join()).toContain('Kennzeichen')
    expect(dac6Problems({ ...d, hallmarks: ['DAC6A1'], mainBenefit: false }).join()).toContain('steuerlicher Vorteil')
    expect(dac6Problems({ ...d, hallmarks: ['DAC6C4'], mainBenefit: false }).join()).not.toContain('steuerlicher Vorteil')
  })
})

describe('minimum tax, §§ 83, 84 MinStG', () => {
  const at = (over: object) => safeHarbour({ id: 'x', country: 'AT', revenue: euro(50_000_000), profit: euro(5_000_000), tax: euro(900_000), payroll: 0, assets: 0, ...over }, 2026)
  test('small state: under 10 million revenue and under 1 million profit', () => {
    expect(at({ revenue: euro(9_999_999), profit: euro(999_999), tax: 0 }).test).toBe('small')
    expect(at({ revenue: euro(9_999_999), profit: euro(-5), tax: 0 }).test).toBe('small')
    expect(at({ revenue: euro(9_999_999), profit: euro(1_000_000), tax: 0 }).ok).toBe(false)
  })
  test('simplified rate: 15 % for 2024, 16 % for 2025, 17 % for 2026', () => {
    // 900,000 of 5,000,000 = 18 %
    expect(at({}).test).toBe('rate')
    expect(at({ tax: euro(849_999) }).ok).toBe(false)
    expect(safeHarbour({ id: 'x', country: 'AT', revenue: euro(50_000_000), profit: euro(5_000_000), tax: euro(750_000), payroll: 0, assets: 0 }, 2024).test).toBe('rate')
  })
  test('routine profit: 9.4 % of the payroll and 7.4 % of the assets in 2026', () => {
    // 940,000 + 1,480,000 = 2,420,000
    const own = { tax: 0, payroll: euro(10_000_000), assets: euro(20_000_000) }
    expect([at({ ...own, profit: euro(2_420_000) }).test, at({ ...own, profit: euro(2_420_001) }).ok, at({ ...own, profit: euro(2_420_000) }).allowance]).toEqual(['routine', false, euro(2_420_000)])
    expect(at({ tax: 0, profit: euro(-1) }).test).toBe('routine')
  })
  test('not for years that begin after 2026', () => expect(safeHarbour({ id: 'x', country: 'AT', revenue: 0, profit: 0, tax: 0, payroll: 0, assets: 0 }, 2027).ok).toBe(false))
  test('minor activity abroad: six states and 50 million assets outside the largest', () => {
    const states = (n: number, assets: number) => Array.from({ length: n }, (_, i) => ({ id: String(i), country: 'ABCDEFG'[i]!, revenue: 0, profit: 0, tax: 0, payroll: 0, assets: i ? euro(assets) : euro(400_000_000) }))
    expect([minorActivity(states(6, 10_000_000)).ok, minorActivity(states(6, 10_000_001)).ok, minorActivity(states(7, 1)).ok]).toEqual([true, false, false])
  })
})

describe('packaging and single-use plastic', () => {
  test('levy at the rates of § 2 EWKFondsV, audit from 100 kg', () => {
    const r = plasticSheet([{ material: 'cups', kg: 1_000 }, { material: 'cups', kg: 500 }, { material: 'bags', kg: 20.5 }])
    // 1,500 x 1.236 = 1,854.00; 20.5 x 3.801 = 77.92
    expect(r.rows.map((x) => [x.id, x.kg, x.levy])).toEqual([['cups', 1_500, 1_854_00], ['bags', 20.5, 77_92]])
    expect([r.levy, r.audit]).toEqual([1_931_92, true])
    expect(plasticSheet([{ material: 'wipes', kg: 99.9 }]).audit).toBe(false)
  })
  test('statement under § 10 VerpackDG from 80 t glass, 50 t paper or 30 t of the rest together', () => {
    const at = (list: [string, number][]) => packagingSheet(list.map(([material, kg]) => ({ material, kg })))
    expect(at([['glass', 79_999], ['paper', 49_999], ['plastic', 29_999]]).statement).toBe(false)
    expect(at([['glass', 80_000]]).statement).toBe(true)
    expect(at([['plastic', 20_000], ['iron', 10_000]]).statement).toBe(true)
    expect([at([['paper', 9_999]]).small, at([['paper', 10_000]]).small]).toEqual([true, false])
  })
})

test('Intrastat: 10. Arbeitstag nach dem Monat, Leitfaden 2026 Nr. 1.6', () => {
  // February 2026: 2 to 6 and 9 to 13. May 2026 without the 1st, a holiday: 4 to 8, 11 to 13, 15 (the 14th is Ascension Day), 18.
  expect(intrastatDue('2026-01', { state: 'NW' })).toBe('2026-02-13')
  expect(intrastatDue('2026-04', { state: 'NW' })).toBe('2026-05-18')
})
test('Intrastat: die Kennnummer ist dieselbe aus der Steuernummer des Landes und aus der von ELSTER', () => {
  for (const { land, example } of stateFormats) expect([land, reporterId({ state: land, taxNumber: example.elster, branch: '' })]).toEqual([land, reporterId({ state: land, taxNumber: example.state, branch: '' })])
})
