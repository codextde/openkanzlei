import { createHash } from 'node:crypto'
import type { IsoDate } from '../../../../core/dates.ts'
import { type AnswerFile, readAnswers } from '../../../../core/payroll/svAnswers.ts'
import { type Certificate, authoritiesOf, isRevoked, pathOf, readCertificate, type Revoked, roots } from '../../../../core/payroll/transport/certificates.ts'
import { decrypt, MessageError, openSigned, receiversOf, unzip } from '../../../../core/payroll/transport/cms.ts'
import { type ExtraAnswer, ExtraError, readExtra } from '../../../../core/payroll/transport/extra.ts'
import { servers } from '../../../../core/payroll/transport/procedures.ts'

/** Runs in the thread for files of strangers: opens what came encrypted, and takes the messages of the servers apart. */
export interface Openers {
  /** Our keys as PEM, each with its certificate in base64. */
  keys: { key: string; certificate: string }[]
  /** The stored list of receivers, base64. */
  offices: string[]
  revoked: Revoked | null
  /** Fingerprints of the PCA certificates the server trusts. */
  roots: string[]
  day: IsoDate
}
export interface SealedAnswer {
  data: Uint8Array
  hash: string
  /** Null when the reader does not know this kind of file. */
  file: AnswerFile | null
}
const read = (list: string[]): Certificate[] => list.map((c) => readCertificate(Buffer.from(c, 'base64')))
/** The result of an audit comes as a paper (code EBP); the message around it names whom it is for. */
const paperOf = (data: Uint8Array, hash: string): AnswerFile => ({
  mark: 'EBP', sender: servers.dsrv.number, receiver: '', accepted: [], other: 0, breaches: [],
  answers: [{
    key: `audit:paper:${hash}`, reference: null, company: null, mark: null, sender: servers.dsrv.number, created: null, person: { number: null, svNumber: null, firstName: null, lastName: null, birthDate: null },
    data: { kind: 'audit', books: false, result: 'paper', file: null, code: null, text: '', errors: [], changes: [], paper: Buffer.from(data).toString('base64') },
  }],
})

export function openSealed(bytes: Uint8Array, o: Openers): SealedAnswer {
  const wanted = receiversOf(bytes)
  const own = o.keys.map((k) => ({ key: k.key, certificate: read([k.certificate])[0]! })).find((k) => wanted.some((id) => Buffer.compare(id, k.certificate.id) === 0))
  if (!own) throw new MessageError('Diese Datei ist für ein anderes Zertifikat verschlüsselt als die des Absenders.')
  // From here on every failure reads the same: different words would tell somebody with a file that is not theirs how far it got.
  try {
    o.roots.forEach((r) => roots.add(r))
    const { data: packed, signer, certificates } = openSigned(decrypt(bytes, own))
    const offices = read(o.offices)
    const known = offices.some((c) => !c.authority && c.number === signer.number)
    if (!known || isRevoked(signer, o.revoked) || !pathOf(signer, authoritiesOf([...certificates, ...offices], o.day), o.day)) throw new MessageError('')
    const data = unzip(packed)
    const hash = createHash('sha256').update(data).digest('hex')
    const file = Buffer.from(data.subarray(0, 5)).toString('latin1') === '%PDF-' ? paperOf(data, hash) : answersIn(data)
    // A Werteliste has no field for its sender.
    if (file?.sender === '') for (const said of [file, ...file.answers]) said.sender = signer.number!
    if (file && file.sender !== signer.number) throw new MessageError('')
    return { data, hash, file }
  } catch {
    throw new MessageError('Diese Datei ist beschädigt, oder sie ist nicht von der Annahmestelle signiert, die darin als Absender steht. Gültig sind nur die Stellen aus der eingelesenen Liste.')
  }
}
/** What the reader does not know is kept for somebody to look at. */
function answersIn(data: Uint8Array): AnswerFile | null {
  try {
    return readAnswers(data)
  } catch {
    return null
  }
}

export type Reply = { answer: ExtraAnswer } | { failed: { text: string; code: string; refused: boolean } }
export function readReply(bytes: Uint8Array, type: string): Reply {
  try {
    return { answer: readExtra(type, bytes) }
  } catch (error) {
    if (error instanceof ExtraError) return { failed: { text: error.message, code: error.code, refused: error.refused } }
    throw error
  }
}
