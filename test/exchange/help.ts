import { expect } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { unzipSync } from 'fflate'
import { fromBytes, readCsv } from '../../src/core/exchange/text.ts'
import { getClient } from '../../src/server/access.ts'
import type { Client } from '../../src/server/module.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import type { World } from '../helpers.ts'

/** A client whose numbers at the receiving firm are known. */
export function withNumbers(w: World, c: Client): Client {
  saveClientSetting(w.db, c.id, 'exchange', { clientNumber: c.number })
  return getClient(w.db, c.id)
}

export interface Uploaded {
  package: string
  ids: number[]
}
export async function send(w: World, clientId: number, files: { name: string; bytes: Uint8Array | string }[], cookie?: string): Promise<Uploaded> {
  const body = new FormData()
  for (const f of files) body.append('file', new File([f.bytes as BlobPart], f.name))
  const response = await w.fetch(`exchange/${clientId}/import`, { method: 'POST', body, ...(cookie ? { headers: { cookie } } : {}) })
  const result = (await response.json()) as Uploaded & { error?: string }
  if (!response.ok) throw new Error(result.error)
  return result
}
/** Takes one file over and waits for large ones. */
export async function take(w: World, clientId: number, id: number, options: Record<string, unknown> = {}) {
  if (Object.keys(options).length) await w.call('exchange.saveImport', { clientId, id, options })
  let state = await w.call('exchange.runImport', { clientId, id })
  while (state.status === 'running') {
    await Bun.sleep(20)
    const { file } = await w.call('exchange.importCheck', { clientId, id })
    state = file
  }
  return state
}
export async function download(w: World, path: string): Promise<Record<string, Uint8Array>> {
  const response = await w.fetch(path)
  expect(response.status).toBe(200)
  return unzipSync(new Uint8Array(await response.arrayBuffer()))
}
export const text = (bytes: Uint8Array | undefined): string => fromBytes(bytes!)
export const sample = async (name: string): Promise<Uint8Array> => new Uint8Array(await Bun.file(`${import.meta.dir}/../../src/data/formats/samples/${name}`).arrayBuffer())
/** Trial balance as { account: balance }. */
export async function trial(w: World, clientId: number, fiscalYearId: number): Promise<Record<string, number>> {
  const rows = w.db.all<{ account: string; b: number }>('SELECT account, SUM(debit - credit) AS b FROM postings WHERE clientId = ? AND fiscalYearId = ? GROUP BY account HAVING b <> 0 ORDER BY account', [clientId, fiscalYearId])
  return Object.fromEntries(rows.map((r) => [r.account, r.b]))
}

/** What xmllint has to say about an index.xml in a package. */
export function complaints(files: Record<string, Uint8Array>, index = 'index.xml'): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'z3-'))
  try {
    for (const [name, bytes] of Object.entries(files)) (mkdirSync(dirname(join(dir, name)), { recursive: true }), writeFileSync(join(dir, name), bytes))
    const run = Bun.spawnSync(['xmllint', '--noout', '--nonet', '--valid', join(dir, index)])
    // The content model of Media is not deterministic in the DTD itself; official files get the same message.
    return run.stderr.toString().split('\n').filter((l) => /validity error|parser error/.test(l) && !/Content model of Media is not determinist/.test(l))
  } finally {
    rmSync(dir, { recursive: true })
  }
}
/** Rows of a CSV of a package as records. */
export function records(files: Record<string, Uint8Array>, name: string): Record<string, string>[] {
  const [head, ...rows] = readCsv(text(files[name]), ';')
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i]!])))
}
