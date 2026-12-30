// Runs one job against the ERiC library in a process of its own: a crash in native code never reaches the server.
// Reads the job as JSON from stdin (the PIN never appears in the process list) and writes the reply behind a mark to stdout.
import { CString, dlopen, FFIType as T, type Pointer, ptr } from 'bun:ffi'
import { join } from 'node:path'
import { type EricJob, type EricReply, libraryName, oldestMajor, parseVersion, replyMark } from './library.ts'

const mac = process.platform === 'darwin'
const VALIDATE = 2
const SEND = 4
const PRINT = 32
const HINTS = 128

const kept: Buffer[] = []
/** NUL-terminated text that stays in memory until the process ends. */
const text = (value: string) => {
  const buffer = Buffer.from(`${value}\0`, 'utf8')
  kept.push(buffer)
  return ptr(buffer)
}
/** macOS wants paths in decomposed Unicode. */
const path = (value: string) => text(mac ? value.normalize('NFD') : value)

function load(dir: string) {
  const file = join(dir, libraryName)
  if (process.platform !== 'win32') {
    // ERiC looks its own symbols up globally; Bun does not load that way on Linux.
    const libc = dlopen(mac ? 'libSystem.B.dylib' : 'libc.so.6', { dlopen: { args: [T.ptr, T.i32], returns: T.ptr } })
    if (!libc.symbols.dlopen(path(file), mac ? 0x2 | 0x8 : 0x2 | 0x100)) throw new Error(`${file} lässt sich nicht laden. Passt die Bibliothek zu diesem Betriebssystem und Prozessor?`)
  }
  return dlopen(file, {
    EricInitialisiere: { args: [T.ptr, T.ptr], returns: T.i32 },
    EricBeende: { args: [], returns: T.i32 },
    EricEinstellungSetzen: { args: [T.ptr, T.ptr], returns: T.i32 },
    EricVersion: { args: [T.ptr], returns: T.i32 },
    EricRueckgabepufferErzeugen: { args: [], returns: T.ptr },
    EricRueckgabepufferInhalt: { args: [T.ptr], returns: T.ptr },
    EricRueckgabepufferLaenge: { args: [T.ptr], returns: T.u32 },
    EricRueckgabepufferFreigeben: { args: [T.ptr], returns: T.i32 },
    EricHoleFehlerText: { args: [T.i32, T.ptr], returns: T.i32 },
    EricCheckXML: { args: [T.ptr, T.ptr, T.ptr], returns: T.i32 },
    EricGetHandleToCertificate: { args: [T.ptr, T.ptr, T.ptr], returns: T.i32 },
    EricCloseHandleToCertificate: { args: [T.u32], returns: T.i32 },
    EricHoleZertifikatEigenschaften: { args: [T.u32, T.ptr, T.ptr], returns: T.i32 },
    EricBearbeiteVorgang: { args: [T.ptr, T.ptr, T.u32, T.ptr, T.ptr, T.ptr, T.ptr], returns: T.i32 },
  }).symbols
}

function run(job: EricJob): EricReply {
  const eric = load(job.dir)
  const withBuffer = <R>(fn: (buffer: Pointer) => R): R => {
    const buffer = eric.EricRueckgabepufferErzeugen() as Pointer | null
    if (!buffer) throw new Error('ERiC hat keinen Speicher mehr.')
    try {
      return fn(buffer)
    } finally {
      eric.EricRueckgabepufferFreigeben(buffer)
    }
  }
  const read = (buffer: Pointer): string => {
    const length = eric.EricRueckgabepufferLaenge(buffer)
    return length ? new CString(eric.EricRueckgabepufferInhalt(buffer) as Pointer, 0, length).toString() : ''
  }
  const errorText = (code: number) => (code === 0 ? '' : withBuffer((b) => (eric.EricHoleFehlerText(code, b), read(b))) || `ERiC-Fehler ${code}`)

  const started = eric.EricInitialisiere(path(job.dir), path(job.log))
  if (started !== 0) return { code: started, message: errorText(started), version: '' }
  const handle = new Uint32Array(1)
  let version = ''
  const reply = (code: number, more: Partial<EricReply> = {}): EricReply => ({ code, message: errorText(code), version, ...more })
  try {
    version = withBuffer((b) => (eric.EricVersion(b), read(b)))
    // Without a limit ERiC would wait for the server for ever.
    for (const [name, value] of [['transfer.connect_timeout', '30'], ['transfer.response_timeout', '90']] as const) {
      const code = eric.EricEinstellungSetzen(text(name), text(value))
      if (code !== 0) return reply(code)
    }
    if (job.action === 'version') return reply(0)
    const number = parseVersion(version)
    if (number && Number(number.split('.')[0]) < oldestMajor) return { code: -1, message: `ERiC ${number} ist zu alt. Nötig ist mindestens Version ${oldestMajor}.`, version }
    if (job.action === 'send' || job.action === 'certificate') {
      const code = eric.EricGetHandleToCertificate(ptr(handle), null, path(job.certificate ?? ''))
      if (code !== 0) return reply(code)
    }
    if (job.action === 'certificate') {
      return withBuffer((b) => {
        const code = eric.EricHoleZertifikatEigenschaften(handle[0]!, text(job.pin ?? ''), b)
        return reply(code, { certificate: read(b) })
      })
    }

    const xml = text(job.xml ?? '')
    const plugin = text(job.plugin ?? '')
    // The E-Bilanz has no plain schema check.
    if (job.action !== 'send' && !job.plugin?.startsWith('Bilanz_')) {
      const schema = withBuffer((b) => ({ code: eric.EricCheckXML(xml, plugin, b), result: read(b) }))
      if (schema.code !== 0) return reply(schema.code, { result: schema.result })
    }
    let flags = VALIDATE
    let print: Buffer | null = null
    let crypt: Buffer | null = null
    if (job.action === 'check') flags |= HINTS
    if (job.pdf) {
      flags |= PRINT
      print = Buffer.alloc(48)
      print.writeUInt32LE(4, 0)
      print.writeUInt32LE(job.action === 'send' ? 0 : 1, 4)
      print.writeBigUInt64LE(BigInt(path(job.pdf)), 16)
      kept.push(print)
    }
    if (job.action === 'send') {
      flags |= SEND
      crypt = Buffer.alloc(16)
      crypt.writeUInt32LE(3, 0)
      crypt.writeUInt32LE(handle[0]!, 4)
      crypt.writeBigUInt64LE(BigInt(text(job.pin ?? '')), 8)
      kept.push(crypt)
    }
    return withBuffer((result) =>
      withBuffer((server) => {
        const code = eric.EricBearbeiteVorgang(xml, plugin, flags, print && ptr(print), crypt && ptr(crypt), result, server)
        return reply(code, { result: read(result), server: read(server) })
      }),
    )
  } finally {
    if (handle[0]) eric.EricCloseHandleToCertificate(handle[0])
    eric.EricBeende()
  }
}

let reply: EricReply
try {
  reply = run((await Bun.stdin.json()) as EricJob)
} catch (error) {
  reply = { code: -1, message: error instanceof Error ? error.message : String(error), version: '' }
}
process.stdout.write(`\n${replyMark}${JSON.stringify(reply)}\n`)
