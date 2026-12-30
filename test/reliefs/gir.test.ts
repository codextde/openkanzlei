import { describe, expect, test } from 'bun:test'
import { calculateGlobe, emptyGlobe, emptyGlobeState, emptyUnit, type Globe, type GlobeState, type GlobeUnit } from '../../src/core/tax/reliefs/globe.ts'
import { type GirInput, girFile, girProblems } from '../../src/core/tax/reliefs/gir.ts'
import { emptyState, type GroupState, safeHarbour } from '../../src/core/tax/reliefs/minimumTax.ts'
import { valid } from './schema.ts'

const euro = (n: number) => n * 100
const unit = (id: string, country: string, income: number, taxes: number, more: Partial<GlobeUnit> = {}): GlobeUnit => ({ ...emptyUnit(id, country), name: `${id} & Co`, tin: country === 'DE' ? `28470123456${id.length}${id.length}` : `${country}-${id}`, income: euro(income - taxes), taxExpense: euro(taxes), current: euro(taxes), ...more })
const top = unit('top', 'DE', 20_000_000, 6_000_000)
const input = (units: GlobeUnit[], states: (Partial<GlobeState> & { country: string })[] = [], more: Partial<Globe> = {}, reports: GroupState[] = [], end = '2026-12-31'): GirInput => {
  const globe: Globe = { ...emptyGlobe(), units, states: states.map((s) => ({ ...emptyGlobeState(s.country), ...s })), filing: { unit: units.find((u) => u.country === 'DE')!.id, role: 'GIR401', group: 'Muster-Gruppe', basis: 'GIR501', standard: 'HGB', info: '' }, ...more }
  const year = Number(end.slice(0, 4))
  const report = reports.map((state) => ({ state, harbour: safeHarbour(state, year) }))
  return { globe, start: `${year}-01-01`, end, contact: 'Anna Muster, 07191 1234', since: '2024-01-01', report, result: calculateGlobe(globe, year, Object.fromEntries(report.map((r) => [r.state.country, r.harbour]))) }
}
let n = 0
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
const make = (i: GirInput, before: Parameters<typeof girFile>[1] = null) => girFile(i, before, '2028-03-01T10:00:00', uuid)!
/** Text of the first element with this path of names. */
const at = (xml: string, ...path: string[]) => { let rest = xml; for (const tag of path) rest = rest.slice(rest.indexOf(`<${tag}>`) + tag.length + 2); return rest.slice(0, rest.indexOf('<')) }

describe('Mindeststeuer-Bericht nach dem amtlichen Datensatz 1.4', () => {
  test('§ 76 MinStG: Struktur, Berechnung und Verteilung', () => {
    // The China example of the BZSt: 10.000.000 with 800.000 of taxes, wages 2.000.000 and assets 5.000.000, year 2024: 7 % of 9.414.000 = 658.980.
    const fr = unit('fr', 'FR', 8_000_000, 2_000_000, { holders: [{ unit: 'top', share: 75 }] })
    const cn = unit('cn', 'CN', 10_000_000, 800_000, { payroll: euro(2_000_000), assets: euro(5_000_000), holders: [{ unit: 'fr', share: 100 }] })
    const i = input([top, fr, cn], [{ country: 'FR', iir: true, nationalRule: 'credit' }], {}, [], '2024-12-31')
    expect(girProblems(i)).toEqual([])
    const { xml, kind } = make(i)
    expect(kind).toBe('first')
    expect(valid(xml, 'gir/GLOBEXML_v1.0.xsd')).toBe('validates')
    const china = xml.slice(xml.indexOf('<Jurisdiction>CN</Jurisdiction>'))
    expect(at(china, 'OverallComputation', 'ETRRate')).toBe('0.08')
    expect(at(china, 'SubstanceExclusion', 'Total')).toBe('586000')
    expect(at(china, 'LowTaxJurisdiction', 'TopUpTaxAmount')).toBe('658980')
    // France is in partial ownership and pays all; the share of Germany, 75 %, is offset (§ 10).
    const [, germany, france] = china.split('<ParentEntity>')
    expect([at(france!, 'InclusionRatio'), at(france!, 'TopUpTax')]).toEqual(['1', '658980'])
    expect([at(germany!, 'InclusionRatio'), at(germany!, 'OtherOwnershipAllocation'), at(germany!, 'TopUpTaxShare'), at(germany!, 'IIROffSet'), at(germany!, 'TopUpTax')]).toEqual(['0.75', '2500000', '494235', '494235', '0'])
    // Rules 99013 and 99015: the structure goes to both states, China has no rules.
    expect(xml.match(/<GeneralSection>\s*<RecJurCode>DE<\/RecJurCode>\s*<RecJurCode>FR<\/RecJurCode>\s*<CorporateStructure>/)).not.toBeNull()
    expect(xml).toContain('<MessageRefId>DE2024DE-')
  })
  test('§ 72 MinStG: Investmenteinheit unter einer Muttergesellschaft im Teileigentum', () => {
    const units = [top, unit('mid', 'DE', 0, 0, { holders: [{ unit: 'top', share: 60 }] }), unit('fonds', 'LU', 1_000_000, 0, { kind: 'investment', holders: [{ unit: 'mid', share: 100 }] })]
    const { xml } = make(input(units))
    expect(valid(xml, 'gir/GLOBEXML_v1.0.xsd')).toBe('validates')
    // 600.000 x 15 % = 90.000: the holding pays all, the parent above has the same share and sets it off.
    const [, above, mid] = xml.slice(xml.indexOf('<LowTaxJurisdiction>')).split('<ParentEntity>')
    const row = (x: string) => ['InclusionRatio', 'OtherOwnershipAllocation', 'TopUpTaxShare', 'IIROffSet', 'TopUpTax'].map((tag) => at(x, tag))
    expect(row(above!)).toEqual(['1', '0', '90000', '90000', '0'])
    expect(row(mid!)).toEqual(['1', '0', '90000', '0', '90000'])
  })
  test('nationale Ergänzungssteuer, Safe Harbours, § 56, § 57 und Korrekturen in einer Datei', () => {
    const units = [
      top,
      unit('ie', 'IE', 5_000_000, 400_000, { holders: [{ unit: 'top', share: 100 }], deferred: euro(-90_000), deferredRate: 30, corrections: [{ item: 'dividends', amount: euro(-250_000), other: '', note: '' }, { item: 'taxAttributed', amount: euro(40_000), other: 'top', note: '' }, { item: 'uncertain', amount: euro(-30_000), other: '', note: '' }, { item: 'valuation', amount: euro(10_000), other: '', note: '' }, { item: 'branch', amount: euro(7_000), other: 'top', note: '' }] }),
      unit('at', 'AT', 3_000_000, 900_000, { holders: [{ unit: 'top', share: 100 }] }), unit('cz', 'CZ', 900_000, 0, { revenue: euro(4_000_000), holders: [{ unit: 'top', share: 100 }] }), unit('pl', 'PL', -1_000_000, -200_000, { holders: [{ unit: 'top', share: 100 }] }),
      unit('hu', 'HU', 1_000_000, 0, { holders: [{ unit: 'top', share: 100 }] }), unit('jv', 'IE', 1_000_000, 50_000, { kind: 'venture', part: 'JV', holders: [{ unit: 'top', share: 50 }] }), unit('m', 'IE', 100_000, 50_000, { kind: 'minority', holders: [{ unit: 'top', share: 20 }] }),
      unit('fonds', 'LU', 500_000, 0, { kind: 'investment', holders: [{ unit: 'top', share: 80 }] }), { ...unit('stiftung', 'DE', 0, 0, { kind: 'excluded', form: 'nonprofit' }) },
    ]
    const recalculations = [{ year: 2024, law: 'less' as const, income: euro(1_000_000), taxes: euro(150_000), allowance: euro(200_000), incomeChange: 0, taxChange: euro(-30_000) }]
    const i = input(units, [{ country: 'IE', recalculations }, { country: 'AT', iir: true, utpr: true, report: true, nationalRule: 'harbour' }, { country: 'CZ', small: true, before: [{ revenue: euro(3_000_000), income: euro(800_000), result: euro(800_000) }, null] }, { country: 'PL', payLoss: false }, { country: 'HU', nationalRule: 'harbour', national: euro(150_000), standard: 'IFRS' }],
      {}, [{ ...emptyState('1', 'AT'), revenue: euro(50_000_000), profit: euro(3_000_000), tax: euro(900_000) }])
    expect(girProblems(i)).toEqual([])
    const { xml } = make(i)
    expect(valid(xml, 'gir/GLOBEXML_v1.0.xsd')).toBe('validates')
    // Ireland: 5.000.000 - 250.000 + 7.000 = 4.757.000; taxes 400.000 + 40.000 - 30.000 and (-90.000 + 10.000) x 15 / 30 = -40.000: 370.000.
    const ireland = xml.slice(xml.indexOf('<Jurisdiction>IE</Jurisdiction>'))
    expect(at(ireland, 'NetGlobeIncome', 'Total')).toBe('4757000')
    expect(at(ireland, 'AdjustedCoveredTax', 'Total')).toBe('370000')
    expect(at(ireland, 'Recast', 'Higher')).toBe('40000')
    expect(at(ireland, 'NONArt4.1.5', 'AdditionalTopUpTax')).toBe('24000')
    for (const code of ['GIR1204', 'GIR1201', 'GIR1202', 'GIR1605', 'GIR1603', 'GIR1604', 'GIR1003', 'GIR2002', 'GIR2303', 'GIR2408', 'GIR2709', 'GIR2719']) expect(xml).toContain(`>${code}<`)
    // Poland: expected -150.000, so 50.000 are carried forward on request (§ 46 Abs. 3).
    expect(at(xml.slice(xml.indexOf('<Jurisdiction>PL</Jurisdiction>')), 'ExcessNegTaxExpense', 'PriorYearBalance')).toBe('0')
    expect(xml).toContain('<Art4.1.5>true</Art4.1.5>')
  })
  test('§§ 11, 12: Aufteilung der Sekundärergänzungssteuer, § 83 nur im Inland, Routinegewinn', () => {
    const us = unit('us', 'US', 1_000_000, 50_000)
    const i = input([us, unit('low', 'IE', 1_000_000, 50_000, { holders: [{ unit: 'us', share: 100 }] }), unit('de', 'DE', 100_000, 30_000, { holders: [{ unit: 'us', share: 100 }], employees: 30, assets: euro(1_000_000) })], [], { parentRegime: 'parent', parentRate: 21 }, [], '2025-12-31')
    i.globe.filing.role = 'GIR403'
    const { xml } = make(i)
    expect(valid(xml, 'gir/GLOBEXML_v1.0.xsd')).toBe('validates')
    expect(at(xml, 'UTPRAttribution', 'UTPRTopUpTaxAttributed')).toBe('100000')
    expect(at(xml, 'UTPRSafeHarbour', 'CITRate')).toBe('0.21')
    // Local filing: only Germany receives the parts.
    expect(new Set(xml.match(/<RecJurCode>..</g))).toEqual(new Set(['<RecJurCode>DE<']))
    const home = make(input([top], [], { minor: true })).xml
    expect(valid(home, 'gir/GLOBEXML_v1.0.xsd')).toBe('validates')
    expect(at(home, 'InitialIntActivity', 'OtherJurisdiction', 'ResCountryCode')).toBe('DE')
    const routine = make(input([top, unit('at', 'AT', 1, 0, { holders: [{ unit: 'top', share: 100 }] })], [{ country: 'AT', report: true }], {}, [{ ...emptyState('1', 'AT'), revenue: euro(20_000_000), profit: euro(1_500_000), payroll: euro(20_000_000) }])).xml
    expect(valid(routine, 'gir/GLOBEXML_v1.0.xsd')).toBe('validates')
    expect(routine).toContain('>GIR1205<')
    // 20.000.000 x 9,4 % (§ 62).
    expect(at(routine, 'SubstanceExclusion', 'Total')).toBe('1880000')
  })
  test('Berichtigung nach § 75a MinStG: nur geänderte Teile, neue in eigener Datei, neuer Kopf nach einer Löschung', () => {
    const ie = unit('ie', 'IE', 1_000_000, 200_000, { holders: [{ unit: 'top', share: 100 }] })
    const first = make(input([top, ie]))
    expect(girFile(input([top, ie]), first.sent, 'x', uuid)).toBeNull()
    const second = make(input([top, { ...ie, tin: 'IE-neu' }, unit('fr', 'FR', 1_000_000, 300_000, { holders: [{ unit: 'top', share: 100 }] })]), first.sent)
    expect(second).toMatchObject({ kind: 'change', more: true })
    expect(valid(second.xml, 'gir/GLOBEXML_v1.0.xsd')).toBe('validates')
    expect(second.xml).toContain('GIR102')
    expect(second.xml.match(/OECD\d/g)!.toSorted()).toEqual(['OECD0', 'OECD2', 'OECD2', 'OECD2'])
    expect(second.xml).toContain(`<stf:CorrDocRefId>${first.sent.general!.ref}</stf:CorrDocRefId>`)
    const third = make(input([top, { ...ie, tin: 'IE-neu' }, unit('fr', 'FR', 1_000_000, 300_000, { holders: [{ unit: 'top', share: 100 }] })]), second.sent)
    expect(third).toMatchObject({ kind: 'change', more: false })
    expect(third.xml.match(/OECD\d/g)!.toSorted()).toEqual(['OECD0', 'OECD1', 'OECD1'])
    const renamed = input([top, ie])
    renamed.globe.filing.group = 'Neue Gruppe'
    const gone = make(renamed, first.sent)
    expect(gone).toMatchObject({ kind: 'delete', more: true, sent: {} })
    expect(new Set(gone.xml.match(/OECD\d/g))).toEqual(new Set(['OECD3']))
    expect(make(renamed, gone.sent).kind).toBe('first')
  })
  test('meldet, was fehlt', () => {
    expect(girProblems(input([{ ...top, tin: '57123/45678' }, unit('a', 'IE', 1, 0, { tin: '', holders: [{ unit: 'top', share: 70 }, { unit: 'b', share: 40 }] }), unit('b', 'IE', 1, 0, { corrections: [{ item: 'taxBranch', amount: 1, other: '', note: '' }] })]))).toEqual([
      'top & Co: Steuernummer im Bundesschema mit 13 Ziffern', 'Beteiligung fehlt: Nur eine Einheit kann oberste Muttergesellschaft sein', 'a & Co: Steuernummer', 'a & Co: Die Anteile ergeben mehr als 100 %', 'b & Co: andere Einheit zu „§ 49 Abs. 1 Nr. 1: Steuern einer Betriebsstätte“',
    ])
  })
})
