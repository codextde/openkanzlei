import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { Glob } from 'bun'
import { getClient } from '../../src/server/access.ts'
import type { Client } from '../../src/server/module.ts'
import { readWithAi } from '../../src/server/modules/assistant/read.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { savePartner } from '../../src/server/modules/ledger/service.ts'
import { person } from '../documents/person.ts'
import { testClient, type World, world } from '../helpers.ts'
import { question, says, startModel, uses } from './model.ts'

const { answers, next, seen, sent, settings, stop } = startModel()

let w: World
let c: Client
let customer = ''
const iban = 'DE02120300000000202051'
beforeAll(async () => {
  w = await world()
  c = testClient(w.db, { name: 'Tischlerei Brandt GmbH', contact: 'Jonas Brandt', street: 'Industriestraße 8', taxNumber: '93815/08152', iban, email: 'buero@brandt.example' })
  customer = '10001'
  savePartner(w.db, c, { kind: 'customer', name: 'Sabine Vogt', account: customer, street: 'Rosenweg 2' })
  await w.call('ledger.post', { clientId: c.id, entries: [{ date: '2026-03-05', amount: 11900, side: 'S', account: customer, contra: '8400', doc1: 'R-1', text: 'Regal für Vogt' }] })
})
afterAll(stop)

describe('nothing leaves the house without a model set up by the administration', () => {
  test('every function refuses or works on its own, and no request is made', async () => {
    const real = globalThis.fetch
    const calls: string[] = []
    globalThis.fetch = Object.assign(async (input: unknown) => (calls.push(String(input)), new Response('{}')), { preconnect: () => {} }) as never
    try {
      expect(await w.call('assistant.helpState')).toMatchObject({ configured: false, host: null, model: null, blocked: 'Es ist kein KI-Modell eingerichtet.' })
      const help = await w.call('assistant.askHelp', { question: 'Wie schreibe ich einen Stapel fest?' })
      expect(help).toMatchObject({ answer: null, reason: 'Es ist kein KI-Modell eingerichtet.' })
      expect(help.hits[0]).toMatchObject({ chapter: 'buchen', title: 'Stapel festschreiben' })
      await expect(question(w, c.id, { question: 'Wie viel Umsatz?' })).rejects.toThrow('kein KI-Anbieter')
      await expect(w.call('assistant.draftLetter', { clientId: c.id, office: true, task: 'Frist verlängern' })).rejects.toThrow('kein KI-Anbieter')
      await expect(w.call('assistant.test')).rejects.toThrow('Bitte zuerst Anbieter')
      const nothing = { bytes: new Uint8Array(), mime: 'application/pdf', text: 'Rechnung '.repeat(20), reading: { fields: {}, taxes: [], messages: [] } as never, context: {} as never }
      expect(await readWithAi(w.db, c, { id: 1, ...nothing })).toBeNull()
      // Address and key alone do not switch it on.
      await w.call('assistant.saveSettings', { ...settings, active: false })
      await expect(question(w, c.id, { question: 'Wie viel Umsatz?' })).rejects.toThrow('kein KI-Anbieter')
      expect((await w.call('assistant.askHelp', { question: 'Bank' })).answer).toBeNull()
    } finally {
      globalThis.fetch = real
    }
    expect(calls).toEqual([])
    expect(w.db.value('SELECT COUNT(*) FROM assistantCalls')).toBe(0)
  })
  test('switched on, the pages can say which model and where', async () => {
    await w.call('assistant.saveSettings', settings)
    await w.call('assistant.setClients', { ids: [c.id], active: true })
    expect(await w.call('assistant.state', { clientId: c.id })).toMatchObject({ chat: null, configured: true, local: true, host: new URL(settings.url).host, model: 'claude-opus-5-6', masked: true })
  })
})

describe('names and numbers are replaced before sending', () => {
  let chatId = 0
  test('instructions, question, tool results and the arguments of tools', async () => {
    next(uses('konten_suchen', { suche: 'NAME_2' }), uses('kontoblatt', { konto: customer, von: '2026-01-01', bis: '2026-12-31' }, 'tu_2'), says('[NAME_2](konto:10001) schuldet 119,00 €. STEUERNUMMER_1 bleibt.'))
    const done = await question(w, c.id, { question: 'Was schuldet Sabine Vogt? Unsere IBAN DE02 1203 0000 0000 2020 51, Steuernummer 93815/08152, mein Sohn ist geb. 12.03.2010.' })
    chatId = done.chatId
    for (const secret of ['Vogt', 'Brandt', '93815', iban, '2020 51', '12.03.2010']) expect(sent()).not.toContain(secret)
    expect(seen[0]!.body.system).toContain('NAME_1')
    expect(seen[0]!.body.messages[0].content).toContain('Was schuldet NAME_2? Unsere IBAN IBAN_1, Steuernummer STEUERNUMMER_1, mein Sohn ist geb. GEBURTSTAG_1.')
    // The tool got the real name, or it would have found nothing.
    expect(JSON.stringify(seen[1]!.body.messages)).toContain(`${customer} | NAME_2`)
    const { messages } = await w.call('assistant.chat', { clientId: c.id, id: chatId })
    expect(messages[0]).toMatchObject({ answer: '[Sabine Vogt](konto:10001) schuldet 119,00 €. 93815/08152 bleibt.', steps: ['Sucht Konto „Sabine Vogt“', `Liest Konto ${customer}`] })
    expect(w.db.one('SELECT masked, purpose FROM assistantCalls ORDER BY id DESC LIMIT 1')).toEqual({ masked: 1, purpose: 'chat' })
  })
  test('the placeholders keep their meaning in the next question', async () => {
    const before = seen.at(-1)!.body
    next(says('Ja, NAME_2.'))
    const done = await question(w, c.id, { chatId, question: 'Wirklich Sabine Vogt?' })
    expect(seen[0]!.body.messages.slice(0, before.messages.length)).toEqual(before.messages)
    expect(seen[0]!.body.messages.at(-1).content).toContain('Wirklich NAME_2?')
    expect((await w.call('assistant.chat', { clientId: c.id, id: done.chatId })).messages[1].answer).toBe('Ja, Sabine Vogt.')
  })
  test('letters: master data out, a finished letter back', async () => {
    next(says('Zahlung NAME_1\n\nSehr geehrte Damen und Herren,\n\nNAME_1 zahlt auf IBAN_1.\n\nMit freundlichen Grüßen'))
    const draft = await w.call('assistant.draftLetter', { clientId: c.id, office: true, task: `Zahlung auf ${iban} ankündigen` })
    expect(draft).toMatchObject({ subject: 'Zahlung Tischlerei Brandt GmbH', body: `Sehr geehrte Damen und Herren,\n\nTischlerei Brandt GmbH zahlt auf ${iban}.\n\nMit freundlichen Grüßen` })
    expect(sent()).not.toContain('Brandt')
  })
  test('a receipt goes as text only, never as a picture', async () => {
    const { mask: _, ...open } = settings
    const reading = { kind: 'other', credit: false, fields: {}, taxes: [], messages: [], partnerId: null, paid: null, source: 'text' } as never
    const doc = { id: 1, bytes: new TextEncoder().encode('%PDF'), mime: 'application/pdf', text: `Rechnung an Tischlerei Brandt GmbH von Werkstatt Sonnenau, zahlbar auf ${iban}, Summe 119,00`, reading, context: { partners: [], self: {} } as never }
    const filled = { kind: 'invoice_in', credit: false, partner: 'Werkstatt Sonnenau', street: '', zip: '', city: '', country: '', vatId: '', taxNumber: '', iban: 'IBAN_1', number: '', date: '', serviceDate: '', serviceEnd: '', dueDate: '', currency: '', gross: 119, taxes: [], paid: '' }
    next(says(JSON.stringify(filled)), says(JSON.stringify(filled)))
    const read = await readWithAi(w.db, getClient(w.db, c.id), doc)
    expect(read!.fields.iban?.value).toBe(iban)
    expect(seen[0]!.body.messages[0].content).toBeString()
    expect(sent()).not.toContain('Brandt')
    await w.call('assistant.saveSettings', { ...open, mask: false })
    await readWithAi(w.db, getClient(w.db, c.id), doc)
    expect(seen[1]!.body.messages[0].content[0]).toMatchObject({ type: 'document' })
    await w.call('assistant.saveSettings', settings)
  })
  test('the administration can look at the result without sending anything', async () => {
    next()
    expect(await w.call('assistant.maskPreview', { clientId: c.id, text: 'Herr Brandt, Rosenweg 2' })).toEqual({ text: 'Herr NAME_1, STRASSE_1', count: 2 })
    expect(seen).toHaveLength(0)
    const user = person(w, 'staff', [[c.id, { stammdaten: 'read' }]])
    await expect(user.call('assistant.maskPreview', { clientId: c.id, text: 'x' })).rejects.toThrow('Administration')
    await expect(user.call('assistant.calls', {})).rejects.toThrow('Administration')
  })
})

describe('help from the handbook', () => {
  test('the answer gets the passages, and links it made up lead nowhere', async () => {
    next(says('1. Öffnen Sie [Buchen](/m/:id/buchen).\n2. [Los](/gibt/es/nicht)\n\nMehr dazu: [Buchen](buchen.md#stapel-festschreiben), [X](erfunden.md), [Bank](bank.md#nie)'))
    const { answer, hits } = await w.call('assistant.askHelp', { question: 'Wie schreibe ich einen Stapel fest?', page: 'Buchen' })
    expect(answer).toBe('1. Öffnen Sie [Buchen](/m/:id/buchen).\n2. Los\n\nMehr dazu: [Buchen](buchen.md#stapel-festschreiben), X, [Bank](bank.md)')
    expect(hits.length).toBeGreaterThan(1)
    expect(seen[0]!.body.messages[0].content).toContain('quelle="[Buchen, Stapel festschreiben](buchen.md#stapel-festschreiben)"')
    expect(seen[0]!.body).not.toHaveProperty('tools')
  })
  test('outsiders get the chapters written for them, and no answer of the model unless allowed', async () => {
    const outside = person(w, 'client', [[c.id, { stammdaten: 'read' }]])
    const chapters = await outside.call('assistant.handbook', {})
    expect(chapters[0].key).toBe('fuer-mandanten')
    expect(chapters.map((k: any) => k.key)).not.toContain('verwaltung')
    await expect(outside.call('assistant.chapter', { key: 'verwaltung' })).rejects.toThrow('gibt es nicht')
    next()
    expect(await outside.call('assistant.askHelp', { question: 'Wo lade ich Belege hoch?' })).toMatchObject({ answer: null, reason: 'Antworten der KI sind nur für die Kanzlei freigeschaltet.' })
    expect(seen).toHaveLength(0)
  })
  test('an outage leaves the passages', async () => {
    next({ nonsense: true })
    const r = await w.call('assistant.askHelp', { question: 'Kontoauszug einlesen' })
    expect(r).toMatchObject({ answer: null, reason: 'Unter dieser Adresse antwortet kein KI-Anbieter.' })
    expect(r.hits[0].chapter).toBe('bank')
  })
  test('the handbook as PDF', async () => {
    const r = await w.fetch('assistant/handbook.pdf')
    expect(r.headers.get('content-type')).toBe('application/pdf')
    expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(100_000)
  }, 60_000)
})

describe('own assistants', () => {
  const recipe = { name: 'Monatsbrief', description: '', prompt: 'Fassen Sie {Monat} für den Mandanten zusammen, in drei Sätzen.', fields: [{ label: 'Monat', kind: 'month' as const }, { label: 'Ton', kind: 'choice' as const, options: ['locker', 'förmlich'] }], sources: ['figures' as const], letter: true, shared: false }
  let id = 0
  test('saved with its fields; a gap without a field is refused', async () => {
    await expect(w.call('assistant.saveRecipe', { ...recipe, prompt: 'Fassen Sie {Jahr} kurz zusammen.' })).rejects.toThrow('In der Anweisung steht {Jahr}')
    await expect(w.call('assistant.saveRecipe', { ...recipe, fields: [recipe.fields[0], recipe.fields[0]] })).rejects.toThrow('Zwei Felder heißen „Monat“.')
    id = (await w.call('assistant.saveRecipe', recipe)).id
    expect((await w.call('assistant.recipes'))[0]).toMatchObject({ name: 'Monatsbrief', mine: true, mayEdit: true, shared: false })
  })
  test('runs with the values and only the allowed sources, also for the questions after it', async () => {
    await expect(question(w, c.id, { recipe: { id, values: { Monat: '2026-03' } } })).rejects.toThrow('Bitte „Ton“ ausfüllen.')
    next(says('Ihr März\n\nSehr geehrte Damen und Herren,\n\nes lief gut, NAME_1B.\n\nMit freundlichen Grüßen'), says('Gern.'))
    const { chatId, messageId } = await question(w, c.id, { recipe: { id, values: { Monat: '2026-03', Ton: 'locker' } } })
    expect(seen[0]!.body.messages[0].content).toContain('Fassen Sie März 2026 für den Mandanten zusammen, in drei Sätzen.\n\nAngaben:\nTon: locker')
    expect(seen[0]!.body.tools.map((t: any) => t.name)).toEqual(['konten_suchen', 'salden', 'kontoblatt', 'buchungen_suchen', 'offene_posten', 'bwa'])
    await question(w, c.id, { chatId, question: 'Kürzer bitte.' })
    expect(seen[1]!.body.tools).toHaveLength(6)
    const chat = await w.call('assistant.chat', { clientId: c.id, id: chatId })
    expect(chat).toMatchObject({ recipeId: id, letter: true, messages: [{ question: 'Monatsbrief\nMonat: März 2026\nTon: locker' }, { question: 'Kürzer bitte.' }] })

    const draft = await w.call('assistant.draftFromAnswer', { clientId: c.id, messageId })
    expect(await w.call('assistant.draft', { clientId: c.id, id: draft.id })).toMatchObject({ subject: 'Ihr März', office: false })
    const filed = await w.call('assistant.saveLetter', { clientId: c.id, to: { name: c.name }, office: false, subject: 'Ihr März', body: 'Sehr geehrte Damen und Herren', draftId: draft.id })
    expect(filed.id).toBeGreaterThan(0)
    expect(await w.call('assistant.drafts', { clientId: c.id })).toEqual([])

    const note = await w.call('assistant.saveNote', { clientId: c.id, messageId, title: 'März in Kürze' })
    expect(await w.call('documents.get', { clientId: c.id, id: note.id })).toMatchObject({ title: 'März in Kürze', folder: 'Notizen', internal: 1 })
  })
  test('private until shared; colleagues may run but not change it, with their own rights', async () => {
    const colleague = person(w, 'staff', [[c.id, { stammdaten: 'read', belege: 'write' }]])
    expect(await colleague.call('assistant.recipes', {})).toEqual([])
    await expect(question(w, c.id, { recipe: { id, values: { Monat: '2026-03', Ton: 'locker' } } }, colleague.cookie)).rejects.toThrow('gibt es nicht')
    await w.call('assistant.saveRecipe', { ...recipe, id, shared: true })
    expect((await colleague.call('assistant.recipes', {}))[0]).toMatchObject({ mine: false, mayEdit: false })
    await expect(colleague.call('assistant.saveRecipe', { ...recipe, id })).rejects.toThrow('Ändern kann ihn nur')
    await expect(colleague.call('assistant.removeRecipe', { id })).rejects.toThrow('Ändern kann ihn nur')
    next(uses('bwa', { monat: '2026-03', kumuliert: false }), says('Das sehe ich nicht.'))
    await question(w, c.id, { recipe: { id, values: { Monat: '2026-03', Ton: 'locker' } } }, colleague.cookie)
    expect(seen[0]!.body.tools).toBeUndefined()
    expect(seen[1]!.body.messages.at(-1).content[0]).toMatchObject({ is_error: true })
  })
  test('a document of another client cannot be taken, client users have no part in it', async () => {
    const other = testClient(w.db)
    const secret = saveDocument(w.db, { clientId: other.id, name: 'x.txt', mime: 'text/plain', bytes: new TextEncoder().encode('x'), text: 'GEHEIM' })
    const reader = (await w.call('assistant.saveRecipe', { ...recipe, prompt: 'Erklären Sie dieses Dokument kurz.', fields: [{ label: 'Dokument', kind: 'document' }], sources: ['documents'] })).id
    next()
    expect((await question(w, c.id, { recipe: { id: reader, values: { Dokument: String(secret) } } })).error).toContain('gibt es nicht')
    expect(seen).toHaveLength(0)
    const outside = person(w, 'client', [[c.id, { stammdaten: 'read' }]])
    await expect(outside.call('assistant.recipes', {})).rejects.toThrow('nur Ihre Kanzlei')
    await expect(outside.call('assistant.drafts', { clientId: other.id })).rejects.toThrow('fehlt das Recht')
  })
  test('answers of others stay theirs', async () => {
    const colleague = person(w, 'staff', [[c.id, { stammdaten: 'read', belege: 'write' }]])
    const mine = w.db.value<number>("SELECT id FROM assistantMessages WHERE answer LIKE 'Ihr März%'")!
    await expect(colleague.call('assistant.saveNote', { clientId: c.id, messageId: mine, title: 'fremd' })).rejects.toThrow('gibt es nicht')
    expect(answers).toEqual([])
  })
})

test('there is one way out: no other module talks to a model or switches the masking off', async () => {
  const root = join(import.meta.dir, '../../src/server')
  const found = { model: [] as string[], unmasked: [] as string[] }
  for (const f of [...new Glob('**/*.ts').scanSync(root)].sort()) {
    const code = await Bun.file(join(root, f)).text()
    if (/\b(?:askAnthropic|askOpenAi)\b|chat\/completions|\/v1\/messages/.test(code)) found.model.push(f)
    if (/\bmask: false\b/.test(code)) found.unmasked.push(f)
  }
  expect(found.model).toEqual(['modules/assistant/anthropic.ts', 'modules/assistant/openai.ts', 'modules/assistant/provider.ts'])
  // Recordings cannot be masked; dictation.ts only sends them to a model in the own network then.
  expect(found.unmasked).toEqual(['modules/legal/dictation.ts'])
})
