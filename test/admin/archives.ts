import { createHash } from 'node:crypto'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { expect } from 'bun:test'
import { getClient } from '../../src/server/access.ts'
import type { Client } from '../../src/server/module.ts'
import type { Manifest } from '../../src/server/modules/system/transfer.ts'
import type { World } from '../helpers.ts'

/** Exports of a client on their way to another installation, and what somebody could do to them. */
export type Files = Record<string, Uint8Array>
export const bytes = (text: string) => new TextEncoder().encode(text)
export const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
export const list = 'einlesen/inhalt.json'

export const exportOf = async (w: World, id: number, who: { fetch(path: string): Promise<Response> } = w) => {
  const response = await who.fetch(`system/export/${id}`)
  expect(response.status).toBe(200)
  return new Uint8Array(await response.arrayBuffer())
}
export async function upload(w: World, parts: Uint8Array[]): Promise<string> {
  const { id } = await w.call<{ id: string }>('system.importStart', { files: parts.map((p, n) => ({ name: `teil-${n + 1}.zip`, size: p.length })) })
  for (const [n, p] of parts.entries()) {
    // Two pieces, as the browser does with a large file.
    const middle = Math.ceil(p.length / 2)
    for (const [at, piece] of [[0, p.subarray(0, middle)], [middle, p.subarray(middle)]] as const) {
      const response = await w.fetch(`system/import/${id}/${n}?at=${at}`, { method: 'POST', headers: { origin: 'http://localhost' }, body: piece as never })
      if (!response.ok) throw new Error(((await response.json()) as { error: string }).error)
    }
  }
  return id
}
export const bring = async (w: World, parts: Uint8Array[], number: number): Promise<Client> => {
  const { id } = await w.call<{ id: number }>('system.importClient', { id: await upload(w, parts), number })
  return getClient(w.db, id)
}
/** Changes the archive; `seal` writes the checksums anew, as somebody would who knows the format. */
export function tampered(archive: Uint8Array, change: (files: Files, manifest: Manifest) => void, seal = true): Uint8Array {
  const files = unzipSync(archive)
  const manifest = JSON.parse(strFromU8(files[list]!)) as Manifest
  change(files, manifest)
  if (seal) for (const [table, t] of Object.entries(manifest.tables)) {
    const content = files[`einlesen/${table}.jsonl`]
    if (content) Object.assign(t, { sha: sha(content), rows: strFromU8(content).split('\n').length - 1 })
  }
  files[list] = strToU8(JSON.stringify(manifest))
  return zipSync(files)
}
/** Rows of a table inside the archive, as objects. */
export function rows(files: Files, table: string, change: (row: Record<string, unknown>, n: number) => void) {
  const name = `einlesen/${table}.jsonl`
  const [head, ...lines] = strFromU8(files[name]!).split('\n').map((l) => JSON.parse(l) as unknown[])
  const next = lines.map((l, n) => {
    const row = Object.fromEntries(head!.map((h, i) => [h, l[i]]))
    change(row, n)
    return head!.map((h) => row[h as string])
  })
  files[name] = strToU8([head, ...next].map((l) => JSON.stringify(l)).join('\n'))
}
