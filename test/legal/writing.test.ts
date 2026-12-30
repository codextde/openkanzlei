import { afterAll, beforeAll, expect, test } from 'bun:test'
import { blockFields, fillBlock, unknownFields } from '../../src/core/legal/textBlocks.ts'
import { encodeWav, wavSeconds } from '../../src/core/legal/wav.ts'
import { seal } from '../../src/server/secrets.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { setSetting } from '../../src/server/modules/system/settings.ts'
import { startModel } from '../assistant/model.ts'
import { allRefused, type LegalWorld, legalWorld } from './setup.ts'

const { answers, next, seen, settings, stop } = startModel()

let l: LegalWorld
beforeAll(async () => void (l = await legalWorld()))
afterAll(stop)

test('placeholders become values, gaps stay visible by their name', () => {
  expect(fillBlock('Für {{mandant}} fordern wir {{ forderung }} bis {{frist}}. [Grund]', { mandant: 'Tischlerei', forderung: null, frist: '12.01.2027' })).toBe(`Für Tischlerei fordern wir [${blockFields.forderung}] bis 12.01.2027. [Grund]`)
  expect(unknownFields('{{mandant}} {{gegenstand}} {{gebühren}} {{gegenstand}}')).toEqual(['gegenstand'])
})

test('a recording is a plain mono WAV file and knows its length', () => {
  const bytes = encodeWav(new Float32Array([0, 1, -1, 0.5, 2]), 16_000)
  const text = (from: number, to: number) => new TextDecoder().decode(bytes.subarray(from, to))
  const view = new DataView(bytes.buffer)
  expect([text(0, 4), text(8, 16), text(36, 40)]).toEqual(['RIFF', 'WAVEfmt ', 'data'])
  // PCM, one channel, 16,000 a second, 32,000 bytes a second, 2 bytes a sample, 16 bits.
  expect([view.getUint32(4, true), view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint32(28, true), view.getUint16(32, true), view.getUint16(34, true), view.getUint32(40, true)]).toEqual([46, 1, 1, 16_000, 32_000, 2, 16, 10])
  expect([0, 1, 2, 3, 4].map((n) => view.getInt16(44 + n * 2, true))).toEqual([0, 32_767, -32_768, 16_383, 32_767])
  expect(wavSeconds(encodeWav(new Float32Array(40_000), 16_000))).toBe(2.5)
  expect(wavSeconds(new TextEncoder().encode('kein Ton, nur Text in einer Datei mit der Endung wav'))).toBeNull()
})

test('own text blocks: checked, filled for the file, shared in the firm', async () => {
  const { clerk, id } = l
  await expect(clerk.call('legal.saveTextBlock', { title: 'Falsch', area: null, text: 'Für {{kunde}} schreiben wir.' })).rejects.toThrow('kunde')
  const { id: blockId } = await clerk.call('legal.saveTextBlock', { title: 'Fristsetzung', area: null, text: 'Für {{mandant}} erwarten wir die Zahlung von [Betrag] bis {{frist}}. Aktenzeichen {{akte}}.' })
  const { number, clientName } = await clerk.call('legal.matter', { id })
  const [block] = await clerk.call('legal.textBlocks', { matterId: id })
  expect(block).toMatchObject({ id: blockId, title: 'Fristsetzung' })
  expect(block.filled).toStartWith(`Für ${clientName} erwarten wir die Zahlung von [Betrag] bis `)
  expect(block.filled).toEndWith(`Aktenzeichen ${number}.`)
  expect((await clerk.call('assistant.matterBlocks', { matterId: id })).some((b: { title: string }) => b.title === 'Fristsetzung')).toBe(true)
  await clerk.call('legal.saveTextBlock', { id: blockId, title: 'Zahlungsfrist', area: 'civil', text: 'Bitte zahlen Sie bis {{frist}}.' })
  expect((await clerk.call('legal.textBlocks', { matterId: null }))[0]).toMatchObject({ title: 'Zahlungsfrist', area: 'civil', filled: 'Bitte zahlen Sie bis {{frist}}.' })
  await clerk.call('legal.removeTextBlock', { id: blockId })
  expect(await clerk.call('legal.textBlocks', { matterId: id })).toHaveLength(0)
})

const speech = encodeWav(new Float32Array(32_000).map((_, n) => Math.sin(n / 10) / 4), 16_000)
const record = (user: LegalWorld['clerk'], matterId: number, bytes = speech, fields: Record<string, string> = { title: 'Klageerwiderung' }) => {
  const form = new FormData()
  form.append('file', new File([bytes as BlobPart], 'diktat.wav', { type: 'audio/wav' }))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return user.fetch(`legal/matters/${matterId}/dictations`, { method: 'POST', body: form })
}

let dictation: number
test('a dictation is kept with the file, becomes a task and plays in parts', async () => {
  const { clerk, id } = l
  expect((await record(clerk, id, new TextEncoder().encode('kein Ton'))).status).toBe(400)
  const response = await record(clerk, id)
  expect(response.status).toBe(200)
  dictation = ((await response.json()) as { id: number }).id
  const [row] = await clerk.call('legal.dictations', { matterId: id })
  expect(row).toMatchObject({ id: dictation, title: 'Klageerwiderung', seconds: 2, done: false })
  const matter = await clerk.call('legal.matter', { id })
  expect(matter.tasks.find((t: { title: string }) => t.title.startsWith('Diktat schreiben: Klageerwiderung'))).toMatchObject({ status: 'open' })
  expect(matter.documents).toHaveLength(0)
  const sound = await clerk.fetch(`legal/matters/${id}/dictations/${dictation}`, { headers: { range: 'bytes=0-3' } })
  expect([sound.status, sound.headers.get('content-range'), await sound.text()]).toEqual([206, `bytes 0-3/${speech.length}`, 'RIFF'])
  expect((await (await clerk.fetch(`legal/matters/${id}/dictations/${dictation}`)).arrayBuffer()).byteLength).toBe(speech.length)
})

test('transcription goes to the firm\'s own model only when nothing has to be hidden from it', async () => {
  const { clerk, id, w } = l
  const { clientId } = await clerk.call('legal.matter', { id })
  await expect(clerk.call('legal.transcribe', { id: dictation })).rejects.toThrow('KI-Anbieter')
  const use = (o: object) => setSetting(w.db, 'assistant', { ...settings, key: '', ...o })
  use({ provider: 'openai' })
  await expect(clerk.call('legal.transcribe', { id: dictation })).rejects.toThrow('nicht freigegeben')
  saveClientSetting(w.db, clientId, 'assistant', { active: true })
  use({ provider: 'anthropic', key: seal(w.db, 'k') })
  await expect(clerk.call('legal.transcribe', { id: dictation })).rejects.toThrow('Tonaufnahmen')
  use({ provider: 'openai', url: 'https://ki.example.com/v1' })
  await expect(clerk.call('legal.transcribe', { id: dictation })).rejects.toThrow('Namen')
  use({ provider: 'openai' })
  next({ choices: [{ message: { content: 'Sehr geehrte Damen und Herren,\n\nwir zeigen an.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })
  expect(await clerk.call('legal.transcribe', { id: dictation })).toEqual({ text: 'Sehr geehrte Damen und Herren,\n\nwir zeigen an.' })
  const part = seen[0]!.body.messages.at(-1).content.find((x: { type: string }) => x.type === 'input_audio')
  expect(part.input_audio).toEqual({ data: Buffer.from(speech).toString('base64'), format: 'wav' })
  expect(answers).toHaveLength(0)
})

test('the letter closes the dictation and its task; an open one can be thrown away', async () => {
  const { clerk, id } = l
  expect((await clerk.call('legal.dictations', { matterId: id }))[0].text).toStartWith('Sehr geehrte')
  await clerk.call('legal.writeLetter', { matterId: id, to: 'client', subject: 'Sachstand', body: 'Sehr geehrte Damen und Herren, es geht voran.', dictationId: dictation })
  expect((await clerk.call('legal.dictations', { matterId: id }))[0]).toMatchObject({ done: true })
  const { tasks } = await clerk.call('legal.matter', { id })
  expect(tasks.find((t: { title: string }) => t.title.startsWith('Diktat schreiben')).status).toBe('done')
  const second = ((await (await record(clerk, id)).json()) as { id: number }).id
  await clerk.call('legal.removeDictation', { id: second })
  expect(await clerk.call('legal.dictations', { matterId: id })).toHaveLength(1)
  expect((await clerk.fetch(`legal/matters/${id}/dictations/${second}`)).status).toBe(404)
})

test('nobody reaches the dictations of a file they may not see', async () => {
  const { w, clerk, foreign } = l
  const { id: hidden } = (await (await record(w as unknown as LegalWorld['clerk'], foreign)).json()) as { id: number }
  expect((await clerk.fetch(`legal/matters/${foreign}/dictations/${hidden}`)).status).toBe(404)
  expect((await record(clerk, foreign)).status).toBe(404)
  // The number of a foreign dictation does not open it through the own file either.
  expect((await clerk.fetch(`legal/matters/${l.id}/dictations/${hidden}`)).status).toBe(404)
  expect(await allRefused(clerk, [['legal.dictations', { matterId: foreign }], ['legal.textBlocks', { matterId: foreign }], ['legal.transcribe', { id: hidden }], ['legal.closeDictation', { id: hidden }], ['legal.removeDictation', { id: hidden }]])).toEqual([])
  await expect(clerk.call('legal.writeLetter', { matterId: l.id, to: 'client', subject: 'Test', body: 'Ein Text, lang genug.', dictationId: hidden })).rejects.toThrow('gibt es nicht')
})
