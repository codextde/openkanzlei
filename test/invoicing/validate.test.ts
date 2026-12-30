import { expect, test } from 'bun:test'
import { buildCii } from '../../src/core/einvoice/cii.ts'
import { type Finding, profileOf, validate } from '../../src/core/einvoice/validate.ts'
import { mutate } from './official/mutants.ts'
import { cases, cii, ubl, xrechnung } from './official/small.ts'
import { samples } from './samples.ts'

const label = (f: Finding) => (f.severity === 'error' ? f.rule : `${f.rule} ${f.severity}`)
const rules = (xml: string) => [...new Set(validate(xml).map(label))].sort()
const errors = (xml: string) => validate(xml).filter((f) => f.severity === 'error')

// What each case has to yield was checked with the KoSIT validator, see official.ts.
test.each(cases)('%s', (_, xml, expected) => expect(rules(xml)).toEqual([...expected].sort()))

test('every rule is broken by a case of its family', () => {
  const families = new Set(cases.flatMap(([, , ids]) => ids.map((id) => id.replace(/ .*/, '').replace(/-?\d.*$/, ''))))
  for (const family of ['BR', 'BR-CO', 'BR-DEC', 'BR-S', 'BR-Z', 'BR-E', 'BR-AE', 'BR-IC', 'BR-G', 'BR-O', 'BR-AF', 'BR-AG', 'BR-B', 'BR-CL', 'BR-DE', 'BR-DE-TMP', 'BR-TMP', 'BR-DEX', 'BR-DE-CVD', 'PEPPOL-EN', 'UBL-SR', 'UBL-DT', 'UBL-CR', 'CII-SR', 'CII-DT', 'XSD']) expect(families).toContain(family)
})

test('a finding says what is wrong, in German, and where', () => {
  expect(validate(cii.replace('<ram:GrandTotalAmount>285.60', '<ram:GrandTotalAmount>286.60'))).toContainEqual({
    rule: 'BR-CO-15', severity: 'error', message: 'Der Gesamtbetrag mit Umsatzsteuer (BT-112) ist 286,60. Nettobetrag plus Umsatzsteuer ergibt 285,60.',
    path: '/rsm:CrossIndustryInvoice/rsm:SupplyChainTradeTransaction/ram:ApplicableHeaderTradeSettlement/ram:SpecifiedTradeSettlementHeaderMonetarySummation/ram:GrandTotalAmount',
  })
  const second = ubl.replace('>1</cbc:InvoicedQuantity>', '></cbc:InvoicedQuantity>')
  expect(validate(second).find((f) => f.rule === 'XSD')?.path).toBe('/Invoice/cac:InvoiceLine[2]/cbc:InvoicedQuantity')
  for (const f of cases.flatMap(([, xml]) => validate(xml))) {
    expect(f.message).toMatch(/^[A-ZÄÖÜ].*\.$/s)
    expect(f.message).not.toContain('!')
    expect(f.path).toStartWith('/')
  }
})

test('every invoice we write ourselves passes', () => {
  for (const [name, invoice] of Object.entries(samples)) for (const format of ['zugferd', 'xrechnung'] as const) expect({ name, format, errors: errors(buildCii(invoice, format)) }).toEqual({ name, format, errors: [] })
})

const with24 = (id: string) => cii.replace(xrechnung, id)
test.each([
  ['urn:cen.eu:en16931:2017', 'EN 16931', true, []],
  [xrechnung, 'XRechnung 3.0', true, []],
  ['urn:cen.eu:en16931:2017#compliant#urn:xoev-de:kosit:standard:xrechnung_2.3', 'XRechnung 2.3', true, ['PROFIL']],
  ['urn:factur-x.eu:1p0:minimum', 'Factur-X/ZUGFeRD MINIMUM', false, ['PROFIL']],
  ['urn:factur-x.eu:1p0:basicwl', 'Factur-X/ZUGFeRD BASIC WL', false, ['PROFIL']],
  ['urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic', 'Factur-X/ZUGFeRD BASIC', true, ['PROFIL info']],
  ['urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended', 'Factur-X/ZUGFeRD EXTENDED', true, ['PROFIL info']],
  ['urn:cen.eu:en16931:2026', 'EN 16931:2026', true, ['PROFIL']],
  [' urn:cen.eu:en16931:2017 ', 'EN 16931', true, ['PROFIL']],
  ['etwas anderes', 'unbekannt', false, ['PROFIL']],
] as const)('profile %s', (id, name, full, expected) => {
  expect(profileOf(with24(id))).toMatchObject({ syntax: 'cii', id, name, full })
  expect(rules(with24(id))).toEqual([...expected])
})

test('rules that EXTENDED replaces by its own are only a hint there', () => {
  const wrong = (id: string) => with24(id).replace('<ram:LineTotalAmount>250.00', '<ram:LineTotalAmount>251.00')
  expect(rules(wrong('urn:cen.eu:en16931:2017'))).toEqual(['BR-CO-10', 'BR-CO-13'])
  expect(rules(wrong('urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended'))).toEqual(['BR-CO-10 warning', 'BR-CO-13 warning', 'PROFIL info'])
})

test.each([
  ['', 'XML'], ['Rechnung Nr. 1', 'XML'], ['%PDF-1.7', 'XML'], ['<Invoice>', 'XML'], ['<a></b>', 'XML'], ['<a>&unbekannt;</a>', 'XML'], [ubl.slice(0, 900), 'XML'],
  [`<!DOCTYPE Invoice [<!ENTITY x SYSTEM "file:///etc/passwd">]>${ubl.replace(/^<\?.*\?>/, '')}`, 'XML'],
  ['<html/>', 'PROFIL'], ['<Invoice/>', 'PROFIL'], ['<rsm:CrossIndustryDocument xmlns:rsm="urn:ferd:CrossIndustryDocument:invoice:1p0"/>', 'PROFIL'],
])('one finding for what is no e-invoice: %#', (xml, rule) => {
  expect(rules(xml)).toEqual([rule])
  expect(validate(xml)).toHaveLength(1)
  expect(profileOf(xml).full).toBe(false)
})

test('never throws, whatever is missing or broken', () => {
  for (const base of [ubl, cii]) {
    const broken = [...mutate(base)].map((m) => m.xml).filter((_, n) => n % 7 === 0)
    for (let at = 0; at < base.length; at += 211) broken.push(base.slice(0, at) + base.slice(at + 13))
    for (const xml of broken) for (const f of validate(xml)) expect(f.rule).toMatch(/^[A-Z]/)
  }
}, 30_000)

test('takes far less than 50 ms', () => {
  for (const xml of [ubl, cii]) {
    const times = Array.from({ length: 20 }, () => {
      const start = performance.now()
      validate(xml)
      return performance.now() - start
    })
    // The fastest run: the others may only have waited for a busy machine.
    expect(Math.min(...times)).toBeLessThan(10)
  }
})
