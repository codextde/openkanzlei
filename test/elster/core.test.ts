import { expect, test } from 'bun:test'
import { annualVatPayload, nestFields } from '../../src/core/elster/annual.ts'
import { extensionPayload, specialPrepaymentPayload, vatAdvancePayload, wageTaxPayload } from '../../src/core/elster/anmeldung.ts'
import { readResult, readServerAnswer } from '../../src/core/elster/answer.ts'
import { envelope, pluginName, sendable } from '../../src/core/elster/envelope.ts'
import { readable } from '../../src/core/elster/readable.ts'
import { checkDigitFits, elsterTaxNumber, stateFormats, testTaxNumbers } from '../../src/core/elster/taxnumber.ts'
import { splitStreet, zmPayload } from '../../src/core/elster/zm.ts'
import { xml, type XmlNode } from '../../src/core/xml.ts'

const doc = await Bun.file(`${import.meta.dir}/../../docs/research/elster.md`).text()
/** Compares without indentation, so that the layout of the note does not matter. */
const flat = (text: string) => text.replace(/<!--.*?-->/gs, '').replace(/>\s+</g, '><').trim()
const block = (start: string) => {
  const from = doc.indexOf(start)
  expect(from).toBeGreaterThan(0)
  return flat(doc.slice(from, doc.indexOf('```', from)))
}
const body = (node: XmlNode) => flat(xml(node).replace(/^<\?xml.*\?>/, '')).replace('<Kz09>00000<', '<Kz09>12345<')

const sender = { name: 'Muster GmbH', street: 'Musterstr. 1', zip: '80331', city: 'München' }
const head = { taxNumber: '9198011310010', sender, created: '2027-02-08' }

test('UStVA message is the documented example, envelope included', () => {
  const payload = vatAdvancePayload({ ...head, period: '2027-01' }, { '66': 45025, '81': 1_000_000, '83': 151975, '86': 100_000 })
  const message = envelope({ type: 'UStVA', version: '2027', payload: xml(payload), manufacturerId: '12345', sender: 'Muster GmbH', ticket: '1', productVersion: '1.0.0', test: true })
  expect(flat(message)).toBe(block('<?xml version="1.0" encoding="UTF-8"?>\n<Elster'))
  expect(pluginName('UStVA', '2027')).toBe('UStVA_2027')
})

test('a real filing carries no test mark, texts are escaped', () => {
  const message = envelope({ type: 'ZM', version: '000005', payload: '<zm/>', manufacturerId: '12345', sender: 'Meier & Söhne <GbR>', ticket: 'x'.repeat(40), productVersion: '1', test: false })
  expect(message).not.toContain('Testmerker')
  expect(message).toContain('<DatenLieferant>Meier &amp; Söhne &lt;GbR&gt;</DatenLieferant>')
  expect(message).toContain('<Empfaenger id="L">BF</Empfaenger>')
  expect(message).toContain(`<NutzdatenTicket>${'x'.repeat(32)}</NutzdatenTicket>`)
  expect(sendable('LStB')).toBe(false)
})

test('extension and special prepayment follow § 48 UStDV messages', () => {
  const inner = (node: XmlNode) => body(node).match(/<Steuerfall>(.*)<\/Steuerfall>/)![1]
  expect(block('<!-- monthly filers')).toBe(`${inner(specialPrepaymentPayload({ ...head, period: '2027' }, 400_000))}${inner(extensionPayload({ ...head, period: '2027' }))}`)
})

test('LStA 2026 and the new structure of 2027', () => {
  const values = { '42_lfdJahr': 128933, '42': 128933, '48': 128933, '49': 0, '62_lfdJahr': 10314, '62': 10314, '83': 139247, '86': 3 }
  expect(body(wageTaxPayload({ ...head, period: '2026-11', created: '2026-12-08' }, values))).toBe(block('<Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/lsta/v2026"'))
  expect(body(wageTaxPayload({ ...head, period: '2027-01' }, values))).toBe(block('<Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/lsta/v2027"'))
  expect(() => wageTaxPayload({ ...head, period: '2027-01' }, { ...values, '41': 2000 })).toThrow('noch nicht belegt')
})

test('ZM message for ERiC', () => {
  expect(body(zmPayload({ period: '2027-01', vatId: 'DE123456788', business: { ...sender } }, [{ vatId: 'ATU12345678', kind: 'L', amount: 1_250_000 }]))).toBe(block('<zm xmlns='))
  expect(splitStreet('Straße des 17. Juni 135a')).toEqual({ street: 'Straße des 17. Juni', number: '135', addition: 'a' })
  expect(splitStreet('Am Markt')).toEqual({ street: 'Am Markt', number: null, addition: null })
})

test('annual return nests fields by path, taxes with a comma, Vorsatz last', () => {
  const text = body(annualVatPayload({ year: 2026, taxNumber: '9198011310010', business: sender, sender, created: '2027-03-01', cashBasis: false }, { E3003303: 1_000_000, E3003304: 190_000 }))
  expect(text).toContain('<Umsaetze><Tabelle><Ums_allg><E3003303>10000</E3003303><E3003304>1900,00</E3003304></Ums_allg></Tabelle></Umsaetze>')
  expect(text).toMatch(/^<E50 xmlns="http:\/\/finkonsens.de\/elster\/elstererklaerung\/ust\/e50\/v2026" version="2026"><USt2A>/)
  expect(text).toEndWith(`${doc.match(/<Vorsatz>[\s\S]*?<\/Vorsatz>/)![0].replace(/>\s+</g, '><')}</E50>`)
  expect(nestFields([{ path: 'A/B', id: 'x', text: 1 }, { path: 'A/C', id: 'y', text: 2 }, { path: 'A/B', id: 'z', text: 3 }]).length).toBe(1)
})

test('tax numbers of all states become 13 digits and their check digits fit', () => {
  for (const s of stateFormats) {
    expect(elsterTaxNumber(s.example.state, s.land)).toBe(s.example.elster)
  }
  for (const number of [...testTaxNumbers, '1096081508187', '3096095864199', '5192070000196']) expect([number, checkDigitFits(number)]).toEqual([number, true])
  expect(checkDigitFits('9198011310011')).toBe(false)
  expect(elsterTaxNumber('53 815 08158', 'HE')).toBe('2653081508158')
  expect(elsterTaxNumber('815/08152', 'BY', '9198')).toBe('9198081508152')
  expect(elsterTaxNumber('12/345', 'BW')).toBeNull()
})

test('figures are readable with the words of the form', () => {
  const lines = readable('UStVA', '2026', xml(vatAdvancePayload({ ...head, period: '2026-Q4' }, { '81': 1_000_000, '83': 190_000 }, { '10': '1' })))
  expect(lines).toContainEqual({ code: '81', label: 'Steuerpflichtige Umsätze zum Steuersatz von 19 %', value: '10.000 €', line: 13, key: 'Kz81', cents: 1_000_000 })
  expect(lines.find((l) => l.code === '10')?.value).toBe('Ja')
  expect(lines.find((l) => l.label === 'Zeitraum')?.value).toBe('44')
})

test('answers of ERiC and the server', () => {
  const result = readResult(`<?xml version="1.0"?><EricBearbeiteVorgang xmlns="http://www.elster.de/EricXML/1.2/EricBearbeiteVorgang"><FehlerRegelpruefung><Nutzdatenticket>1</Nutzdatenticket><Feldidentifikator>Kz83</Feldidentifikator><Text>Kz 83 fehlt.</Text></FehlerRegelpruefung><Hinweis><Text>W-IdNr. fehlt.</Text></Hinweis></EricBearbeiteVorgang>`)
  expect(result).toEqual({ errors: [{ field: 'Kz83', text: 'Kz 83 fehlt.' }], hints: [{ field: null, text: 'W-IdNr. fehlt.' }] })
  const answer = readServerAnswer(`<Elster xmlns="http://www.elster.de/elsterxml/schema/v11"><TransferHeader version="11"><TransferTicket>et0012</TransferTicket><RC><Rueckgabe><Code>0</Code><Text/></Rueckgabe></RC></TransferHeader><DatenTeil><Nutzdatenblock><NutzdatenHeader><RC><Rueckgabe><Code>41040201</Code><Text>Doppelt</Text></Rueckgabe></RC></NutzdatenHeader></Nutzdatenblock></DatenTeil></Elster>`)
  expect(answer).toEqual({ ticket: 'et0012', codes: [{ code: '41040201', text: 'Doppelt' }] })
  expect(readServerAnswer('kaputt <')).toEqual({ ticket: null, codes: [] })
})
