import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { checkFound, findPeriods } from '../../src/server/modules/assistant/deadlines.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { person } from '../documents/person.ts'
import { testClient, type World, world } from '../helpers.ts'
import { says, startModel } from './model.ts'

const { next, seen, sent, settings, stop } = startModel()

const order = 'Landgericht Heilbronn\n4 O 217/26\n\nDem Kläger wird aufgegeben, zur Klageerwiderung bis zum 15. Januar 2027 Stellung zu nehmen. Termin zur Güteverhandlung wird bestimmt auf Mittwoch, den 10.02.2027, 10:30 Uhr, Saal 104. Die Rechnung vom 20.03.2026 liegt vor. Gegen diesen Beschluss kann binnen zwei Wochen ab Zustellung sofortige Beschwerde eingelegt werden.'
const judgment = 'Urteil des Landgerichts Heilbronn. Zugestellt am 29.01.2027. Die Beklagte Möbelhaus Winkler e.K. wird verurteilt. Gegen das Urteil findet die Berufung statt.'
const paper = { id: 7, name: 'Verfügung', text: order }

describe('rules find periods without a model', () => {
  test('a day behind "bis zum", a hearing with its time, a span without a beginning', () => {
    const found = findPeriods([paper], '2026-12-29')
    expect(found.map(({ type, due, at, span, kind }) => ({ type, due, at, span, kind }))).toEqual([
      { type: 'date', due: '2027-01-15', at: null, span: null, kind: null },
      { type: 'hearing', due: null, at: '2027-02-10T10:30', span: null, kind: 'settlement' },
      { type: 'span', due: null, at: null, span: { count: 2, unit: 'week' }, kind: null },
    ])
    expect(found[0]!.quote).toContain('bis zum 15. Januar 2027 Stellung zu nehmen')
  })
  test('the quote is the one sentence, without the head of the letter or the sentence before', () => {
    const text = 'Landgericht Heilbronn\nGeschäftsnummer: 4 O 217/26\nVerfügung\nTermin zur Güteverhandlung wird bestimmt auf 12.02.2027, 10:30 Uhr, Saal 104. Der klagenden\nPartei wird aufgegeben, bis zum\n22. Januar 2027 zur Klageerwiderung Stellung zu nehmen.'
    expect(findPeriods([{ ...paper, text }], '2026-12-29').map((p) => p.quote)).toEqual(['Termin zur Güteverhandlung wird bestimmt auf 12.02.2027, 10:30 Uhr, Saal 104.', 'Der klagenden Partei wird aufgegeben, bis zum 22. Januar 2027 zur Klageerwiderung Stellung zu nehmen.'])
  })
  test('days gone by and dates that set nothing are left alone', () => {
    expect(findPeriods([{ ...paper, text: 'Die Frist lief bis zum 01.03.2026. Wir kommen am 12.02.2027 darauf zurück. Lieferung am 03.02.2027.' }], '2026-12-29')).toEqual([])
  })
})

describe('what the model found has to stand in the paper', () => {
  const papers = [paper, { id: 8, name: 'Urteil', text: judgment }]
  const found = (f: object) => JSON.stringify({ fristen: [{ dokument: 7, zitat: '', titel: 'Stellung nehmen', art: 'datum', tag: '', uhrzeit: '', regel: '', terminart: '', ...f }] })
  test('invented quotes, papers and days are dropped', () => {
    for (const f of [{ zitat: 'bis zum 20. Januar 2027 zu zahlen', tag: '2027-01-20' }, { dokument: 99, zitat: 'bis zum 15. Januar 2027 Stellung zu nehmen', tag: '2027-01-15' }, { zitat: 'zur Klageerwiderung bis zum 15. Januar 2027', tag: '2027-01-16' }]) expect(checkFound(found(f), papers, 'BW')).toEqual({ proposals: [], dropped: 1 })
    expect(checkFound(found({ zitat: 'zur Klageerwiderung bis zum 15. Januar 2027', tag: '2027-01-15' }), papers, 'BW').proposals).toMatchObject([{ type: 'date', due: '2027-01-15', documentName: 'Verfügung' }])
  })
  test('§ 517 ZPO, § 188 Abs. 3 BGB, § 222 Abs. 2 ZPO: the program calculates the month, not the model', () => {
    const { proposals } = checkFound(found({ dokument: 8, zitat: 'Zugestellt am 29.01.2027', art: 'gesetz', regel: 'berufung', tag: '2027-01-29' }), papers, 'BW')
    // One month after the 29th of January ends on the 28th of February, a Sunday.
    expect(proposals[0]).toMatchObject({ type: 'rule', rule: 'berufung', event: '2027-01-29', due: '2027-03-01' })
    expect(checkFound(found({ dokument: 8, zitat: 'Gegen das Urteil findet die Berufung statt.', art: 'gesetz', regel: 'berufung', tag: '' }), papers, 'BW').proposals[0]).toMatchObject({ due: null, event: null, doubt: 'Zustellung des Urteils: Der Tag steht nicht im Schreiben. Bitte eintragen.' })
  })
})

describe('files of the legal part', () => {
  let w: World
  let c: Client
  let matterId = 0
  let documentId = 0
  beforeAll(async () => {
    w = await world()
    c = testClient(w.db, { name: 'Tischlerei Brandt GmbH', contact: 'Jonas Brandt' })
    await w.call('legal.saveSettings', { enabled: true, pattern: 'NNNN/YY', iban: '', bank: '', moneyDays: 14 })
    matterId = (await w.call('legal.addMatter', { clientId: c.id, title: 'Werklohn Winkler', area: 'civil', parties: [{ role: 'opponent', name: 'Möbelhaus Winkler e.K.' }] })).id
    const form = new FormData()
    form.append('file', new File([order], 'Verfügung.txt', { type: 'text/plain' }))
    documentId = ((await (await w.fetch(`legal/matters/${matterId}/documents`, { method: 'POST', body: form })).json()) as { ids: number[] }).ids[0]!
  })
  afterAll(stop)

  test('the blocks of the firm come first, filled in with the file', async () => {
    await w.call('legal.saveTextBlock', { title: 'Letzte Frist', area: null, text: 'In der Sache gegen {{gegner}} setzen wir eine letzte Frist.' })
    const blocks = (await w.call('assistant.matterBlocks', { matterId })) as { title: string; text: string; own: boolean }[]
    expect(blocks[0]).toMatchObject({ title: 'Letzte Frist', own: true, text: 'In der Sache gegen Möbelhaus Winkler e.K. setzen wir eine letzte Frist.' })
    expect(blocks.filter((b) => !b.own).length).toBeGreaterThan(3)
  })
  test('what the firm wrote itself sets periods for others and is left out', async () => {
    const { number } = w.db.one<{ number: string }>('SELECT number FROM legalMatters WHERE id = ?', [matterId])!
    const file = (name: string, text: string) => {
      const id = saveDocument(w.db, { clientId: c.id, name, mime: 'text/plain', bytes: new TextEncoder().encode(text), kind: 'letter', status: 'filed', source: 'legal', userId: null })
      w.db.insert('legalDocuments', { matterId, documentId: id, addedAt: new Date().toISOString() })
      return id
    }
    const own = file('Mahnung.txt', `Möbelhaus Winkler e.K.  Unser Zeichen  ${number}\nBitte zahlen Sie binnen drei Wochen.`)
    const reply = file('Antwort.txt', `Ihr Zeichen ${number}, unser Zeichen 88/26\nBitte äußern Sie sich binnen drei Wochen.`)
    next()
    const { proposals } = (await w.call('assistant.matterDeadlines', { matterId })) as { proposals: { documentId: number }[] }
    expect(proposals.some((p) => p.documentId === own)).toBe(false)
    expect(proposals.some((p) => p.documentId === reply)).toBe(true)
    for (const id of [own, reply]) w.db.run('DELETE FROM legalDocuments WHERE documentId = ?', [id])
  })
  test('without a model the rules propose, and nothing is sent', async () => {
    next()
    const r = await w.call('assistant.matterDeadlines', { matterId })
    expect(r).toMatchObject({ byModel: false, papers: 1, unread: [], problem: null })
    expect(r.proposals.map((p: any) => p.type)).toEqual(['date', 'hearing', 'span'])
    expect(seen).toHaveLength(0)
    await expect(w.call('assistant.matterSummary', { matterId })).rejects.toThrow('kein KI-Anbieter')
  })
  test('the switch for files is its own, and off by default', async () => {
    await w.call('assistant.setClients', { ids: [c.id], active: true })
    const { matters: _, ...rest } = settings
    await w.call('assistant.saveSettings', rest)
    expect((await w.call('assistant.matterState', { matterId })).blocked).toBe('Diese Funktion ist in der Kanzlei ausgeschaltet.')
    await w.call('assistant.saveSettings', settings)
    expect(await w.call('assistant.matterState', { matterId })).toMatchObject({ blocked: null, model: 'claude-opus-5-6' })
  })
  test('proposals are checked, joined with the rules, and entered only by a person', async () => {
    next(says(JSON.stringify({ fristen: [{ dokument: documentId, zitat: 'bis zum 15. Januar 2027 Stellung zu nehmen', titel: 'Erwiderung auf die Klageerwiderung', art: 'datum', tag: '2027-01-15', uhrzeit: '', regel: '', terminart: '' }] })))
    const r = await w.call('assistant.matterDeadlines', { matterId })
    expect(r).toMatchObject({ byModel: true, dropped: 0 })
    expect(r.proposals.map((p: any) => [p.type, p.title, p.known])).toEqual([['date', 'Erwiderung auf die Klageerwiderung', false], ['hearing', 'Güteverhandlung', false], ['span', 'Frist: binnen zwei Wochen', false]])
    expect((await w.call('legal.matter', { id: matterId })).deadlines).toEqual([])
    expect(sent()).not.toMatch(/Winkler|Brandt/)
    await w.call('legal.addDate', { matterId, title: 'Erwiderung', due: '2027-01-15', strict: true, userId: null })
    next({ nonsense: true })
    const again = await w.call('assistant.matterDeadlines', { matterId })
    expect(again).toMatchObject({ byModel: false, problem: 'Unter dieser Adresse antwortet kein KI-Anbieter.' })
    expect(again.proposals[0]).toMatchObject({ due: '2027-01-15', known: true })
  })
  test('summary with names put back, and links to the papers', async () => {
    next(says(`**Worum es geht**\n- NAME_1 klagt gegen NAME_2, [Verfügung](beleg:${documentId}).`))
    const { text } = await w.call('assistant.matterSummary', { matterId })
    expect(text).toContain(`Tischlerei Brandt GmbH klagt gegen Möbelhaus Winkler e.K., [Verfügung](beleg:${documentId}).`)
    expect(sent()).toContain('Güteverhandlung')
  })
  test('a letter from the blocks of the firm', async () => {
    next(says('Zahlungsaufforderung\n\nSehr geehrte Damen und Herren,\n\nbitte zahlen Sie bis [Frist].\n\nMit freundlichen Grüßen\nTest'))
    const draft = await w.call('assistant.matterLetter', { matterId, to: 'opponent', blocks: [{ title: 'Zahlung', text: 'Bitte zahlen Sie den Betrag bis zum genannten Tag.' }], task: '' })
    expect(draft).toEqual({ subject: 'Zahlungsaufforderung', body: 'Sehr geehrte Damen und Herren,\n\nbitte zahlen Sie bis [Frist].' })
    expect(sent()).toContain('Bitte zahlen Sie den Betrag bis zum genannten Tag.')
    await expect(w.call('assistant.matterLetter', { matterId, to: 'opponent', blocks: [], task: '' })).rejects.toThrow('Textbaustein wählen')
  })
  test('rights of the person: foreign files are closed, hidden papers stay out', async () => {
    const stranger = person(w, 'staff', [[testClient(w.db).id, { kanzlei: 'read' }]])
    w.db.run("UPDATE users SET perms = '{\"kanzlei\":\"write\"}' WHERE id = ?", [stranger.id])
    await expect(stranger.call('assistant.matterSummary', { matterId })).rejects.toThrow('Diese Akte gibt es nicht')
    const office = person(w, 'staff', [[c.id, { kanzlei: 'write', belege: 'none' }]])
    w.db.run("UPDATE users SET perms = '{\"kanzlei\":\"write\"}' WHERE id = ?", [office.id])
    const secret = saveDocument(w.db, { clientId: c.id, name: 'x.txt', mime: 'text/plain', bytes: new TextEncoder().encode('x'), text: 'Frist bis zum 20.01.2027' })
    w.db.run('INSERT INTO legalDocuments VALUES (?, ?, ?)', [matterId, secret, '2026-12-29'])
    next(says(JSON.stringify({ fristen: [] })))
    expect(await office.call('assistant.matterDeadlines', { matterId })).toMatchObject({ papers: 0, proposals: [] })
    expect(seen).toHaveLength(0)
  })
})
