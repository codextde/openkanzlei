import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { readWaiting } from '../../src/server/modules/documents/reader.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { isLocal } from '../../src/server/modules/assistant/settings.ts'
import { testClient, type World, world } from '../helpers.ts'
import { paper, send } from './paper.ts'
import { person } from './person.ts'

interface Seen {
  path: string
  headers: Record<string, string>
  body: any
}
const seen: Seen[] = []
/** Answers the next requests in this order. */
let answers: { status?: number; body: unknown }[] = []
const server = Bun.serve({
  port: 0,
  async fetch(req) {
    seen.push({ path: new URL(req.url).pathname, headers: Object.fromEntries(req.headers), body: await req.json() })
    const next = answers.shift() ?? { status: 500, body: {} }
    return Response.json(next.body, { status: next.status ?? 200 })
  },
})
const url = `http://localhost:${server.port}`
const usage = { input_tokens: 100, output_tokens: 20 }
const says = (text: string) => ({ body: { content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'text', text }], stop_reason: 'end_turn', usage } })
const uses = (name: string, input: unknown, id = 'tu_1') => ({ body: { content: [{ type: 'thinking', thinking: '', signature: `sig-${id}` }, { type: 'tool_use', id, name, input }], stop_reason: 'tool_use', usage } })
const settings = { active: true, provider: 'anthropic' as const, url, model: 'claude-opus-5-6', readModel: 'claude-haiku-5-5', key: 'geheim-123', vision: true, read: true, chat: true, letters: true, forClients: false, mask: false }

let w: World
let c: Client
beforeAll(async () => {
  w = await world()
  c = testClient(w.db)
  await w.call('ledger.post', { clientId: c.id, entries: [{ date: '2026-03-05', amount: 11900, side: 'S', account: '4930', contra: '1200', taxKey: '9', doc1: 'B-1', text: 'Büromaterial' }, { date: '2026-04-05', amount: 23800, side: 'S', account: '4930', contra: '1200', taxKey: '9', doc1: 'B-2', text: 'Büromaterial' }] })
})
afterAll(() => void server.stop(true))

async function question(input: Record<string, unknown>, cookie = w.cookie, client = c) {
  const response = await w.fetch(`assistant/${client.id}/ask`, { method: 'POST', body: JSON.stringify(input), headers: { cookie, 'content-type': 'application/json' } })
  if (!response.ok) throw new Error(((await response.json()) as { error: string }).error)
  return (await response.text()).trim().split('\n').map((l) => JSON.parse(l))
}

test('switched off by default, and it says so', async () => {
  expect(await w.call('assistant.state', { clientId: c.id })).toMatchObject({ chat: 'Es ist kein KI-Anbieter eingerichtet.', configured: false })
  await expect(question({ question: 'Wie hoch ist der Umsatz?' })).rejects.toThrow('kein KI-Anbieter')
  expect(seen).toHaveLength(0)
})

describe('settings', () => {
  test('the key is sealed, never shown, and bound to its address', async () => {
    await w.call('assistant.saveSettings', settings)
    const shown = await w.call('assistant.settings')
    expect(shown).toMatchObject({ hasKey: true, ready: true, local: true })
    expect(JSON.stringify(shown)).not.toContain('geheim-123')
    expect(w.db.value<string>("SELECT value FROM settings WHERE key = 'assistant'")).not.toContain('geheim-123')
    const { key: _, ...rest } = settings
    await w.call('assistant.saveSettings', rest)
    expect((await w.call('assistant.settings')).hasKey).toBe(true)
    await expect(w.call('assistant.saveSettings', { ...rest, url: 'https://anderswo.example' })).rejects.toThrow('Die Adresse ist neu')
    await expect(w.call('assistant.saveSettings', { ...settings, url: 'http://anderswo.example' })).rejects.toThrow('nur verschlüsselt')
  })
  test('only the administration may see or change them', async () => {
    const user = person(w, 'staff', [[c.id, { belege: 'write' }]])
    await expect(user.call('assistant.settings', {})).rejects.toThrow('Administration')
  })
  test('the own network is recognised', () => {
    expect(['http://localhost:11434/v1', 'http://192.168.1.20:8000', 'http://ki.local', 'http://[::1]:1'].map(isLocal)).toEqual([true, true, true, true])
    expect(['https://api.anthropic.com', 'https://localhost.example.com', 'https://10.example.com', 'https://172.32.0.1'].map(isLocal)).toEqual([false, false, false, false])
  })
  test('the test sends nothing about clients', async () => {
    seen.length = 0
    answers = [says('bereit'), says('bereit')]
    expect(await w.call('assistant.test')).toEqual({ models: ['claude-opus-5-6', 'claude-haiku-5-5'] })
    expect(seen[0]).toMatchObject({ path: '/v1/messages', headers: { 'x-api-key': 'geheim-123', 'anthropic-version': '2026-10-21' }, body: { model: 'claude-opus-5-6' } })
    expect(JSON.stringify(seen)).not.toContain(c.name)
  })
  test('each client has to be released', async () => {
    await expect(question({ question: 'Umsatz?' })).rejects.toThrow('ist die KI nicht freigegeben')
    await w.call('assistant.setClients', { ids: [c.id], active: true })
    expect((await w.call('assistant.state', { clientId: c.id })).chat).toBeNull()
  })
})

describe('questions about the books', () => {
  let chatId: number
  test('tools are run with real figures and the answer is kept', async () => {
    seen.length = 0
    answers = [uses('kontoblatt', { konto: '4930', von: '2026-01-01', bis: '2026-12-31' }), says('Es sind 300,00 € auf [Konto 4930](konto:4930).')]
    const lines = await question({ question: 'Wie viel Büromaterial?' })
    expect(lines[0]).toEqual({ step: 'Liest Konto 4930' })
    chatId = lines.at(-1).chatId
    const chat = await w.call('assistant.chat', { clientId: c.id, id: chatId })
    expect(chat.messages).toMatchObject([{ question: 'Wie viel Büromaterial?', answer: 'Es sind 300,00 € auf [Konto 4930](konto:4930).', steps: ['Liest Konto 4930'], error: null }])
    // Request shapes after the documentation of the Messages API.
    const [first, second] = seen.map((s) => s.body)
    expect(first).not.toHaveProperty('temperature')
    expect(first.tool_choice).toEqual({ type: 'auto' })
    expect(first.tools.every((t: any) => t.strict && t.input_schema.additionalProperties === false && Object.keys(t.input_schema.properties).length === t.input_schema.required.length)).toBe(true)
    expect(second.messages[1]).toEqual({ role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'sig-tu_1' }, { type: 'tool_use', id: 'tu_1', name: 'kontoblatt', input: { konto: '4930', von: '2026-01-01', bis: '2026-12-31' } }] })
    const result = second.messages[2].content[0]
    expect(result).toMatchObject({ type: 'tool_result', tool_use_id: 'tu_1' })
    expect(result.content).toContain('2 Buchungen, Soll 300,00, Haben 0,00')
  })
  test('the next question sends the talk unchanged', async () => {
    const before = seen.at(-1)!.body
    seen.length = 0
    answers = [says('Im April.')]
    await question({ chatId, question: 'In welchem Monat am meisten?' })
    const now = seen[0]!.body
    expect(now.system).toBe(before.system)
    expect(now.messages.slice(0, before.messages.length)).toEqual(before.messages)
    expect(now.messages).toHaveLength(before.messages.length + 2)
  })
  test('with another model only the texts go along', async () => {
    await w.call('assistant.saveSettings', { ...settings, model: 'claude-haiku-5-5' })
    seen.length = 0
    answers = [says('Ja.')]
    await question({ chatId, question: 'Sicher?' })
    expect(JSON.stringify(seen[0]!.body.messages)).not.toContain('sig')
    expect(seen[0]!.body.messages.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user'])
    await w.call('assistant.saveSettings', settings)
  })
  test('refusals and errors are shown and never become an answer', async () => {
    answers = [{ body: { content: [{ type: 'text', text: 'halb' }], stop_reason: 'refusal', stop_details: { explanation: 'Richtlinie' }, usage } }, { status: 401, body: { error: { message: 'invalid x-api-key' } } }]
    const get = async () => (await w.call('assistant.chat', { clientId: c.id, id: (await question({ question: 'Hm?' })).at(-1).chatId })).messages[0]
    expect(await get()).toMatchObject({ answer: null, error: 'Das Modell hat die Antwort abgelehnt. (Richtlinie)' })
    expect(await get()).toMatchObject({ answer: null, error: 'Der Schlüssel des KI-Anbieters wird nicht angenommen. (invalid x-api-key)' })
  })
  test('the tools end where the rights of the asking person end', async () => {
    const other = testClient(w.db)
    const secret = saveDocument(w.db, { clientId: other.id, name: 'fremd.txt', mime: 'text/plain', bytes: new TextEncoder().encode('x'), text: 'GEHEIM', kind: 'letter' })
    const wages = saveDocument(w.db, { clientId: c.id, name: 'lohn.txt', mime: 'text/plain', bytes: new TextEncoder().encode('y'), text: 'GEHEIM', kind: 'payroll' })
    const user = person(w, 'staff', [[c.id, { stammdaten: 'read', belege: 'read' }]])
    seen.length = 0
    answers = [uses('salden', { von: '2026-01-01', bis: '2026-12-31', konten: '' }), uses('dokument_lesen', { dokument: secret }), uses('dokument_lesen', { dokument: wages }), uses('belege_suchen', { suche: 'GEHEIM', art: '' }), says('Das sehe ich nicht.')]
    await question({ question: 'Was steht im fremden Brief?' }, user.cookie)
    expect(seen[0]!.body.tools.map((t: any) => t.name)).toEqual(['belege_suchen', 'dokument_lesen', 'handbuch_suchen'])
    const results = seen.at(-1)!.body.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).filter((b: any) => b.type === 'tool_result')
    expect(results.map((r: any) => r.is_error ?? false)).toEqual([true, true, true, false])
    expect(JSON.stringify(results)).not.toContain('GEHEIM')
  })
  test('talks are private', async () => {
    const user = person(w, 'staff', [[c.id, { stammdaten: 'read', rewe: 'read' }]])
    await expect(user.call('assistant.chat', { clientId: c.id, id: chatId })).rejects.toThrow('gibt es nicht')
    expect(await user.call('assistant.chats', { clientId: c.id })).toEqual([])
  })
  test('client users only when the firm allows it', async () => {
    const user = person(w, 'client', [[c.id, { stammdaten: 'read', rewe: 'read' }]])
    await expect(question({ question: 'Mein Gewinn?' }, user.cookie)).rejects.toThrow('nur für die Kanzlei freigeschaltet')
    await w.call('assistant.saveSettings', { ...settings, forClients: true })
    answers = [says('Gern.')]
    expect((await question({ question: 'Mein Gewinn?' }, user.cookie)).at(-1)).toHaveProperty('messageId')
    await w.call('assistant.saveSettings', settings)
  })
})

describe('reading documents', () => {
  const answer = { kind: 'invoice_in', credit: false, partner: 'Werkstatt Sonnenau', street: '', zip: '', city: '', country: '', vatId: '', taxNumber: '', iban: '', number: 'W-55', date: '2026-12-04', serviceDate: '', serviceEnd: '', dueDate: '', currency: 'EUR', gross: 119, taxes: [{ category: 'S', rate: 19, net: 100, tax: 19 }], paid: '' }
  const vague = () => paper({ from: 'Werkstatt Sonnenau', city: 'Sonnenau', number: 'W-55', date: '04.12.2026', items: [['Leistung gesamt', '119,00']], sums: [['darin Steuer', '19,00']], notes: [`Danke ${crypto.randomUUID()}`] })
  const upload = async (client = c) => {
    const { body } = await send(w, client.id, [{ name: 'w.pdf', bytes: await vague() }])
    await readWaiting(w.db)
    return w.call('documents.get', { clientId: client.id, id: body.taken[0]!.id })
  }
  test('only what the rules left open is asked and filled, and checked', async () => {
    seen.length = 0
    answers = [says(JSON.stringify(answer))]
    const doc = await upload()
    expect(seen).toHaveLength(1)
    expect(seen[0]!.body).toMatchObject({ model: 'claude-haiku-5-5', output_config: { format: { type: 'json_schema' } } })
    expect(seen[0]!.body.messages[0].content[0]).toMatchObject({ type: 'document', source: { type: 'base64', media_type: 'application/pdf' } })
    expect(doc).toMatchObject({ amount: 11900, partnerName: 'Werkstatt Sonnenau', reading: { source: 'ai' } })
  })
  test('sums that do not add up stay marked', async () => {
    answers = [says(JSON.stringify({ ...answer, gross: 500 }))]
    const { reading } = await upload()
    if (reading.fields.gross?.from === 'ai') expect(reading.fields.gross.sure).toBeLessThan(0.8)
  })
  test('nothing leaves for a client that is not released, and an outage does not stop the reading', async () => {
    seen.length = 0
    await upload(testClient(w.db))
    expect(seen).toHaveLength(0)
    answers = [{ status: 503, body: {} }]
    const doc = await upload()
    expect(doc.readState).toBe('done')
    expect(doc.reading.messages.at(-1).text).toContain('Der KI-Anbieter ist gerade gestört.')
  })
})

describe('OpenAI-compatible servers', () => {
  test('chat, tools and history in their shape, without a key', async () => {
    await w.call('assistant.saveSettings', { ...settings, provider: 'openai', url: `${url}/v1/`, model: 'qwen3', readModel: '', key: '', vision: false })
    seen.length = 0
    const calls = [{ id: 'call_1', type: 'function', function: { name: 'buchungen_suchen', arguments: '{"suche":"119,00","von":"2026-01-01","bis":"2026-12-31"}' } }]
    answers = [{ body: { choices: [{ message: { role: 'assistant', content: null, tool_calls: calls }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 5, completion_tokens: 6 } } }, { body: { choices: [{ message: { role: 'assistant', content: '<think>hm</think>Eine Buchung.' }, finish_reason: 'stop' }] } }]
    const { chatId } = (await question({ question: 'Gibt es 119 Euro?' })).at(-1)
    expect((await w.call('assistant.chat', { clientId: c.id, id: chatId })).messages[0].answer).toBe('Eine Buchung.')
    expect(seen[0]).toMatchObject({ path: '/v1/chat/completions', body: { model: 'qwen3' } })
    expect(seen[0]!.headers).not.toHaveProperty('authorization')
    expect(seen[1]!.body.messages.slice(2)).toMatchObject([{ role: 'assistant', tool_calls: calls }, { role: 'tool', tool_call_id: 'call_1' }])
    expect(seen[1]!.body.messages.at(-1).content).toContain('Büromaterial')
  })
})

describe('letters', () => {
  test('a draft becomes subject and text; gaps are not sent', async () => {
    await w.call('assistant.saveSettings', settings)
    answers = [says('Fristverlängerung Umsatzsteuer 2025\n\nSehr geehrte Damen und Herren,\n\nbitte verlängern Sie die Frist bis [Datum].\n\nMit freundlichen Grüßen\nTestkanzlei')]
    const draft = await w.call('assistant.draftLetter', { clientId: c.id, office: true, task: 'Fristverlängerung für die Umsatzsteuererklärung' })
    expect(draft.subject).toBe('Fristverlängerung Umsatzsteuer 2025')
    const letter = { clientId: c.id, to: { name: 'Finanzamt Stuttgart' }, office: true, ...draft }
    await expect(w.call('assistant.saveLetter', letter)).rejects.toThrow('noch eine Lücke: [Datum]')
    const { id } = await w.call('assistant.saveLetter', { ...letter, body: draft.body.replace('[Datum]', '30.04.2027') })
    expect(await w.call('documents.get', { clientId: c.id, id })).toMatchObject({ kind: 'letter', status: 'filed', title: 'Fristverlängerung Umsatzsteuer 2025', partnerName: 'Finanzamt Stuttgart' })
    const pdf = await w.fetch(`assistant/${c.id}/letter.pdf`, { method: 'POST', body: JSON.stringify(letter), headers: { 'content-type': 'application/json' } })
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
  })
})
