import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { filingFaults, filingName } from '../../src/core/legal/filing.ts'
import lists from '../../src/data/recht/xjustiz.json'
import { courtOf, courts, type FilingRecord, filingRecord, official, rolePairs, standardOn } from '../../src/core/legal/xjustiz.ts'
import { periodsAfter, readRecord } from '../../src/core/legal/xjustizRead.ts'
import { periodRule } from '../../src/core/legal/periods.ts'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const record: FilingRecord = {
  version: '3.6.2', id: uuid(1), at: '2026-12-30T09:15:00.000Z', sender: 'Kanzlei Muster & Partner', ownRef: '012/26', court: 'K1100', reference: { number: '3 O 1/26' }, area: '047', title: 'Holzwerk Nord GmbH ./. Säumig', subject: 'Kaufpreis „Eiche“ – Rest', urgent: true, roles: 'claim', answering: true,
  lawyer: { company: true, name: 'Kanzlei Muster & Partner', person: 'Dr. Vera Muster', street: 'Hauptstraße', houseNumber: '1 a', zip: '74523', city: 'Schwäbisch Hall' },
  clients: [{ company: false, name: 'Säumig', firstName: 'Dr. Karl 3.' }, { company: false, name: 'Şahin-Łukasz', firstName: 'Zoë' }], opponents: [{ company: true, name: 'Holzwerk Nord GmbH', street: 'Weg', houseNumber: '1', zip: '20095', city: 'Hamburg' }], opponentLawyers: [{ company: true, name: 'Rechtsanwältin Petra Sonntag', ref: '311/26 S' }], others: [{ company: true, name: 'Dritte AG' }],
  documents: [{ id: uuid(2), file: '01_Klageerwiderung_012_26.pdf', title: 'Klageerwiderung', kind: '003', date: '2026-12-30' }, { id: uuid(3), file: '02_Anlage_1_Vertrag.pdf', title: 'Anlage 1: Vertrag', kind: '001', date: '2026-02-01' }], program: { name: 'OpenKanzlei', version: '1.0' },
}
const wanted = (xml: string, pattern: RegExp) => [...xml.matchAll(pattern)].map((m) => m[1])

test('XJustiz: 3.6.2 holds from 30.04.2026, 4.0.0 from 30.04.2027 (Übersicht der gültigen Versionen, xjustiz.justiz.de)', () => {
  expect(['2026-04-30', '2027-04-29', '2027-04-30', '2028-01-01'].map(standardOn)).toEqual(['3.6.2', '3.6.2', '4.0.0', '4.0.0'])
})
test('§ 2 Abs. 3 ERVV: court, file number, parties and subject stand in the record, and it lists every document', () => {
  const xml = filingRecord(record)
  expect(readRecord(xml)).toMatchObject({ version: '3.6.2', id: uuid(1), sender: 'Kanzlei Muster & Partner', theirRef: '012/26', ourRef: '3 O 1/26', area: '047', title: 'Holzwerk Nord GmbH ./. Säumig', urgent: true, documents: [{ files: ['01_Klageerwiderung_012_26.pdf'], title: 'Klageerwiderung', kind: '003' }, { files: ['02_Anlage_1_Vertrag.pdf'], kind: '001' }] })
  // The answering side is Beklagte(r) 028, the other one Kläger(in) 101, each lawyer 132 stands for a side.
  expect(wanted(xml, /rollenbezeichnung"[^>]*>\s*<code>(\d+)/g)).toEqual(['028', '028', '101', '132', '132', '151'])
  expect(wanted(xml, /<tns:ref\.rollennummer>(\d+)/g)).toEqual(['1', '2', '3'])
  expect(xml).toContain('<tns:vorname>Karl .</tns:vorname>')
  expect(xml).toContain('<tns:gegenstand>Kaufpreis &quot;Eiche&quot; - Rest</tns:gegenstand>')
  for (const [reference, tag] of [['new', 'neu'], ['unknown', 'unbekannt']] as const) expect(filingRecord({ ...record, reference })).toContain(`<tns:aktenzeichen.${tag}>true<`)
  expect(() => filingRecord({ ...record, court: 'X1' })).toThrow('Verzeichnis')
})
test('DIN 91379: signs the courts do not know become their plain letter or go', () => {
  expect(official('„Müller“ – 5 €\n… Łódź ﬁ 🙂 Ş')).toBe('"Müller" - 5 € ... Łódź fi Ş')
})
test('courts are found by their usual names, and never guessed', () => {
  for (const [name, code] of [['Landgericht Hamburg', 'K1100'], ['LG Hamburg', 'K1100'], ['BGH', 'A1000'], ['AG Stuttgart', 'B2609'], ['Amtsgericht Frankfurt am Main', 'M1201'], ['Landgericht Berlin', undefined], ['Gericht', undefined], ['', undefined]] as const) expect([name, courtOf(name)?.code]).toEqual([name, code])
  expect(Object.values(courts).filter((n) => /aufgelöst|^ZZ /.test(n))).toEqual([])
})
test('roles of the parties are ones of the official list', () => {
  for (const code of Object.values(rolePairs).flat()) expect(lists.roles).toHaveProperty(code)
})
test('names of files: 84 characters is the limit of the beA, 90 the one of Nr. 6 ERVB 2025', () => {
  expect(filingName(3, 'x'.repeat(200), 'pdf').length).toBe(84)
})
test('Nr. 1 ERVB 2025: a password stops the message; program code, embedded files and pages without text are named', () => {
  const clean = { broken: false, locked: false, script: false, embedded: [], pages: 3, scans: 0 }
  expect(filingFaults(clean)).toEqual([])
  expect(filingFaults({ ...clean, locked: true })).toMatchObject([{ stop: true }])
  expect(filingFaults({ ...clean, broken: true })).toMatchObject([{ stop: true }])
  expect(filingFaults({ ...clean, script: true, embedded: ['a.xml'], scans: 1 }).map((f) => [f.stop, f.text.slice(0, 30)])).toEqual([[false, 'enthält Programmcode (JavaScri'], [false, 'enthält eingebettete Dateien ('], [false, '1 von 3 Seiten sind nicht durc']])
})

/** Built after the structure of the standard, not taken from the official samples. */
const incoming = (version: '3.5.1' | '3.6.2' | '4.0.0') => {
  const head = version === '3.5.1'
    ? '<x:aktenzeichen.absender>4 O 217/26</x:aktenzeichen.absender><x:aktenzeichen.empfaenger>001/26 vm</x:aktenzeichen.empfaenger><x:auswahl_absender><x:absender.gericht><code>B2300</code></x:absender.gericht></x:auswahl_absender>'
    : '<x:absender><x:informationen><x:auswahl_kommunikationspartner><x:gericht><code>B2300</code></x:gericht></x:auswahl_kommunikationspartner></x:informationen><x:aktenzeichen>4 O 217/26</x:aktenzeichen></x:absender><x:empfaenger><x:auswahl_aktenzeichen><x:aktenzeichen.freitext>001/26 vm</x:aktenzeichen.freitext></x:auswahl_aktenzeichen></x:empfaenger>'
  const time = version === '4.0.0' ? '<x:terminsuhrzeit>10:30:00</x:terminsuhrzeit>' : '<x:auswahl_terminszeit><x:terminsuhrzeit>10:30:00</x:terminsuhrzeit></x:auswahl_terminszeit>'
  return `<?xml version="1.0"?><!-- <x:nachrichtenkopf xjustizVersion="9"> --><x:nachricht.gds.uebermittlungSchriftgutobjekte.0005005 xmlns:x="http://www.xjustiz.de"><x:nachrichtenkopf xjustizVersion="${version}">${head}<x:eigeneNachrichtenID>${uuid(7)}</x:eigeneNachrichtenID></x:nachrichtenkopf>
    <x:grunddaten><x:verfahrensdaten><x:instanzdaten><x:sachgebiet><code>047</code></x:sachgebiet><x:kurzrubrum>Muster ./. Beispiel</x:kurzrubrum></x:instanzdaten><x:terminsdaten><x:auswahl_terminsort><x:gerichtsort><x:raum>104</x:raum></x:gerichtsort></x:auswahl_terminsort><x:terminszeit><x:terminsdatum>2027-02-10</x:terminsdatum>${time}</x:terminszeit><x:terminsart><code>014</code></x:terminsart></x:terminsdaten></x:verfahrensdaten></x:grunddaten>
    <x:schriftgutobjekte><x:dokument><x:datumDesSchreibens>2026-12-01</x:datumDesSchreibens><x:xjustiz.fachspezifischeDaten><x:dokumentklasse><code>006</code></x:dokumentklasse><x:anzeigename>Urteil</x:anzeigename><x:datei><x:dateiname>../../Urteil.pdf</x:dateiname></x:datei><x:ruecksendungEEB.erforderlich>true</x:ruecksendungEEB.erforderlich></x:xjustiz.fachspezifischeDaten></x:dokument></x:schriftgutobjekte></x:nachricht.gds.uebermittlungSchriftgutobjekte.0005005>`
}
test('messages of the courts are read in the forms of 3.5, 3.6 and 4.0', () => {
  for (const version of ['3.5.1', '3.6.2', '4.0.0'] as const) {
    expect(readRecord(incoming(version))).toMatchObject({
      version, id: uuid(7), sender: 'Landgericht Heilbronn', court: 'B2300', theirRef: '4 O 217/26', ourRef: '001/26 vm', title: 'Muster ./. Beispiel', receipt: null,
      documents: [{ files: ['Urteil.pdf'], title: 'Urteil', kind: '006', date: '2026-12-01', receipt: true }], hearings: [{ at: '2027-02-10T10:30', kind: 'settlement', place: 'Raum 104' }],
    })
  }
  const back = `<nachricht.eeb.zuruecklaufend.2200007><nachrichtenkopf xjustizVersion="3.6.2"><absender><sonstige>Kanzlei Nord</sonstige></absender><empfaenger><fremdeNachrichtenID>${uuid(1)}</fremdeNachrichtenID></empfaenger></nachrichtenkopf><fachdaten>`
  expect(readRecord(`${back}<empfangsbestaetigung>2026-12-29</empfangsbestaetigung></fachdaten></nachricht.eeb.zuruecklaufend.2200007>`)).toMatchObject({ sender: 'Kanzlei Nord', answers: uuid(1), receipt: { day: '2026-12-29', refused: '' } })
  expect(readRecord(`${back}<stoerungsmeldung><stoerungsID><code>1</code></stoerungsID></stoerungsmeldung></fachdaten></nachricht.eeb.zuruecklaufend.2200007>`).receipt).toEqual({ day: null, refused: 'Zustellungsempfänger nicht am Verfahren beteiligt' })
  for (const bad of ['', '<a/>', 'x'.repeat(100)]) expect(() => readRecord(bad)).toThrow('XJustiz')
})
test('periods proposed for a paper of a court are ones the program knows', () => {
  const areas = ['010', '023', '026', '037', '047', '053', '054', '055', '056', '']
  const all = areas.flatMap((a) => ['001', '003', '006', '007', '017', '021'].flatMap((kind) => ['Urteil', 'Versäumnisurteil', 'Vollstreckungsbescheid', 'Strafbefehl', 'Berufungsbegründung'].flatMap((title) => ['Landgericht Ulm', 'Bundesgerichtshof Karlsruhe'].flatMap((sender) => periodsAfter({ kind, title }, a, sender)))))
  expect([...new Set(all)].filter((key) => !periodRule(key))).toEqual([])
  expect(periodsAfter({ kind: '006', title: 'Urteil' }, '047', 'Landgericht Heilbronn')[0]).toBe('berufung')
  expect(periodsAfter({ kind: '006', title: 'Urteil' }, '047', 'Oberlandesgericht Stuttgart')[0]).toBe('revision')
  expect(periodsAfter({ kind: '006', title: 'Versäumnisurteil' }, '053', 'Arbeitsgericht Heilbronn')).toEqual(['einspruchArbg'])
  expect(periodsAfter({ kind: '006', title: 'Urteil' }, '054', 'Finanzgericht Baden-Württemberg')).toEqual(['revisionFgo'])
})

/** Folder with the unpacked schemas from https://xjustiz.justiz.de/XJustiz-Versionen: XJUSTIZ_SCHEMAS/3.6.2/xjustiz_0005_nachrichten_3_2.xsd and XJUSTIZ_SCHEMAS/4.0.0/xjustiz_0005_nachrichten_4_0.xsd */
const schemas = process.env.XJUSTIZ_SCHEMAS
describe.skipIf(!schemas || !existsSync(schemas) || !Bun.which('xmllint'))('Gegen die Schemas der BLK-AG IT-Standards', () => {
  test.each([['3.6.2', 'xjustiz_0005_nachrichten_3_2.xsd'], ['4.0.0', 'xjustiz_0005_nachrichten_4_0.xsd']])('XJustiz %s', async (version, schema) => {
    const variants: FilingRecord[] = [{ ...record, version }, { ...record, version, reference: 'new', urgent: false, answering: false, roles: 'criminal', opponents: [], opponentLawyers: [], others: [], lawyer: { company: true, name: 'Vera Muster', person: '' }, subject: '\u0416 Ω 漢' + '…' }]
    for (const [n, v] of variants.entries()) {
      const path = join(process.env.TMPDIR ?? '/tmp', `xjustiz-${process.pid}-${n}.xml`)
      await Bun.write(path, filingRecord(v))
      const run = Bun.spawnSync(['xmllint', '--noout', '--schema', join(schemas!, version, schema), path])
      expect(run.stderr.toString().replace(path, 'x')).toContain('x validates')
    }
  })
})
