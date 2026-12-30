import { beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Client } from '../../src/server/module.ts'
import { parseMsg } from '../../src/server/modules/documents/msg.ts'
import { testClient, type World, world } from '../helpers.ts'
import { send } from './paper.ts'

/** Messages saved by Outlook. The samples come from the test data of Apache POI (Apache License 2.0, test-data/hsmf); the expected values are those of its own tests. */
const file = async (name: string) => new Uint8Array(await Bun.file(join(import.meta.dir, 'files', name)).arrayBuffer())

describe('Outlook messages', () => {
  test('sender, subject, day and text', async () => {
    const m = parseMsg(await file('quick.msg'))
    expect(m).toMatchObject({ subject: 'Test the content transformer', attachments: [] })
    expect(m.from).toContain('Kevin Roast')
    expect(m.date).toStartWith('2007-06-14')
    expect(m.text).toStartWith('The quick brown fox jumps over the lazy dog')
  })
  test('attachments with their long names, byte by byte', async () => {
    const { attachments } = parseMsg(await file('attachment_test_msg.msg'))
    expect(attachments.map((a) => [a.name, a.bytes.length])).toEqual([['test-unicode.doc', 24064], ['pj1.txt', 89]])
    expect([...attachments[0]!.bytes.subarray(0, 4)]).toEqual([0xd0, 0xcf, 0x11, 0xe0])
  })
  test('a message inside a message gives its attachments too', async () => {
    const { attachments } = parseMsg(await file('attachment_msg_pdf.msg'))
    const pdf = attachments.find((a) => a.name.endsWith('.pdf'))!
    expect(pdf.bytes.length).toBe(13539)
    expect(new TextDecoder('latin1').decode(pdf.bytes.subarray(0, 5))).toBe('%PDF-')
  })
  test('a damaged file, or one that runs in circles, is refused in a sentence', async () => {
    const good = await file('attachment_test_msg.msg')
    expect(() => parseMsg(good.subarray(0, 700))).toThrow('Outlook-Nachricht')
    expect(() => parseMsg(new Uint8Array(2000))).toThrow('Outlook-Nachricht')
    for (let seed = 1; seed < 400; seed++) {
      const bad = good.slice()
      // Every sector chain, every length and every name may be wrong.
      for (let n = 0; n < 12; n++) bad[(seed * 7919 + n * 104729) % bad.length] = (seed * 31 + n * 17) & 0xff
      const start = performance.now()
      try {
        parseMsg(bad)
      } catch (error) {
        expect((error as Error).message).toContain('Outlook-Nachricht')
      }
      expect(performance.now() - start).toBeLessThan(2000)
    }
    // All sectors point to the first one.
    const loop = good.slice()
    const fat = (new DataView(loop.buffer).getUint32(76, true) + 1) * 512
    new Uint32Array(loop.buffer, fat, 128).fill(1)
    try {
      parseMsg(loop)
    } catch (error) {
      expect((error as Error).message).toContain('Outlook-Nachricht')
    }
  }, 60_000)
})

describe('in the inbox', () => {
  let w: World
  let c: Client
  beforeAll(async () => {
    w = await world()
    c = testClient(w.db)
  })
  test('attachments become documents, a message without any is filed as a letter', async () => {
    const { body } = await send(w, c.id, [{ name: 'beleg.msg', bytes: await file('attachment_msg_pdf.msg') }, { name: 'nur-text.msg', bytes: await file('quick.msg') }])
    expect(body.refused).toEqual([])
    expect(body.taken.map((t) => t.name)).toEqual(['smbprn.00009008.KdcPjl.pdf', 'nur-text.msg'])
    const letter = await w.call('documents.get', { clientId: c.id, id: body.taken[1]!.id })
    expect(letter).toMatchObject({ kind: 'letter', title: 'Test the content transformer', date: '2007-06-14', mime: 'application/vnd.ms-outlook' })
    expect(letter.mail.from).toContain('Kevin Roast')
    expect((await w.call('documents.list', { clientId: c.id, search: 'brown fox' })).rows).toHaveLength(1)
  })
})
