/** Unbedenklichkeitsbescheinigungen of the insurers (§ 108b SGB IV). Expected values: Grundsätze of 20 May 2025, 2 to 4, and their Anlagen 1 and 2. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { XMLParser } from 'fast-xml-parser'
import { latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { answerSchemas, readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { checkXmlFile } from '../../src/core/payroll/svXml.ts'
import { writeXml } from '../../src/core/payroll/xmlSchema.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => {
  w = await world()
  setSetting(w.db, 'firm', { name: 'Kanzlei Berg', street: 'Marktplatz 3', zip: '89073', city: 'Ulm' })
})
const make = (sender = '') => {
  const p = person(w.db, { settings: { companyNumber: '12345671' } })
  const clientId = p.client.id
  w.db.update('clients', clientId, { street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart', contact: 'Tom Test', phone: '0711 99', email: 'buero@example.org' })
  saveClientSetting(w.db, clientId, 'eubp', { sender, contact: { sex: 'W', name: 'Eva Muster', phone: '0711 123', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const call = (proc: string, input = {}) => w.call(`payroll.${proc}`, { clientId, ...input })
  const group = async () => (await call('svFiles', { month: '2027-01' })).groups.find((g: { procedure: string }) => g.procedure === 'clearance')
  /** Writes the file, hands it in and reads its records. */
  const send = async (): Promise<any[]> => {
    const g = await group()
    expect(g.findings).toEqual([])
    const id = await call('writeSvFile', { month: '2027-01', procedure: 'clearance', receiver: g.receiver })
    const text = w.db.value<string>('SELECT text FROM payFiles WHERE id = ?', [id])!
    expect(checkXmlFile('clearance', text)).toEqual([])
    await call('sentSvElsewhere', { id })
    return new XMLParser({ removeNSPrefix: true, parseTagValue: false, ignoreAttributes: false, isArray: (n) => n === 'UB_AG' }).parse(text).AGTOSV.Sendungs_Body.UB_AG
  }
  const list = async () => (await call('clearances')).orders as { insurer: string; createdAt: string; state: string }[]
  const read = (inner: object, id = 'b'.repeat(32)) =>
    importAnswers(w.db, getClient(w.db, clientId), readAnswers(latin1Bytes(writeXml(answerSchemas.clearance, {
      '@Versionsnummer': '2.0.0', SendungsHeaderSVTOAG: { '@Versionsnummer': '2.0.0', Vorlaufsatz: { Verfahrensmerkmal: 'AUB', Absendernummer: '64672791', Empfaengernummer: '12345671', Datum_Erstellung: '2027-01-08T08:00:00', Dateifolgenummer: '000001' } },
      Sendungs_Body: { Verfahren: { UB_KK: [{ '@Versionsnummer': '1.1.0', Steuerungsdaten: { Absendernummer: '64672791', Empfaengernummer: '12345671', Datum_Erstellung: '2027-01-08T08:00:00', Datensatz_ID: id, Aktenzeichen_Verursacher: '1', ...(inner as { ref: object }).ref }, Angaben_AG: { Hauptbetriebsnummer: '12345671' }, ...(inner as { data: object }).data }] } },
    }))), 1)
  return { ...p, clientId, call, group, send, list, read }
}
const insurer = '67450665'
const once = { insurers: [insurer], rhythm: '1', start: null, english: false }

describe('application', () => {
  test('once, by the employer itself, with an English copy', async () => {
    const p = make()
    expect((await p.call('clearances')).insurers).toMatchObject([{ id: insurer }])
    await p.call('saveClearances', { ...once, english: true })
    expect((await p.group()).receiver).toBe('64672791')
    const [r] = await p.send()
    expect(r.Steuerungsdaten).toMatchObject({ Absendernummer: '12345671', Empfaengernummer: insurer })
    expect([r.Angaben_AG, r.Angaben_Dienstleister, r.Anforderungsdaten]).toEqual([{ Hauptbetriebsnummer: '12345671', Kontaktdaten: { Name_Ansprechpartner: 'Tom Test', Telefon_Ansprechpartner: '0711 99', EMail_Ansprechpartner: 'buero@example.org' } }, undefined, { Anforderung: '1', Ausfertigung_Englisch: 'J' }])
    expect([(await p.list()).map((o) => o.state), await p.group()]).toEqual([['sent'], undefined])
  })
  test('a subscription from a day on, by the tax firm with its mandate, then revoked', async () => {
    const p = make('11100004')
    await expect(p.call('saveClearances', { ...once, rhythm: '3' })).rejects.toThrow('Beginn')
    await p.call('saveClearances', { ...once, rhythm: '3', start: '2027-02-01' })
    const form = new FormData()
    form.set('file', new File(['%PDF-1.4 mandate'], 'Vollmacht.pdf', { type: 'application/pdf' }))
    expect((await w.fetch(`payroll/${p.clientId}/import/clearance-proof`, { method: 'POST', body: form })).status).toBe(200)
    expect((await p.call('clearances')).proof).toMatchObject({ name: 'Vollmacht.pdf' })
    const [r] = await p.send()
    expect(r.Angaben_Dienstleister).toEqual({
      Name: 'Kanzlei Berg', Anschrift_Dienstleister: { Strasse: 'Marktplatz', Hausnummer: '3', Postleitzahl: '89073', Ort: 'Ulm' },
      Kontaktdaten: { Name_Ansprechpartner: 'Eva Muster', Telefon_Ansprechpartner: '0711 123', EMail_Ansprechpartner: 'lohn@example.de' }, Vollmacht: btoa('%PDF-1.4 mandate'),
    })
    expect(r.Anforderungsdaten).toEqual({ Anforderung: '3', Beginn_Abo: '2027-02-01' })
    const [order] = await p.list()
    await expect(p.call('saveClearances', { ...once, rhythm: '2', start: '2027-03-01' })).rejects.toThrow('läuft schon')
    await p.call('stopClearance', { insurer, createdAt: order!.createdAt, how: 'revoke' })
    expect((await p.list())[0]!.state).toBe('revoking')
    const [end] = await p.send()
    expect([end.Widerruf_Abo, end.Anforderungsdaten, end.Steuerungsdaten.Stornierung]).toEqual(['J', undefined, undefined])
    expect((await p.list())[0]!.state).toBe('revoked')
    await p.call('saveClearances', { ...once, rhythm: '2', start: '2027-03-01' })
  })
  test('a wrong one is cancelled with its id; an open one just goes', async () => {
    const p = make()
    await p.call('saveClearances', once)
    const [first] = await p.send()
    const [order] = await p.list()
    await expect(p.call('stopClearance', { insurer, createdAt: order!.createdAt, how: 'revoke' })).rejects.toThrow('Abonnement')
    await expect(p.call('removeClearance', { insurer, createdAt: order!.createdAt })).rejects.toThrow('schon abgegeben')
    await p.call('stopClearance', { insurer, createdAt: order!.createdAt, how: 'cancel' })
    const [back] = await p.send()
    expect([back.Steuerungsdaten.Stornierung, back.Anforderungsdaten]).toEqual([{ Stornokennzeichen: 'J', Datensatz_ID_Ursprungsmeldung: first.Steuerungsdaten.Datensatz_ID }, first.Anforderungsdaten])
    expect((await p.list())[0]!.state).toBe('cancelled')
    await p.call('saveClearances', once)
    await p.call('removeClearance', { insurer, createdAt: (await p.list()).find((o) => o.state === 'open')!.createdAt })
    expect((await p.list()).map((o) => o.state)).toEqual(['cancelled'])
  })
})

describe('answers', () => {
  const sent = async (data = once as object) => {
    const p = make()
    await p.call('saveClearances', data)
    const [r] = await p.send()
    return { ...p, ref: { Referenz_ID: r.Steuerungsdaten.Datensatz_ID as string } }
  }
  test('the certificate goes to the documents of the client', async () => {
    const p = await sent()
    p.read({ ref: p.ref, data: { Bescheinigung: btoa('%PDF-1.4 fine') } })
    // Its file number is that of the firm, not of an employee.
    expect(w.db.all('SELECT employeeId FROM payAnswers WHERE clientId = ?', [p.clientId])).toEqual([{ employeeId: null }])
    const [a] = await p.call('answers')
    expect([a.title, a.facts[0][1].length > 3, a.personal, a.options]).toEqual(['Unbedenklichkeitsbescheinigung', true, false, [{ key: 'paper', label: 'Bei den Unterlagen ablegen' }]])
    await p.call('decideAnswer', { id: a.id, option: 'paper' })
    expect(w.db.value<string>('SELECT name FROM documents WHERE clientId = ?', [p.clientId])).toMatch(/^Unbedenklichkeitsbescheinigung .*08\.01\.2027\.pdf$/)
  })
  test('refused, or the subscription ends', async () => {
    const p = await sent()
    p.read({ ref: p.ref, data: { Versagung_Bescheinigung: '4' } })
    expect([(await p.call('answers'))[0].facts[1], (await p.list())[0]!.state]).toEqual([['Grund', 'Die Vollmacht fehlt'], 'refused'])
    const q = await sent({ ...once, rhythm: '2', start: '2027-02-01' })
    q.read({ ref: q.ref, data: { Entfall_Abonnentenmodell: '2' } })
    expect((await q.list())[0]!.state).toBe('ended')
    await q.call('saveClearances', { ...once, rhythm: '2', start: '2027-05-01' })
  })
})
