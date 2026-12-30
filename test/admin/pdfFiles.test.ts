import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { Content } from 'pdfmake/interfaces'
import { renderPdf } from '../../src/server/pdf.ts'

const folder = mkdtempSync(join(tmpdir(), 'ok-pdf-'))
const secret = join(folder, 'secret.key')
writeFileSync(secret, 'TOP-SECRET')
afterAll(() => rmSync(folder, { recursive: true }))
const fonts = join(import.meta.dir, '../../node_modules/pdfmake/fonts/Roboto')

test('text renders with our type', async () => {
  expect((await renderPdf({ content: ['Müller, Straße, **fett**', { text: 'x', bold: true, italics: true }] })).length).toBeGreaterThan(2000)
})

test.each([secret, `${fonts}/../../../../${relative('/', secret)}`, `${fonts}/${relative(fonts, secret)}`, `file://${secret}`])('no file of this computer gets into a PDF: %s', async (src) => {
  for (const node of [{ attachment: { src, name: 'a' }, width: 10, height: 10 }, { image: src }] as unknown as Content[]) {
    const pdf = await renderPdf({ content: [node], compress: false }).catch(() => new Uint8Array())
    expect(Buffer.from(pdf).includes('TOP-SECRET')).toBe(false)
  }
})
