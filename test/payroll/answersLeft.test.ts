/** What stays of a file of answers when some of its records have found their client. */
import { expect, test } from 'bun:test'
import { latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { readAnswers, withoutAnswers } from '../../src/core/payroll/svAnswers.ts'
import { answerFile } from './answerFiles.ts'
import { member } from './transportWorld.ts'

const read = (bytes: Uint8Array) => readAnswers(bytes).answers
const left = (bytes: Uint8Array, gone: (company: string | null) => boolean) => withoutAnswers(bytes, read(bytes).filter((a) => gone(a.company)))
const text = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)

test('records with fixed positions: their lines go', () => {
  const file = latin1Bytes(answerFile('KKSAG', [member('a'), member('b', '87654322'), member('c', '99999999')]))
  const rest = left(file, (c) => c !== '99999999')
  expect(read(rest).map((a) => a.key)).toEqual(read(file).slice(2).map((a) => a.key))
  expect(text(rest)).toMatch(/^VOSZ.*\r\nDSKK.*\r\nNCSZ/)
  expect(withoutAnswers(file, [])).toEqual(file)
})
const xml = (records: string, encoding = 'ISO-8859-1') => `<?xml version="1.0" encoding="${encoding}"?><SVTOAG xmlns:a="urn:a"><Kopf><Verfahrensmerkmal>A1S</Verfahrensmerkmal><Absendernummer>64672791</Absendernummer><Empfaengernummer>12345671</Empfaengernummer></Kopf><Sendungs_Body>${records}</Sendungs_Body></SVTOAG>`
const decision = (id: string, company: string, who: string, kind = 'Bewilligung') => `<a:A1_${kind} art="1 &gt; 0">\n<a:Datensatz_ID>${id}</a:Datensatz_ID><a:Betriebsnummer_Verursacher>${company}</a:Betriebsnummer_Verursacher><a:Vorname>Zoë</a:Vorname><a:Familienname>${who}</a:Familienname></a:A1_${kind}>`
test('XML: the elements go, whatever their prefix, in either encoding', () => {
  const records = [decision('1', '12345671', 'Adler'), decision('2', '99999999', 'Conny'), decision('3', '12345671', 'Adler', 'Ablehnung'), decision('4', '99999999', 'Dora', 'Ablehnung')].join('')
  for (const [encoding, bytes] of [['ISO-8859-1', latin1Bytes(xml(records))], ['UTF-8', new TextEncoder().encode(xml(records, 'UTF-8'))]] as const) {
    const rest = left(bytes, (c) => c === '12345671')
    expect([encoding, read(rest).map((a) => [a.key, a.person.firstName, a.person.lastName])]).toEqual([encoding, [['a1:2', 'Zoë', 'Conny'], ['a1:4', 'Zoë', 'Dora']]])
    expect(text(rest)).not.toContain('Adler')
  }
})
test('a document that only looks like it has more records stays as it is', () => {
  const bytes = latin1Bytes(xml(`<!-- <a:A1_Bewilligung></a:A1_Bewilligung> -->${decision('1', '12345671', 'Adler')}${decision('2', '99999999', 'Conny')}`))
  expect(left(bytes, (c) => c === '12345671')).toEqual(bytes)
})
