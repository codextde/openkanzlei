import { signedWith } from '../../../core/cash/tse/archive.ts'
import type { Certificate } from '../../../core/cash/tse/certificate.ts'
import { type Finding, readRevocations, type RevocationList, revocationsOf } from '../../../core/cash/tse/revocation.ts'
import { type Db, json } from '../../db.ts'
import { AppError } from '../../module.ts'
import { getSigned } from '../system/outside.ts'
import { getFile, type TillFile } from './archive.ts'
import { deviceBytes } from './devices.ts'
import { rootsOf } from './roots.ts'
import { readable } from './upload.ts'

export interface Revocation {
  checkedAt: string
  /** Lists read from the web or handed over as files. */
  how: 'web' | 'file'
  results: Finding[]
}
const most = 4

/** The chain of a stored export and the time of each signature. */
function chainOfFile(db: Db, clientId: number, fileId: number): { file: TillFile; chain: Certificate[]; times: string[] } {
  const file = getFile(db, clientId, fileId) as TillFile & { fingerprint: string }
  if (file.format !== 'tse') throw new AppError('Zertifikate gibt es nur im Export einer TSE.')
  const tar = deviceBytes(db, file)
  if (!tar) throw new AppError('Die Originaldatei liegt nicht mehr bei den Belegen.')
  const serial = json<{ serial: string }>(file.device, { serial: '' }).serial
  const found = readable(() => signedWith(tar, serial, rootsOf(db).map((r) => r.certificate)))
  if (!found.chain.length) throw new AppError('Im Export fehlt das Zertifikat der TSE.')
  return { file, ...found }
}

function keep(db: Db, file: TillFile, revocation: Omit<Revocation, 'checkedAt'>): Revocation {
  const value = { checkedAt: new Date().toISOString(), ...revocation }
  db.update('tillFiles', file.id, { revocation: JSON.stringify(value) })
  return value
}
const utc = () => new Date().toISOString().slice(0, 19)

/** Asks the authorities whose addresses stand in the certificates (BSI TR-03153-1 section 10.2.3). Only on a click. */
export async function checkOnline(db: Db, clientId: number, fileId: number, get: typeof getSigned = getSigned): Promise<Revocation> {
  const { file, chain, times } = chainOfFile(db, clientId, fileId)
  const addresses = [...new Set(chain.flatMap((c) => c.lists.slice(0, 1)))].slice(0, most)
  if (!addresses.length) throw new AppError('In den Zertifikaten dieser TSE steht keine Internetadresse einer Sperrliste. Laden Sie die Sperrliste von der Seite des Herstellers und wählen Sie die Datei hier aus.')
  const lists: RevocationList[] = []
  const troubles = new Map<string, string>()
  for (const address of addresses) {
    try {
      const { status, body } = await get(address)
      if (status !== 200) throw new AppError(`Der Server antwortet mit ${status}.`)
      lists.push(readable(() => readRevocations(body)))
    } catch (error) {
      troubles.set(address, `${URL.canParse(address) ? new URL(address).host : address.slice(0, 80)}: ${(error as Error).message}`)
    }
  }
  if (!lists.length) throw new AppError(`Keine Sperrliste ließ sich abrufen. ${[...troubles.values()].join(' ')}`)
  const results = revocationsOf(chain, lists, utc(), times).map((r, i) => (r.state === 'unchecked' ? { ...r, why: troubles.get(chain[i]!.lists[0] ?? '') ?? r.why } : r))
  return keep(db, file, { how: 'web', results })
}

/** The same with lists somebody fetched in the browser. */
export function checkFiles(db: Db, clientId: number, fileId: number, files: Uint8Array[]): Revocation {
  const { file, chain, times } = chainOfFile(db, clientId, fileId)
  const lists = files.map((b) => readable(() => readRevocations(b)))
  const results = revocationsOf(chain, lists, utc(), times)
  if (results.every((r) => r.state === 'unchecked')) throw new AppError(`${results[0]!.why} Passt die Datei zu dieser TSE?`)
  return keep(db, file, { how: 'file', results })
}
