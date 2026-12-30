import { z } from 'zod'
import seed from '../../../data/lohn/kassen.json' with { type: 'json' }
import { today } from '../../../core/dates.ts'
import type { MasterFile } from '../../../core/payroll/masterFile.ts'
import { firstChange, rateChanges, useInsurers } from '../../../core/payroll/params.ts'
import { useFunds } from '../../../core/payroll/professionalFunds.ts'
import type { Db } from '../../db.ts'
import { admin, AppError, firm } from '../../module.ts'
import { readList } from '../documents/read/extract.ts'
import { getSetting, setSetting } from '../system/settings.ts'

/** Rates and receiving offices of the insurers: payroll programs have to take them from the official file, before the first pay run of a month (§ 95b SGB IV). */
const source = 'https://stammdatendatei.gkv-ag.de/V300/Stammdatendatei300.zip'

interface Stored extends MasterFile {
  /** When the program last had the current file. */
  checkedAt: string
}
const stored = (db: Db) => getSetting<Stored | null>(db, 'payroll.masterFile', null)
/** The first month whose rates came out differently with the last new file, and when that was. */
export const ratesChanged = (db: Db) => getSetting<{ month: string; at: string } | null>(db, 'payroll.ratesChanged', null)

/** With every start: the rates of this installation instead of those the program came with. */
export function applyMasterFile(db: Db): void {
  const own = stored(db)
  const newer = own && own.created >= seed.meta.stand ? own : null
  useInsurers(newer?.insurers)
  useFunds(newer?.funds)
}

/** Reads a file and refuses one that is older than what the program has, or from the future: that one would keep out every file after it. */
async function newMasterFile(db: Db, zip: Uint8Array): Promise<MasterFile> {
  const file = await readList(zip, 'insurers')
  if (file.created > today()) throw new AppError('Diese Datei trägt ein Datum in der Zukunft.')
  const known = stored(db)?.created ?? seed.meta.stand
  if (file.created < known && known <= today()) throw new AppError('Diese Datei ist älter als die Werte, die das Programm schon hat.')
  return file
}
/** Returns the day the file was made. */
export async function loadMasterFile(db: Db, zip: Uint8Array): Promise<string> {
  const file = await newMasterFile(db, zip)
  const month = firstChange(file.insurers)
  db.tx(() => {
    if (month) setSetting(db, 'payroll.ratesChanged', { month, at: new Date().toISOString() })
    setSetting(db, 'payroll.masterFile', { ...file, checkedAt: today() } satisfies Stored)
  })
  applyMasterFile(db)
  return file.created
}

/** Fetches the current file. The address gets nothing but the request. */
export async function refreshMasterFile(db: Db, fetcher: (url: string, init?: RequestInit) => Promise<Response> = fetch): Promise<void> {
  let zip: Uint8Array
  try {
    const response = await fetcher(source, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(String(response.status))
    zip = new Uint8Array(await response.arrayBuffer())
  } catch {
    throw new AppError('Die Stammdatendatei ist gerade nicht erreichbar. Bitte später noch einmal versuchen oder die Datei von Hand laden.')
  }
  await loadMasterFile(db, zip)
}

/** Once a day, where people are paid. */
export async function keepMasterFile(db: Db): Promise<void> {
  if (db.value('SELECT 1 FROM employees LIMIT 1')) await refreshMasterFile(db)
}

/** The rates the program came with, taken as checked: for the demo. */
export const checkedMasterFile = (db: Db): void => setSetting(db, 'payroll.masterFile', { created: seed.meta.stand, insurers: [], older: [], checkedAt: today() } satisfies Stored)

export function masterFileState(db: Db) {
  const own = stored(db)
  return { created: own?.created ?? seed.meta.stand, checkedAt: own?.checkedAt ?? null, older: own?.older ?? [], due: (own?.checkedAt ?? '').slice(0, 7) < today().slice(0, 7), source }
}

const zZip = z.base64().max(8_000_000)
const bytesOf = (zip: string) => new Uint8Array(Buffer.from(zip, 'base64'))
export const masterDataApi = {
  masterFile: firm('lohn:read', {}, (c) => masterFileState(c.db)),
  refreshMasterFile: firm('lohn:write', {}, async (c) => {
    await refreshMasterFile(c.db)
    c.audit('refresh', 'payrollMasterFile', null)
  }),
  /** Without a connection: the ZIP file as it was downloaded elsewhere. It holds for all clients and nobody vouches for it, so an administrator sees first what it changes. */
  previewMasterFile: admin({ zip: zZip }, async (c, i) => {
    const file = await newMasterFile(c.db, bytesOf(i.zip))
    return { created: file.created, older: file.older, changes: rateChanges(file.insurers) }
  }),
  loadMasterFile: admin({ zip: zZip }, async (c, i) => {
    c.audit('refresh', 'payrollMasterFile', null, { byHand: true, created: await loadMasterFile(c.db, bytesOf(i.zip)) })
  }),
}
