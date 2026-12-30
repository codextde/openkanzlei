import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Db } from '../../../db.ts'
import { AppError } from '../../../module.ts'
import { unseal } from '../../../secrets.ts'
import { getSetting } from '../../system/settings.ts'
import { type EricJob, type EricReply, findLibrary, replyMark } from './library.ts'

export { oldestMajor, parseVersion } from './library.ts'

export interface ElsterSettings {
  /** Folder of the ERiC library on the server. */
  path: string
  /** Five digits, issued to the operator of this installation. */
  manufacturerId: string
  /** Every transmission carries the test mark and counts as not filed. */
  test: boolean
  certificate: { name: string; /** Sealed file, base64. */ data?: string; /** Or a file on the server. */ path?: string; pin?: string; info?: string } | null
  privacy: { at: string; by: string } | null
  version: string | null
}
export const elsterSettings = (db: Db): ElsterSettings => ({ path: '', manufacturerId: '', test: false, certificate: null, privacy: null, version: null, ...getSetting<Partial<ElsterSettings>>(db, 'elster', {}) })
export const ericPath = (s: ElsterSettings): string => process.env.OPENKANZLEI_ERIC || s.path

/** What is still missing before ERiC can send, in the order people have to do it. */
export function missing(s: ElsterSettings): string[] {
  return [
    !findLibrary(ericPath(s)) && 'ERiC-Bibliothek',
    !/^\d{5}$/.test(s.manufacturerId) && 'HerstellerID',
    !s.certificate && 'Zertifikat',
    !s.privacy && 'Bestätigung der Datenschutzhinweise',
  ].filter((m): m is string => Boolean(m))
}

type Input = Omit<EricJob, 'dir' | 'log' | 'certificate' | 'pdf'> & { print?: boolean }
export interface EricOutcome extends EricReply {
  pdf: Uint8Array | null
  /** The process ended without an answer: nobody knows whether something was sent. */
  lost: boolean
}

const limit = Number(process.env.OPENKANZLEI_ERIC_TIMEOUT ?? 180_000)

/** Only what a process needs: neither our key nor library paths, which ERiC does not tolerate. */
const childEnv = () => Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'TEMP', 'SystemRoot', 'LANG'].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])))

/** Starts the worker for one job and hands back what it says. */
export async function runEric(db: Db, input: Input): Promise<EricOutcome> {
  const settings = elsterSettings(db)
  const dir = findLibrary(ericPath(settings))
  if (!dir) throw new AppError('Die ERiC-Bibliothek ist nicht eingerichtet. Unter „ELSTER“ steht, was fehlt.')
  const work = mkdtempSync(join(tmpdir(), 'ok-eric-'))
  const log = join(db.dir, 'eric')
  mkdirSync(log, { recursive: true, mode: 0o700 })
  try {
    const job: EricJob = { ...input, dir, log }
    if (input.print) job.pdf = join(work, 'protokoll.pdf')
    if (input.action === 'send' || input.action === 'certificate') {
      const cert = settings.certificate
      if (!cert) throw new AppError('Es ist kein ELSTER-Zertifikat hinterlegt.')
      if (cert.data) {
        job.certificate = join(work, 'zertifikat.pfx')
        writeFileSync(job.certificate, Buffer.from(unseal(db, cert.data), 'base64'), { mode: 0o600 })
      } else job.certificate = cert.path!
      job.pin = input.pin || (cert.pin ? unseal(db, cert.pin) : '')
      if (!job.pin) throw new AppError('Bitte die PIN des Zertifikats eingeben.', 'pin')
    }
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'worker.ts')], { stdin: new Blob([JSON.stringify(job)]), stdout: 'pipe', stderr: 'pipe', timeout: limit, env: childEnv() })
    const [output] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    const answer = output.split(replyMark)[1]
    if (!answer) return { code: -2, message: 'Die ERiC-Bibliothek ist abgestürzt oder hat nicht geantwortet.', version: '', pdf: null, lost: true }
    const pdf = job.pdf && existsSync(job.pdf) ? new Uint8Array(readFileSync(job.pdf)) : null
    return { ...(JSON.parse(answer) as EricReply), pdf, lost: false }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
