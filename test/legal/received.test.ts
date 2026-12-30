import { beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { today } from '../../src/core/dates.ts'
import { readRecord } from '../../src/core/legal/xjustizRead.ts'
import { renderPdf } from '../../src/server/pdf.ts'
import { type LegalWorld, legalWorld, refused } from './setup.ts'

setDefaultTimeout(60_000)
let l: LegalWorld
let page: Uint8Array
beforeAll(async () => {
  l = await legalWorld()
  page = await renderPdf({ content: ['Urteil im Namen des Volkes'] })
})
/** Our file numbers carry the year the matter was opened, here today. */
const yy = today().slice(2, 4)
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const key = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
/** An export of the beA after its handbook: attachments, the record and technical files. */
function exported(n: number, { ours = `001/${yy}`, theirs = '4 O 217/26', kind = '006', title = 'Urteil', wants = true, extra = '' } = {}) {
  const xml = `<tns:nachricht.gds.uebermittlungSchriftgutobjekte.0005005 xmlns:tns="http://www.xjustiz.de"><tns:nachrichtenkopf xjustizVersion="3.6.2"><tns:erstellungszeitpunkt>${today()}T08:00:00</tns:erstellungszeitpunkt><tns:absender><tns:informationen><tns:auswahl_kommunikationspartner><tns:gericht><code>K1100</code></tns:gericht></tns:auswahl_kommunikationspartner></tns:informationen><tns:aktenzeichen>${theirs}</tns:aktenzeichen><tns:eigeneNachrichtenID>${uuid(n)}</tns:eigeneNachrichtenID></tns:absender><tns:empfaenger><tns:auswahl_aktenzeichen><tns:aktenzeichen.freitext>${ours}</tns:aktenzeichen.freitext></tns:auswahl_aktenzeichen></tns:empfaenger></tns:nachrichtenkopf>
    <tns:grunddaten><tns:verfahrensdaten><tns:instanzdaten><tns:sachgebiet><code>047</code></tns:sachgebiet><tns:kurzrubrum>Meine GmbH ./. Holzwerk Nord GmbH</tns:kurzrubrum></tns:instanzdaten><tns:terminsdaten><tns:terminszeit><tns:terminsdatum>2099-02-10</tns:terminsdatum><tns:auswahl_terminszeit><tns:terminsuhrzeit>10:30:00</tns:terminsuhrzeit></tns:auswahl_terminszeit></tns:terminszeit><tns:terminsart><code>020</code></tns:terminsart></tns:terminsdaten></tns:verfahrensdaten></tns:grunddaten>
    <tns:schriftgutobjekte><tns:dokument><tns:xjustiz.fachspezifischeDaten><tns:dokumentklasse><code>${kind}</code></tns:dokumentklasse><tns:anzeigename>${title}</tns:anzeigename><tns:datei><tns:dateiname>01_Datei.pdf</tns:dateiname></tns:datei>${wants ? '<tns:ruecksendungEEB.erforderlich>true</tns:ruecksendungEEB.erforderlich>' : ''}</tns:xjustiz.fachspezifischeDaten></tns:dokument></tns:schriftgutobjekte>${extra}</tns:nachricht.gds.uebermittlungSchriftgutobjekte.0005005>`
  return zipSync({ 'xjustiz_nachricht.xml': strToU8(xml), '01_Datei.pdf': page, '01_Datei.pdf.p7s': strToU8('sig'), 'vhn.xml': strToU8('<vhn/>'), 'vhn.xml.p7s': strToU8('sig'), 'govello_1.xml': strToU8('<osci/>'), 'govello_1_VerificationReport.html': strToU8('<p>'), 'xjustiz_nachricht.html': strToU8('<p>') })
}
const send = async (bytes: Uint8Array, matters?: Record<string, number>, by: Pick<LegalWorld['w'], 'fetch'> = l.w) => {
  const form = new FormData()
  form.append('file', new File([bytes as BlobPart], 'Export.zip'))
  if (matters) form.append('matters', JSON.stringify(matters))
  const answer = await by.fetch('legal/messages', { method: 'POST', body: form })
  return { status: answer.status, ...((await answer.json()) as { error?: string; messages: { key: string; twin: string | null; matterId: number | null; known: boolean; receipt: boolean; files: string[] }[]; filed: { id: number; matterId: number }[]; known: number }) }
}
const matter = (id = l.id) => l.w.call('legal.matter', { id })

test('an exported message finds its matter by our file number, by the one of the court or not at all', async () => {
  const found = async (ours: string, theirs: string, by?: Pick<LegalWorld['w'], 'fetch'>) => (await send(exported(1, { ours, theirs }), undefined, by)).messages[0]
  expect(await found(`001/${yy}`, 'x')).toMatchObject({ twin: null, matterId: l.id, known: false, receipt: true, files: ['Urteil'] })
  expect((await found(`Unser Zeichen: 001/${yy}-VM`, 'x'))?.matterId).toBe(l.id)
  expect((await found('', '3 O 1/26'))?.matterId).toBe(l.id)
  for (const [ours, theirs] of [[`1001/${yy}`, '13 O 1/26'], ['', '']] as const) expect((await found(ours, theirs))?.matterId).toBeNull()
  // The matter of a client somebody does not look after stays hidden.
  expect((await found(`002/${yy}`, '', l.clerk))?.matterId).toBeNull()
  expect((await found(`002/${yy}`, ''))?.matterId).toBe(l.foreign)
  expect((await matter()).received).toEqual([])
})
test('filing: papers and the original go into the matter once; the Empfangsbekenntnis becomes a task', async () => {
  const [judgment, order] = [exported(1), exported(2, { kind: '008', title: 'Verfügung', wants: false })]
  const [both, plan] = [zipSync({ 'a.zip': judgment, 'b.zip': order }), { [key(judgment)]: l.id, [key(order)]: l.id }]
  expect((await send(both)).messages.map((m) => m.key)).toEqual(Object.keys(plan))
  expect(await send(both, plan)).toMatchObject({ status: 200, known: 0, filed: [{ matterId: l.id }, { matterId: l.id }] })
  const m = await matter()
  expect(m.documents.map((d: { title: string }) => d.title).sort()).toEqual(['Nachricht im Original, Landgericht Hamburg', 'Nachricht im Original, Landgericht Hamburg', 'Urteil', 'Verfügung'])
  expect(m.received.map((r: object) => r)).toMatchObject([{ title: 'Meine GmbH ./. Holzwerk Nord GmbH', receipt: false, periods: [] }, { sender: 'Landgericht Hamburg', reference: '4 O 217/26', receipt: true, servedOn: null, papers: 1, periods: ['berufung', 'revision', 'nzb'] }])
  expect(m.tasks).toMatchObject([{ title: `Empfangsbekenntnis an Landgericht Hamburg abgeben (001/${yy})`, status: 'open' }])
  expect(m.notes[0].text).toContain('Über beA von Landgericht Hamburg')
  expect(await send(both, plan)).toMatchObject({ filed: [], known: 2 })
  expect((await matter()).documents.length).toBe(4)
  // The export with its proofs comes out as it went in.
  const original = m.received[1].documentId
  expect(Object.keys(unzipSync(new Uint8Array(await (await l.w.fetch(`files/${l.mine.id}/${original}`)).arrayBuffer())))).toContain('vhn.xml.p7s')
})
test('§§ 517, 520 ZPO: the day of service starts the chosen periods and takes over the hearing', async () => {
  const [, judgment] = (await matter()).received
  await expect(l.w.call('legal.serve', { id: judgment.id, day: '2999-01-01', rules: [], hearings: [], userId: null })).rejects.toThrow('Zustellung')
  await expect(l.w.call('legal.serve', { id: judgment.id, day: '2026-11-02', rules: ['nein'], hearings: [], userId: null })).rejects.toThrow('Frist')
  await l.w.call('legal.serve', { id: judgment.id, day: '2026-11-02', rules: ['berufung', 'berufungsbegruendung'], hearings: [0, 7], userId: null })
  const m = await matter()
  // One month from 02.11.2026 is Wednesday 02.12.2026; two months end on Saturday 02.01.2027 and move to Monday (§ 222 Abs. 2 ZPO).
  expect(m.deadlines.map((d: { due: string }) => d.due)).toEqual(['2026-12-02', '2027-01-04'])
  expect(m.hearings).toMatchObject([{ at: '2099-02-10T10:30', kind: 'hearing', place: 'Landgericht Hamburg' }])
  expect(m.tasks[0].status).toBe('done')
  expect(m.received[1].servedOn).toBe('2026-11-02')
})
test('an Empfangsbekenntnis of the other side answers the message it belongs to', async () => {
  const { id } = await l.w.call('legal.saveMessage', { matterId: l.id, recipient: 'Landgericht Hamburg', safeId: null, reference: '3 O 1/26', subject: 'Replik', body: 'In der Sache nehmen wir Stellung.', documents: [], record: { court: 'K1100', reference: 'number', area: '047', roles: 'claim', answering: false, urgent: false, title: 'Meine ./. Nord', kinds: ['015'], personIds: [], clientIsPerson: false } })
  const files = unzipSync(new Uint8Array(await (await l.w.fetch(`legal/matters/${l.id}/messages/${id}/zip`)).arrayBuffer()))
  const sent = readRecord(strFromU8(files['xjustiz_nachricht.xml']!))
  const back = zipSync({ 'xjustiz_nachricht.xml': strToU8(`<nachricht.eeb.zuruecklaufend.2200007><nachrichtenkopf xjustizVersion="3.6.2"><absender><sonstige>Rechtsanwältin Sonntag</sonstige><eigeneNachrichtenID>${uuid(9)}</eigeneNachrichtenID></absender><empfaenger><fremdeNachrichtenID>${sent.id}</fremdeNachrichtenID></empfaenger></nachrichtenkopf><fachdaten><empfangsbestaetigung>2026-12-29</empfangsbestaetigung></fachdaten></nachricht.eeb.zuruecklaufend.2200007>`) })
  expect((await send(back)).messages[0]?.matterId).toBe(l.id)
  await send(back, { [key(back)]: l.id })
  expect((await matter()).notes[0].text).toBe('Empfangsbekenntnis von Rechtsanwältin Sonntag: zugestellt am 29.12.2026')
})
test('message to a court: record, brief and papers in one folder, every file listed under its name', async () => {
  const draft = await l.w.call('legal.messageDraft', { matterId: l.id })
  expect(draft).toMatchObject({ court: { code: 'K1100', name: 'Landgericht Hamburg' }, reference: 'number', area: '047', roles: 'claim', answering: false, title: 'Meine GmbH ./. Holzwerk Nord GmbH', parties: [{ id: 0, person: false }, { name: 'Holzwerk Nord GmbH', person: false }] })
  const [paper] = (await matter()).documents.filter((d: { title: string }) => d.title === 'Urteil')
  const base = { matterId: l.id, recipient: 'Landgericht Hamburg', safeId: null, reference: '3 O 1/26', subject: 'Klageerwiderung', body: 'Wir beantragen, die Klage abzuweisen.', documents: [paper.id] }
  const record = { court: 'K1100', reference: 'number', area: '047', roles: 'claim', answering: false, urgent: true, title: draft.title, kinds: ['003', '006'], personIds: [], clientIsPerson: false }
  for (const [change, message] of [[{ record: { ...record, kinds: ['003'] } }, 'Art'], [{ record: { ...record, court: 'K9' } }, 'Verzeichnis'], [{ reference: null, record }, 'Aktenzeichen']] as const) await expect(l.w.call('legal.saveMessage', { ...base, ...change })).rejects.toThrow(message)
  const { id } = await l.w.call('legal.saveMessage', { ...base, record })
  const load = async () => unzipSync(new Uint8Array(await (await l.w.fetch(`legal/matters/${l.id}/messages/${id}/zip`)).arrayBuffer()))
  const files = await load()
  const read = readRecord(strFromU8(files['xjustiz_nachricht.xml']!))
  expect(Object.keys(files).sort()).toEqual([`01_Klageerwiderung_001_${yy}.pdf`, '02_Anlage_1_Urteil.pdf', 'xjustiz_nachricht.xml'])
  expect(read.documents.flatMap((d) => d.files)).toEqual([`01_Klageerwiderung_001_${yy}.pdf`, '02_Anlage_1_Urteil.pdf'])
  expect(read).toMatchObject({ theirRef: `001/${yy}`, ourRef: '3 O 1/26', urgent: true, area: '047' })
  // Loaded again it is the same message.
  expect(readRecord(strFromU8((await load())['xjustiz_nachricht.xml']!)).id).toBe(read.id)
})
test('PDFs for a court: a password stops the message, embedded files are named', async () => {
  const locked = await renderPdf({ content: ['geheim'], ownerPassword: 'x', userPassword: 'y' } as Parameters<typeof renderPdf>[0])
  const limited = await renderPdf({ content: ['nur lesen'], ownerPassword: 'x', permissions: { printing: undefined } } as Parameters<typeof renderPdf>[0])
  const packed = await renderPdf({ content: ['mit Anhang'], files: { a: { src: `data:text/plain;base64,${btoa('hallo')}`, name: 'daten.xml' } } } as Parameters<typeof renderPdf>[0])
  const script = strToU8('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R/OpenAction<</S/JavaScript/JS(app.alert(1))>>>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]>>endobj\ntrailer<</Root 1 0 R>>')
  const form = new FormData()
  for (const [name, bytes] of [['locked.pdf', locked], ['limited.pdf', limited], ['packed.pdf', packed], ['script.pdf', script], ['broken.pdf', strToU8('%PDF-1.4 nichts')], ['clean.pdf', page]] as const) form.append('file', new File([bytes as BlobPart], name))
  const { ids } = (await (await l.w.fetch(`legal/matters/${l.id}/documents`, { method: 'POST', body: form })).json()) as { ids: number[] }
  const faults = (await l.w.call('legal.checkPapers', { matterId: l.id, ids })) as { name: string; stop: boolean; text: string }[]
  expect(faults.map((f) => [f.name, f.stop])).toEqual([['locked.pdf', true], ['limited.pdf', true], ['packed.pdf', false], ['script.pdf', false], ['broken.pdf', true]])
  expect(faults.map((f) => f.text)).toEqual([expect.stringContaining('Kennwort'), expect.stringContaining('Rechten'), expect.stringContaining('daten.xml'), expect.stringContaining('JavaScript'), expect.stringContaining('öffnen')])
  await expect(l.w.call('legal.saveMessage', { matterId: l.id, recipient: 'Landgericht Hamburg', safeId: null, reference: null, subject: 'Replik', body: 'Wir nehmen Stellung.', documents: [ids[0]] })).rejects.toThrow('Kennwort')
})
test('the sender chooses the id: two messages under one id are both there, with a word about it', async () => {
  const [court, other] = [exported(5, { title: 'Beschluss' }), exported(5, { title: 'Gruß' })]
  const { messages } = await send(zipSync({ 'a.zip': court, 'b.zip': other }))
  expect(messages.map((m) => [m.files, m.twin])).toEqual([[['Beschluss'], ''], [['Gruß'], '']])
  await send(other, { [key(other)]: l.id })
  expect((await send(court)).messages).toMatchObject([{ known: false, twin: `001/${yy}` }])
  expect(await send(court, { [key(court)]: l.id })).toMatchObject({ filed: [{ matterId: l.id }], known: 0 })
  expect((await send(court)).messages).toMatchObject([{ known: true }])
  // Somebody who does not see the matter does not hear of it.
  const [secret, copy] = [exported(6, { title: 'Geheim' }), exported(6, { title: 'Offen' })]
  await send(secret, { [key(secret)]: l.foreign })
  expect([(await send(copy)).messages[0]?.twin, (await send(copy, undefined, l.clerk)).messages[0]?.twin]).toEqual([`002/${yy}`, null])
})
test('files that are no message, and people without the right, get a sentence', async () => {
  for (const bytes of [page, zipSync({}), zipSync({ 'vhn.xml': strToU8('<a/>') }), zipSync({ 'xjustiz_nachricht.xml': strToU8('<a>'.repeat(50_000)) })]) expect(await send(bytes)).toMatchObject({ status: 400, error: expect.stringMatching(/beA|XJustiz|Archiv/) })
  const third = exported(3)
  expect(await send(third, { [key(third)]: l.foreign }, l.clerk)).toMatchObject({ status: 400, error: expect.stringMatching(refused) })
  for (const text of ['{', '[1]', '{"a":"b"}']) {
    const form = new FormData()
    form.append('file', new File([exported(3) as BlobPart], 'x.zip'))
    form.append('matters', text)
    expect((await l.w.fetch('legal/messages', { method: 'POST', body: form })).status).toBe(400)
  }
  await expect(l.clerk.call('legal.checkPapers', { matterId: l.foreign, ids: [1] })).rejects.toThrow(refused)
  await expect(l.clerk.call('legal.messageDraft', { matterId: l.foreign })).rejects.toThrow(refused)
})
