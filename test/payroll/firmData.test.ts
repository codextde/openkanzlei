/**
 * Data of the firm: DXBD for the Bundesagentur (§ 18i SGB IV; Gemeinsame Grundsätze § 28b SGB IV, Anlagen 11 to 14 from 2027) and DSAK for the employer's account
 * with a health insurer (Anlage 9, catalogue of 8 April 2025). Positions of the DSAK: head 400, DBGD 313, DBKO 202, DBDL 322, DBWU 18, DBSL 247.
 */
import { beforeAll, expect, test } from 'bun:test'
import type { FieldValues } from '../../src/core/payroll/recordFormat.ts'
import { latin1Bytes } from '../../src/core/payroll/recordFormat.ts'
import { confirmationOf, firmChange } from '../../src/core/payroll/firmNotice.ts'
import { readAnswers } from '../../src/core/payroll/svAnswers.ts'
import { checkSvFile, svLine } from '../../src/core/payroll/svRecords.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { answerViews, decideAnswer, importAnswers } from '../../src/server/modules/payroll/answers.ts'
import { type SvFileSettings, svFileSettings } from '../../src/server/modules/payroll/settings.ts'
import { svGroups, type SvItem, svItems } from '../../src/server/modules/payroll/svFiles.ts'
import { type World, world } from '../helpers.ts'
import { answerFile } from './answerFiles.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))
const aok = '67450665'
function firm(settings: Partial<SvFileSettings> = {}, payroll = {}) {
  const p = person(w.db, { record: { svNumber: '15070685C108', birthDate: '1985-06-07', sex: 'w', insurer: aok, start: '2026-01-01' }, settings: { companyNumber: '12345671', since: '2026-01', ...payroll } })
  w.db.update('clients', p.client.id, { name: 'Muster GmbH', street: 'Lange Str. 5', zip: '70173', city: 'Stuttgart' })
  saveClientSetting(w.db, p.client.id, 'eubp', { sender: '', contact: { sex: 'W', name: 'Eva Muster', phone: '0711 1234', email: 'lohn@example.de' }, reason: 1, questions: null, resultMail: '' })
  const client = () => getClient(w.db, p.client.id)
  const set = (change: Partial<SvFileSettings>) => saveClientSetting(w.db, p.client.id, 'svFiles', { ...svFileSettings(client()), ...change })
  set({ accident: { office: '15250094', firm: '123456789016001', institution: '' }, form: '35001', branch: '47811', ...settings })
  const items = (created: string, kind: 'firm' | 'employerAccount') => svItems(w.db, client(), created.slice(0, 7), created).filter((i) => i.about.what === kind)
  /** Writes what is ready and lets it arrive. */
  const send = (created: string, kind: 'firm' | 'employerAccount'): SvItem[] => {
    const ready = items(created, kind)
    for (const g of svGroups(w.db, client(), ready, created)) {
      expect(g.findings.filter((f) => f.code !== 'VOSZv44')).toEqual([])
      const fileId = w.db.insert('payFiles', { clientId: p.client.id, sender: '12345671', procedure: g.procedure, receiver: g.receiver, number: Number(created.slice(5, 10).replace('-', '')), content: JSON.stringify(g.items), text: g.text, createdAt: created })
      const sendingId = w.db.insert('svSendings', { clientId: p.client.id, fileId, test: 0, server: 'other', name: 'X', request: 'r', state: 'accepted', createdAt: created })
      for (const { id, who, title, about } of g.items) w.db.insert('svSent', { clientId: p.client.id, sendingId, record: id, who, title, about: JSON.stringify(about) })
    }
    return ready
  }
  const read = (bytes: Uint8Array) => importAnswers(w.db, client(), readAnswers(bytes), 1)
  const open = () => answerViews(w.db, client()).filter((a) => a.state === 'open')
  const take = (key: string | null) => decideAnswer(w.db, client(), open()[0]!.id, key, 1)
  return { ...p, client, set, items, send, read, open, take }
}
const xbd = (i: SvItem | undefined) => (i!.record as Record<string, any>).DXBD
const uuid = (id: string) => `00000000-0000-4000-8000-0000000000${id}`
/** An answer of the Bundesagentur. */
const dxbe = (id: string, reason: string, of: string | null, body = '') => new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?><SVTOAG><SendungsHeaderSVTOAG><Vorlaufsatz><Verfahrensmerkmal>XBE</Verfahrensmerkmal></Vorlaufsatz></SendungsHeaderSVTOAG><Sendungs_Body><Verfahren><DXBE><Abgabegrund>${reason}</Abgabegrund><Steuerungsdaten><Datum_Erstellung>2027-02-01T10:00:00</Datum_Erstellung><Datensatz_Id>${uuid(id)}</Datensatz_Id></Steuerungsdaten><Daten_Adressierung><Betriebsnummer_Beschaeftigungsbetrieb>12345671</Betriebsnummer_Beschaeftigungsbetrieb></Daten_Adressierung>${of ? `<Referenz_Id>${of}</Referenz_Id>` : ''}${body}</DXBE></Verfahren></Sendungs_Body></SVTOAG>`)
const finding = (code: string, hint = '') => `<Ba_Fehlermeldung><Ba_Fehlernummer>${code}</Ba_Fehlernummer>${hint ? `<Ba_Fehlerhinweis>${hint}</Ba_Fehlerhinweis>` : ''}</Ba_Fehlermeldung>`

test('Bundesagentur: once all of it from 2027 on, afterwards only what changes, with a day somebody enters', () => {
  const p = firm()
  expect(p.items('2026-12-30T10:00:00', 'firm')).toEqual([])
  const [first] = p.send('2027-01-10T10:00:00', 'firm')
  expect(xbd(first)).toMatchObject({ Abgabegrund: 'A01', Ereignisdatum: '2027-01-10', Daten_Beschaeftigungsbetrieb: { Name_Mit_Rechtsform_Beschaeftigungsbetrieb_Teil_1: 'Muster GmbH', Strasse_Beschaeftigungsbetrieb: 'Lange Str.', Wirtschaftsunterklasse: '47811', Kennzeichen_Zur_Loeschung_Der_Abweichenden_Postanschrift: 'J' } })
  expect(p.items('2027-01-11T10:00:00', 'firm')).toEqual([])

  w.db.update('clients', p.client().id, { street: 'Neue Str. 7' })
  // The next one waits for the answer to the last (Verfahrensanforderung DXBD).
  expect(p.items('2027-02-02T10:00:00', 'firm').map((i) => [i.title, i.gaps])).toEqual([['Änderung', ['Tag, ab dem die Angaben gelten', 'Rückmeldung der Bundesagentur auf die letzte Meldung']]])
  p.read(dxbe('b1', 'B01', first!.id))
  p.set({ payerChange: '2027-03-01' })
  expect(p.items('2027-02-02T10:00:00', 'firm')[0]!.gaps).toEqual(['Tag der Änderung, er liegt noch in der Zukunft'])
  const [change] = p.send('2027-03-02T10:00:00', 'firm')
  expect(xbd(change)).toMatchObject({ Abgabegrund: 'A02', Ereignisdatum: '2027-03-01', Daten_Beschaeftigungsbetrieb: { Strasse_Beschaeftigungsbetrieb: 'Neue Str.' } })

  // The next change needs a day of its own.
  p.read(dxbe('b2', 'B02', change!.id))
  p.set({ post: { name: 'Muster GmbH', street: '', box: '10 20 30', zip: '70001', city: 'Stuttgart', country: '' } })
  expect(p.items('2027-04-02T10:00:00', 'firm')[0]!.gaps).toEqual(['Tag, ab dem die Angaben gelten'])
  p.set({ payerChange: '2027-04-01' })
  expect(xbd(p.items('2027-04-02T10:00:00', 'firm')[0]).Daten_Beschaeftigungsbetrieb).toMatchObject({ Kennzeichen_Zur_Loeschung_Der_Abweichenden_Postanschrift: 'N', Daten_Abweichende_Postanschrift: { Postfachnummer: '10 20 30', Art_Der_Postanschrift: '2' } })
})

test('Bundesagentur: what another program has reported is not reported again, and after the end of the firm nothing', async () => {
  const p = firm()
  await w.call('payroll.firmKnown', { clientId: p.client().id })
  expect(p.items('2027-01-10T10:00:00', 'firm')).toEqual([])
  w.db.update('clients', p.client().id, { name: 'Muster und Partner GmbH' })
  expect(p.items('2027-01-10T10:00:00', 'firm').map((i) => i.title)).toEqual(['Änderung'])
  p.set({ firm: { reason: 'A03', date: '2027-01-31' } })
  p.send('2027-02-01T10:00:00', 'firm')
  w.db.update('clients', p.client().id, { city: 'Ulm' })
  p.set({ firm: null })
  expect(p.items('2027-02-05T10:00:00', 'firm')).toEqual([])
  // Another tax firm alone is a new Bestandsmeldung.
  expect([firmChange({ Betriebsnummer_Abrechnungsstelle: '2', Ort: 'Ulm' }, { Betriebsnummer_Abrechnungsstelle: '1', Ort: 'Ulm' }), firmChange({ Ort: 'Ulm' }, { Ort: 'Ulm' })]).toEqual(['A01', null])
})

test('Bundesagentur: its questions are answered with a confirmation each, or by saying that somebody else is responsible', () => {
  const p = firm()
  const [first] = p.send('2027-01-10T10:00:00', 'firm')
  p.read(dxbe('b3', 'B03', first!.id, finding('F0102', 'Bitte Rechtsform') + finding('F0402')))
  const [view] = p.open()
  expect(view).toMatchObject({ personal: false, options: [{ key: 'answer', label: 'Antwort vorbereiten' }], hint: expect.stringContaining('15.03.2027') })
  expect(view!.facts).toContainEqual(['F0102', 'Name mit Rechtsform fehlerhaft - Rechtsformkürzel fehlt: Bitte Rechtsform'])
  p.take('answer')
  // The day is that of the notice in question.
  const [answer] = p.send('2027-02-03T10:00:00', 'firm')
  expect(xbd(answer)).toMatchObject({ Abgabegrund: 'A06', Ereignisdatum: '2027-01-10', Referenz_Id: uuid('b3'), Pruefbestaetigungen: { Pruefbestaetigung: ['P0100', 'P0400'] } })
  expect(xbd(answer).Daten_Beschaeftigungsbetrieb.Unternehmensnummer).toBe('123456789016001')

  p.read(dxbe('b4', 'B04', null, finding('F0599')))
  expect(p.open()[0]!.options.map((o) => o.key)).toEqual(['answer', 'notMine'])
  p.take('notMine')
  const [refusal] = p.send('2027-02-05T10:00:00', 'firm')
  expect(xbd(refusal)).toEqual({ Abgabegrund: 'A04', Steuerungsdaten: expect.anything(), Daten_Adressierung: { Betriebsnummer_Beschaeftigungsbetrieb: '12345671', Betriebsnummer_Abrechnungsstelle: '12345671' }, Referenz_Id: uuid('b4') })
  // Findings of group 08 take no confirmation.
  p.read(dxbe('b5', 'B03', first!.id, finding('F0835')))
  expect(p.open()[0]!.options.map((o) => o.key)).toEqual(['renew'])
  expect([confirmationOf('F0214'), confirmationOf('F0899')]).toEqual(['P0200', null])
})

const request = svLine({ name: 'DSKK', values: { vf: 'DEUEV', absn: aok, epnr: '12345671', vernr: 1, ed: '20270115100000000000', bbnrag: '12345671', gd: 6, 'ds-id': 'kk6' } })
const only = (v: FieldValues, name: string) => (v[name] as FieldValues[])[0]!
const account = (p: ReturnType<typeof firm>, created: string) => {
  const items = p.items(created, 'employerAccount').filter((i) => !i.gaps.length)
  const [g] = svGroups(w.db, p.client(), items, created)
  const lines = g?.text.trimEnd().split('\n').slice(2, -1) ?? []
  return { lines, values: g ? checkSvFile(g.text, created.slice(0, 10)).records.slice(2, -1).map((r) => r.values) : [] }
}
test('an insurer asks for the data of the account: firm, contact and choice of the U1', () => {
  const p = firm({ form: '' }, { u1: true, u1Refund: {} })
  p.read(latin1Bytes(answerFile('KKSAG', [request])))
  expect(p.open()[0]).toMatchObject({ title: 'Daten des Arbeitgebers angefordert', personal: false })
  expect(p.items('2027-01-20T10:00:00', 'employerAccount').map((i) => [i.who.startsWith('AOK'), i.gaps])).toEqual([[true, ['Rechtsform des Betriebs']]])
  p.set({ form: '35001', mandates: [{ insurer: aok, creditor: 'DE98ZZZ09999999999', iban: 'DE89370400440532013000', from: '2027-02-01' }] })
  const { lines: [line], values: [v] } = account(p, '2027-01-20T10:00:00')
  expect(line!.length).toBe(400 + 313 + 18 + 247)
  expect([line!.slice(0, 10), line!.slice(40, 42), line!.slice(143, 158).trim(), line!.slice(193, 195), line!.slice(295, 300)]).toEqual(['DSAKDEUEVN', '03', '12345671', '01', 'JNNJJ'])
  // Without a tax firm the contact stands with the firm; the last field is the legal form.
  expect([line!.slice(400, 442), line!.slice(708, 713)]).toEqual([`DBGD00000000${'Eva Muster'.padEnd(30)}`, '35001'])
  expect(line!.slice(713, 731)).toMatch(/^DBWU00000000J0[5-8]000$/)
  expect(only(v!, 'DBSL')).toMatchObject({ dtga: '20270201', glid: 'DE98ZZZ09999999999', kennzw: 'N' })

  p.send('2027-01-20T10:00:00', 'employerAccount')
  expect(p.items('2027-01-21T10:00:00', 'employerAccount')).toEqual([])
  // Asked again: answered again.
  p.read(latin1Bytes(answerFile('KKSAG', [request.replace('kk6 ', 'kk7 ')])))
  expect(p.items('2027-01-21T10:00:00', 'employerAccount')).toHaveLength(1)
})

test('changes of the account: only the new parts, each with its day', () => {
  const p = firm({}, { u1: true, u1Refund: {} })
  p.read(latin1Bytes(answerFile('KKSAG', [request])))
  p.send('2027-01-20T10:00:00', 'employerAccount')
  w.db.update('clients', p.client().id, { street: 'Neue Str. 7' })
  expect(p.items('2027-02-20T10:00:00', 'employerAccount').map((i) => i.gaps)).toEqual([['Tag, ab dem die neuen Angaben gelten']])
  p.set({ payerChange: '2027-02-15' })
  const { values: [v] } = account(p, '2027-02-20T10:00:00')
  expect([v!.gd, v!.mmgd, v!.mmko, v!.mmdl, v!.mmwa, v!.mmsl]).toEqual(['02', 'J', 'N', 'N', 'N', 'N'])
  expect(only(v!, 'DBGD')).toMatchObject({ dtga: '20270215', str: 'Neue Str.', nr: '7' })
  p.send('2027-02-20T10:00:00', 'employerAccount')
  expect(p.items('2027-02-21T10:00:00', 'employerAccount')).toEqual([])
})

test('a new choice for the U1 goes to every insurer, from 1 January; a mandate that is withdrawn is revoked', async () => {
  const p = firm({}, { u1: true, u1Refund: {} })
  p.lock('2026-12')
  expect(p.items('2026-12-30T10:00:00', 'employerAccount')).toEqual([])
  const { settings } = await w.call('payroll.settings', { clientId: p.client().id })
  await w.call('payroll.saveSettings', { clientId: p.client().id, settings: { ...settings, u1: false }, from: '2027-01' })
  // Named already in December, it holds from the year to come (§ 9 Abs. 1 AAG, statutes of the insurers).
  const { values: [v] } = account(p, '2026-12-30T10:00:00')
  expect([v!.gd, v!.mmgd, v!.mmwa, only(v!, 'DBWU')]).toEqual(['02', 'N', 'J', expect.objectContaining({ dtga: '20270101', teme: 'N', esatz: '00000' })])
  p.send('2026-12-30T10:00:00', 'employerAccount')
  expect(p.items('2027-01-10T10:00:00', 'employerAccount')).toEqual([])

  p.set({ mandates: [{ insurer: aok, creditor: 'DE98ZZZ09999999999', iban: 'DE89370400440532013000', from: '2027-02-01' }] })
  p.send('2027-01-11T10:00:00', 'employerAccount')
  p.set({ mandates: [] })
  const { values: [back] } = account(p, '2027-03-01T10:00:00')
  // At least six days ahead (DBSL012).
  expect(only(back!, 'DBSL')).toMatchObject({ dtga: '20270308', kennzw: 'J', iban: 'DE89370400440532013000' })
})
