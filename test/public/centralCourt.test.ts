import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { type CourtFile, centralCourtName, centralCourts, courtFile, type Identity, identityProblems, readAnswer, validNumber } from '../../src/core/public/centralCourt.ts'

const person: Identity = {
  person: true, firstName: 'Bernd', lastName: 'Lauer', birthName: '', birthDate: '1980-02-29', birthPlace: 'Hagen', gender: 1, trade: '', street: 'Am Bach', house: '4 a', zip: '58095', city: 'Hagen',
  legalForm: '', seat: '', registerCourt: '', registerKind: '', registerNr: '', guarded: false,
}
const company: Identity = { ...person, person: false, firstName: '', lastName: 'Lauer Bau GmbH', birthDate: null, birthPlace: '', legalForm: '221110', seat: 'Hagen', registerCourt: 'R2602', registerKind: 'HRB', registerNr: '4711' }
const id = 'a8f6b2c4-1d2e-4f3a-9b8c-0d1e2f3a4b5c'
const file: CourtFile = {
  kind: 'entry', version: '3.6.2', id, at: '2026-12-30T10:15:00', court: centralCourts.NW!, sender: { name: 'Stadt Musterstadt, Vollstreckungsstelle', place: 'Musterstadt' }, ref: 'V-2026-12',
  number: null, change: null, day: '2026-12-29', reason: 'absent', paper: '', again: false, debtor: person, program: { name: 'OpenKanzlei', version: '1.0' },
}
const list: CourtFile = { ...file, kind: 'assets', reason: null, paper: 'vermoegensverzeichnis.pdf' }
const number = 'R2602R00001468036'

test('jedes Land hat sein zentrales Vollstreckungsgericht', () => {
  expect(Object.keys(centralCourts)).toHaveLength(16)
  for (const state of Object.keys(centralCourts)) expect(centralCourtName(state), state).toBeString()
  expect(centralCourtName('NW')).toBe('Zentrales Vollstreckungsgericht Nordrhein-Westfalen')
  expect(centralCourtName('XX')).toBeNull()
})

test('eine neue Eintragung: neu als Nummer, überall dasselbe Aktenzeichen', () => {
  const xml = courtFile(file)
  expect(xml).toContain('<tns:verfahrensnummer>neu</tns:verfahrensnummer>')
  expect(xml).toContain('<tns:aktenzeichen.neu>true</tns:aktenzeichen.neu>')
  expect(xml.match(/V-2026-12/g)).toHaveLength(3)
  expect(xml).toContain('Nichtabgabe der Vermögensauskunft')
  expect(xml).toContain('<tns:geburtsdatum>1980-02-29</tns:geburtsdatum>')
  // 143 is the debtor; role number 1
  expect(xml).toMatch(/<tns:rollennummer>1<\/tns:rollennummer>[\s\S]*<code>143<\/code>/)
  expect(xml).not.toContain('korrekturLoeschung')
  expect(xml).not.toContain('auskunftssperre')
  expect(courtFile({ ...file, debtor: { ...person, guarded: true } })).toContain('<tns:auskunftssperre.vorhanden>true</tns:auskunftssperre.vorhanden>')
})

test('Korrektur und Löschung tragen die Nummer des Gerichts', () => {
  const xml = courtFile({ ...file, number, change: 'remove' })
  expect(xml).toContain(`<tns:verfahrensnummer>${number}</tns:verfahrensnummer>`)
  expect(xml).toContain('<code>Löschung</code>')
  expect(xml).not.toContain('>neu<')
  expect(() => courtFile({ ...file, number })).toThrow('Verfahrensnummer')
  expect(() => courtFile({ ...file, change: 'remove' })).toThrow('Verfahrensnummer')
})

test('das Vermögensverzeichnis nennt sein PDF', () => {
  const xml = courtFile(list)
  expect(xml).toContain('<tns:dokumentenname>vermoegensverzeichnis.pdf</tns:dokumentenname>')
  expect(xml).toContain('Neue Vermögensauskunft')
})

test('was die Gerichte zurückweisen, steht vorher da', () => {
  expect(identityProblems(person)).toEqual([])
  expect(identityProblems(company)).toEqual([])
  expect(identityProblems({ ...person, birthDate: null, house: '' })).toEqual(['das Geburtsdatum', 'die Hausnummer'])
  expect(identityProblems({ ...company, legalForm: '', registerCourt: 'Hagen' })).toEqual(['die Rechtsform', 'das Registergericht'])
  expect(identityProblems({ ...company, registerCourt: '', registerKind: '', registerNr: '' })).toEqual([])
  expect(() => courtFile({ ...file, debtor: { ...person, birthPlace: '' } })).toThrow('der Geburtsort')
})

const answer = (tag: string, code: string, extra = '') => `<?xml version="1.0"?><x:nachricht.vstr.antwort.${tag} xmlns:x="http://www.xjustiz.de"><x:nachrichtenkopf xjustizVersion="3.6.2"><x:erstellungszeitpunkt>2027-01-05T08:00:00</x:erstellungszeitpunkt>
<x:empfaenger><x:fremdeNachrichtenID>${id.toUpperCase()}</x:fremdeNachrichtenID></x:empfaenger></x:nachrichtenkopf><x:grunddaten><x:verfahrensdaten><x:verfahrensnummer>${number}</x:verfahrensnummer></x:verfahrensdaten></x:grunddaten>
<x:fachdaten><x:ergebnisDerVerarbeitung><x:ergebnis.code><code>${code}</code></x:ergebnis.code>${extra}</x:ergebnisDerVerarbeitung></x:fachdaten></x:nachricht.vstr.antwort.${tag}>`

test('die Antwort des Gerichts: eingetragen, zurückgestellt, abgewiesen', () => {
  expect(readAnswer(answer('0900004', '001 erfolgreich verarbeitet'))).toEqual({ kind: 'entry', answers: id, at: '2027-01-05', state: 'entered', code: '001', text: 'erfolgreich verarbeitet', number })
  expect(readAnswer(answer('0900007', '008 Widerspruch')).state).toBe('held')
  const refused = readAnswer(answer('0900007', '021 Verfahrensnummer ungültig', '<x:ergebnis.ergaenzenderFehlertext>Länge &amp; Stellen</x:ergebnis.ergaenzenderFehlertext>'))
  expect(refused).toMatchObject({ kind: 'assets', state: 'refused', code: '021', text: 'Verfahrensnummer ungültig. Länge & Stellen' })
  expect(() => readAnswer('<a/>')).toThrow('keine Antwort')
  expect(() => readAnswer(courtFile(file))).toThrow('nicht seine Antwort')
  expect(validNumber(number)).toBe(true)
  expect(validNumber('R2603R00001468036')).toBe(false)
  expect(validNumber('neu')).toBe(false)
})

/** Same folder as in test/legal/record.test.ts. */
const schemas = process.env.XJUSTIZ_SCHEMAS
describe.skipIf(!schemas || !existsSync(schemas) || !Bun.which('xmllint'))('Gegen die Schemas der BLK-AG IT-Standards', () => {
  test.each(['3.6.2', '4.0.0'])('XJustiz %s', async (version) => {
    const variants: CourtFile[] = [
      file, list, { ...file, debtor: company, reason: 'unpaid' }, { ...list, debtor: { ...company, legalForm: '112211', registerKind: 'HRA', trade: 'Niederlassung Süd' } }, { ...file, number, change: 'correctWrong', reason: 'hopeless' }, { ...list, number, change: 'remove', again: true },
      { ...file, debtor: { ...person, gender: 0, guarded: true, birthName: 'Ärmel', trade: 'Lauer Reisen', lastName: 'Öztürk-Łukasz' } },
    ]
    for (const [n, v] of variants.entries()) {
      const path = join(process.env.TMPDIR ?? '/tmp', `vstr-${process.pid}-${n}.xml`)
      await Bun.write(path, courtFile({ ...v, version }))
      const run = Bun.spawnSync(['xmllint', '--noout', '--schema', join(schemas!, version, 'xjustiz_0900_vollstreckung_3_3.xsd'), path])
      expect(run.stderr.toString().replace(path, 'x')).toContain('x validates')
    }
  })
})
