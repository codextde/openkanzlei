import { describe, expect, test } from 'bun:test'
import { emptyDeal, emptyPlatform, emptySeller, nextPlatformFile, type Platform, platformFile, platformProblems, type PlatformSeller, readSellers, reportable, sellerHead } from '../../src/core/tax/reliefs/platform.ts'
import { valid } from './schema.ts'

const euro = (n: number) => Math.round(n * 100)
const quarters = (...pay: number[]) => [0, 1, 2, 3].map((n) => ({ pay: euro(pay[n] ?? 0), deals: pay[n] ? 10 : 0, fees: euro((pay[n] ?? 0) / 10), taxes: 0 }))
const person = (id: string, change: Partial<PlatformSeller> = {}): PlatformSeller => ({ ...emptySeller(id), first: 'Mia', name: 'Beispiel', birthDate: '1990-05-04', tin: '86095742719', street: 'Seestraße 4', zip: '24103', city: 'Kiel', deals: [{ ...emptyDeal('goods'), quarters: quarters(1_200.4, 900.5, 400, 0) }], ...change })
const firm = (id: string, change: Partial<PlatformSeller> = {}): PlatformSeller => ({ ...person(id), kind: 'entity', first: '', name: 'Ferien & Meer GmbH', birthDate: null, tin: '2181508150815', register: 'HRB 1234', ...change })
const data = (...sellers: PlatformSeller[]): Platform => ({ ...emptyPlatform(), operator: { ...emptyPlatform().operator, name: 'Marktplatz Nord GmbH', taxNumber: '2181508150815', street: 'Kai 1', zip: '24103', city: 'Kiel', names: ['marktplatz-nord.example'] }, sellers })
let n = 0
const id = () => `id-${++n}`
const now = '2027-01-12T10:00:00'

describe('meldepflichtige Anbieter, § 4 Abs. 5 und 6 PStTG', () => {
  const goods = (deals: number, pay: number) => reportable(person('1', { deals: [{ ...emptyDeal('goods'), quarters: [{ pay: euro(pay), deals, fees: 0, taxes: 0 }, ...quarters().slice(1)] }] }))
  test('Nr. 4: weniger als 30 Verkäufe und zusammen weniger als 2.000 €', () => {
    expect(goods(29, 1_999.99)).toMatchObject({ deals: [], reason: expect.stringContaining('30 Verkäufe') })
    expect(goods(30, 100).deals).toHaveLength(1)
    expect(goods(1, 2_000).deals).toHaveLength(1)
  })
  test('die Grenze gilt nur für Waren, andere Tätigkeiten zählen ab dem ersten Euro', () => {
    const both = reportable(person('1', { deals: [{ ...emptyDeal('goods'), quarters: quarters(50) }, { ...emptyDeal('services'), quarters: quarters(20) }] }))
    expect(both.deals.map((d) => d.activity)).toEqual(['services'])
  })
  test('Nr. 1 bis 3: staatliche und börsennotierte Rechtsträger, Unterkünfte mit mehr als 2.000 Vermietungen', () => {
    expect(reportable(firm('1', { exempt: 'state' })).reason).toBe('Staatlicher Rechtsträger')
    const hotel = (deals: number) => ({ ...emptyDeal('property'), property: { ...emptyDeal('property').property!, city: 'Kiel' }, quarters: [{ pay: euro(9_000), deals, fees: 0, taxes: 0 }, ...quarters().slice(1)] })
    expect(reportable(firm('1', { deals: [hotel(2_001), hotel(2_000)] })).deals).toHaveLength(1)
    expect(reportable(person('1', { deals: [hotel(2_001)] })).deals).toHaveLength(1)
  })
  test('Abs. 6: ohne Bezug zur EU keine Meldung, eine Immobilie in der EU genügt', () => {
    expect(reportable(person('1', { country: 'CH', tinState: 'CH' })).reason).toContain('EU')
    expect(reportable(person('1', { country: 'CH', tinState: 'CH', deals: [{ ...emptyDeal('property'), quarters: quarters(500) }] })).deals).toHaveLength(1)
  })
})

describe('§ 1 Abs. 1 Nr. 2, § 4 Abs. 6 Satz 1 Nr. 3 PStTG: Drittstaaten mit Abkommen', () => {
  const british = person('G1', { country: 'GB', tinState: 'GB', tin: 'QQ123456C', city: 'Leeds' })
  const listed = { date: '2027-05-04', states: ['GB', 'NZ'] }
  test('wer dort wohnt, ist zu melden, sonst nicht', () => {
    expect(reportable(british).deals).toEqual([])
    expect(reportable(british, ['GB']).deals).toHaveLength(1)
    expect(reportable(person('C1', { country: 'CH', tinState: 'CH', tin: '7561234567897' }), ['GB']).deals).toEqual([])
  })
  test('eine Immobilie dort oder eine von dort erteilte Steuernummer genügt', () => {
    const swiss = { country: 'CH', tinState: 'CH', tin: '7561234567897' }
    const house = { ...emptyDeal('property'), quarters: quarters(500), property: { ...emptyDeal('property').property!, city: 'Wanaka', country: 'NZ' } }
    expect(reportable(person('1', { ...swiss, deals: [house] }), ['NZ']).deals).toHaveLength(1)
    expect(reportable(person('1', { ...swiss, deals: [house] }), ['GB']).deals).toEqual([])
    expect(reportable(person('1', { ...swiss, tinState: 'GB' }), ['GB']).deals).toHaveLength(1)
  })
  test('Betriebsstätten zählen nur in der EU und in diesen Staaten (§ 14 Abs. 3 Nr. 6 PStTG)', () => {
    const p = data(person('A1'), firm('A2', { branches: ['CH', 'FR', 'GB'] }), british)
    const without = platformFile(p, 2026, null, now, id)!
    expect(without.xml).toContain('<dpi:PermanentEstablishment>FR</dpi:PermanentEstablishment>')
    expect(without.xml).not.toMatch(/PermanentEstablishment>(GB|CH)</)
    expect(without.sent.sellers.map((s) => s.id)).toEqual(['A1', 'A2'])
    const all = platformFile({ ...p, agreement: listed }, 2027, null, now, id)!
    expect(valid(all.xml, 'dpi/DPIXML_v1.0.xsd')).toBe('validates')
    expect(all.xml).toContain('<dpi:PermanentEstablishment>GB</dpi:PermanentEstablishment>')
    expect(all.xml).not.toContain('<dpi:PermanentEstablishment>CH</dpi:PermanentEstablishment>')
    expect(all.xml).toContain('<dpi:ResCountryCode>GB</dpi:ResCountryCode>')
    expect(all.sent.sellers.map((s) => s.id)).toEqual(['A1', 'A2', 'G1'])
  })
  test('kommt ein Staat später dazu, meldet die nächste Datei die neuen Anbieter', () => {
    const p = { ...data(person('A1'), british), agreement: { date: '2027-03-01', states: ['NZ'] } }
    const first = platformFile(p, 2027, null, now, id)!
    expect(first.sent.sellers.map((s) => s.id)).toEqual(['A1'])
    const more = platformFile({ ...p, agreement: listed }, 2027, first.sent, now, id)!
    expect([more.kind, more.sent.sellers.map((s) => s.id)]).toEqual(['more', ['A1', 'G1']])
  })
  test('fällt ein Staat weg, wird berichtigt, was schon gemeldet ist', () => {
    const p = { ...data(person('A1'), firm('A2', { branches: ['FR', 'GB'] }), british), agreement: listed }
    const first = platformFile(p, 2027, null, now, id)!
    expect(platformFile(p, 2027, first.sent, now, id)).toBeNull()
    const without = { ...p, agreement: { ...listed, states: listed.states.filter((s) => s !== 'GB') } }
    expect(nextPlatformFile(without, first.sent, 2027)).toBe('correction')
    // The seller there goes, and so does the one with a permanent establishment there, to be reported anew
    const fix = platformFile(without, 2027, first.sent, now, id)!
    expect([fix.kind, fix.sent.sellers.map((s) => s.id)]).toEqual(['correction', ['A1']])
    expect(fix.xml.match(/>OECD3</g)).toHaveLength(2)
    const more = platformFile(without, 2027, fix.sent, now, id)!
    expect([more.kind, more.sent.sellers.find((s) => s.id === 'A2')!.branches]).toEqual(['more', ['FR']])
  })
  test('eine Datei von früher, die noch eine Betriebsstätte außerhalb der EU nennt, braucht keine Berichtigung', () => {
    const p = data(firm('A2', { branches: ['CH', 'FR'] }))
    const first = platformFile(p, 2026, null, now, id)!
    expect(platformFile(p, 2026, { ...first.sent, sellers: p.sellers }, now, id)).toBeNull()
  })
  test('ohne Tag der Bekanntmachung fehlt etwas', () => {
    expect(platformProblems({ ...data(british), agreement: { date: null, states: ['GB'] } }).join()).toContain('Drittstaaten')
    expect(platformProblems({ ...data(british), agreement: listed })).toEqual([])
  })
  test('die eingelesene Liste behält alle Betriebsstätten', () => {
    const row = (values: Record<string, string>) => sellerHead.map((h) => values[h] ?? '')
    expect(readSellers([sellerHead, row({ Anbieternummer: '1', Art: 'Firma', Name: 'A GmbH', Tätigkeit: 'Dienstleistung', Betriebsstätten: 'fr, gb/keine' })])[0]!.branches).toEqual(['FR', 'GB'])
  })
})

describe('Datei nach dem amtlichen Datensatz 1.2 (Kommunikationshandbuch 1.8)', () => {
  const start = data(person('A1'), firm('A2', { branches: ['FR'], deals: [{ ...emptyDeal('property'), quarters: quarters(100, 200, 300, 400), property: { street: 'Strandweg 2', zip: '23730', city: 'Neustadt', country: 'DE', register: 'Blatt 12', kind: 'DPI905', other: '', days: 120 } }, { ...emptyDeal('transport'), quarters: quarters(80) }] }))
  const first = platformFile(start, 2026, null, now, id)!
  test('Erstmeldung mit allen Anbietern', () => {
    expect(platformProblems(start)).toEqual([])
    expect(valid(first.xml, 'dpi/DPIXML_v1.0.xsd')).toBe('validates')
    expect(first.kind).toBe('first')
    expect(first.xml).toContain('<dpi:MessageTypeIndic>DPI401</dpi:MessageTypeIndic>')
    expect(first.xml).toMatch(/<dpi:MessageRefId>DE2026DE-id-\d+</)
    expect(first.xml).toContain('<dpi:ReportingPeriod>2026-12-31</dpi:ReportingPeriod>')
    // Beträge in ganzen Zahlen: 1.200,40 € → 1200, 900,50 € → 901
    expect(first.xml).toContain('<dpi:ConsQ1 currCode="EUR">1200</dpi:ConsQ1>')
    expect(first.xml).toContain('<dpi:ConsQ2 currCode="EUR">901</dpi:ConsQ2>')
    expect(first.xml).toContain('<dpi:PermanentEstablishment>FR</dpi:PermanentEstablishment>')
    expect(first.xml).toContain('<dpi:Name>Ferien &amp; Meer GmbH</dpi:Name>')
  })
  test('unverändert gibt es keine weitere Datei', () => {
    expect(platformFile(start, 2026, first.sent, now, id)).toBeNull()
  })
  test('Berichtigung mit OECD2, Bezug auf die erste Nummer, Plattform mit OECD0', () => {
    const changed = { ...start, sellers: [person('A1', { city: 'Lübeck' }), start.sellers[1]!, person('A3')] }
    const fix = platformFile(changed, 2026, first.sent, now, id)!
    expect(valid(fix.xml, 'dpi/DPIXML_v1.0.xsd')).toBe('validates')
    expect(fix.kind).toBe('correction')
    expect(fix.xml).toContain('DPI402')
    expect(fix.xml).toContain('<stf:DocTypeIndic>OECD0</stf:DocTypeIndic>')
    expect(fix.xml).toContain(`<stf:CorrDocRefId>${first.sent.refs['s:A1']}</stf:CorrDocRefId>`)
    // Neue und berichtigte Daten dürfen nicht in einer Datei stehen, A3 folgt danach.
    expect(fix.xml).not.toContain('OECD1<')
    const more = platformFile(changed, 2026, fix.sent, now, id)!
    expect(more.kind).toBe('more')
    expect(more.xml).toContain('DPI401')
    expect(more.xml.match(/<dpi:ReportableSeller>/g)).toHaveLength(1)
    expect(more.xml).toContain(first.sent.refs.operator!)
    expect(platformFile(changed, 2026, more.sent, now, id)).toBeNull()
  })
  test('ein anderer Staat der Ansässigkeit: erst löschen, dann neu melden (Nr. 3.5.1)', () => {
    const moved = { ...start, sellers: [person('A1', { country: 'AT', tinState: 'AT', tin: '123456789' }), start.sellers[1]!] }
    const gone = platformFile(moved, 2026, first.sent, now, id)!
    expect(gone.xml).toContain('<stf:DocTypeIndic>OECD3</stf:DocTypeIndic>')
    expect(gone.xml).toContain('<dpi:ResCountryCode>DE</dpi:ResCountryCode>')
    expect(platformFile(moved, 2026, gone.sent, now, id)!.kind).toBe('more')
  })
  test('fällt der letzte Anbieter weg, wird auch die Plattform gelöscht (Regel 20040)', () => {
    const none = platformFile({ ...start, sellers: [] }, 2026, first.sent, now, id)!
    expect(none.kind).toBe('delete')
    expect(none.xml.match(/>OECD3</g)).toHaveLength(3)
    expect(platformFile(start, 2026, none.sent, now, id)!.kind).toBe('first')
  })
})

test('was fehlt, steht beim Anbieter: Steuernummer, Geburtsdatum, Platzhalter', () => {
  const problems = platformProblems(data(person('A1', { tin: '12345678910' }), person('A2', { birthDate: '1900-01-01' }), person('A3', { tin: '' }), firm('A4', { tin: '' })))
  expect(problems.find((p) => p.includes('A1'))).toContain('Steuer-ID')
  expect(problems.find((p) => p.includes('A2'))).toContain('Geburtsdatum')
  expect(problems.find((p) => p.includes('A3'))).toContain('Geburtsort')
  expect(problems.find((p) => p.includes('A4'))).toContain('Steuernummer')
})

test('Liste einlesen: eine Zeile je Tätigkeit, dieselbe Nummer gehört zusammen', () => {
  const at = (name: string) => sellerHead.indexOf(name)
  const row = (values: Record<string, string>) => { const r = sellerHead.map(() => ''); for (const [k, v] of Object.entries(values)) { expect(at(k)).toBeGreaterThanOrEqual(0); r[at(k)] = v } return r }
  const own = { Anbieternummer: '77', Art: 'Person', Vorname: 'Mia', Name: 'Beispiel', Geburtsdatum: '04.05.1990', 'Steuer-ID oder Steuernummer': '86 095 742 719', Ort: 'Kiel' }
  const list = readSellers([sellerHead, row({ ...own, Tätigkeit: 'Waren', 'Vergütung 1. Quartal': '1.200,40', 'Geschäfte 1. Quartal': '31' }), row({ Anbieternummer: '77', Tätigkeit: 'Immobilie', 'Objekt Ort': 'Plön', 'Vergütung 4. Quartal': '300' }), row({ Anbieternummer: '78', Art: 'Firma', Name: 'X GmbH', Tätigkeit: 'Dienstleistung', 'Vergütung 2. Quartal': '10' })])
  expect(list).toHaveLength(2)
  expect(list[0]).toMatchObject({ id: '77', kind: 'person', birthDate: '1990-05-04', tin: '86095742719', tinState: 'DE', country: 'DE' })
  expect(list[0]!.deals.map((d) => [d.activity, d.quarters[0]!.pay, d.quarters[0]!.deals, d.quarters[3]!.pay, d.property?.city])).toEqual([['goods', 120_040, 31, 0, undefined], ['property', 0, 0, 30_000, 'Plön']])
  expect(() => readSellers([['Name', 'Ort'], ['a', 'b']])).toThrow('Anbieternummer')
  expect(() => readSellers([sellerHead, row({ ...own, Tätigkeit: 'Zauberei' })])).toThrow('Zeile 2')
})
