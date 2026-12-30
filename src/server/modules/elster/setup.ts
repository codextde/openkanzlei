import { existsSync } from 'node:fs'
import { specialPrepaymentPayload, vatAdvancePayload } from '../../../core/elster/anmeldung.ts'
import { ericAdvice, readResult, readServerAnswer } from '../../../core/elster/answer.ts'
import { envelope } from '../../../core/elster/envelope.ts'
import { testTaxNumbers } from '../../../core/elster/taxnumber.ts'
import { today } from '../../../core/dates.ts'
import { xml } from '../../../core/xml.ts'
import pkg from '../../../../package.json' with { type: 'json' }
import type { Db } from '../../db.ts'
import { AppError } from '../../module.ts'
import { seal } from '../../secrets.ts'
import { setSetting } from '../system/settings.ts'
import { type ElsterSettings, elsterSettings, ericPath, missing, oldestMajor, parseVersion, runEric } from './eric/run.ts'
import { findLibrary, libraryName } from './eric/library.ts'

export const links = {
  developer: 'https://www.elster.de/elsterweb/infoseite/entwickler',
  register: 'https://www.elster.de/eportal/registrierung',
  portal: 'https://www.elster.de/eportal/start',
  bop: 'https://www.elster.de/bportal/start',
  privacy: 'https://www.elster.de/eportal/infoseite/datenschutz',
} as const

export const saveSettings = (db: Db, change: Partial<ElsterSettings>) => setSetting(db, 'elster', { ...elsterSettings(db), ...change })

/** Everything the page "ELSTER" shows; secrets and paths only for the administration. */
export function setupState(db: Db, admin: boolean) {
  const s = elsterSettings(db)
  const dir = findLibrary(ericPath(s))
  const major = Number(s.version?.split('.')[0])
  return {
    ready: missing(s).length === 0,
    missing: missing(s),
    test: s.test,
    library: { found: Boolean(dir), version: s.version, old: Boolean(major) && major < oldestMajor, name: libraryName, path: admin ? s.path : null, fixed: Boolean(process.env.OPENKANZLEI_ERIC), supported: !(process.platform === 'linux' && process.arch === 'arm64') },
    manufacturerId: s.manufacturerId,
    certificate: s.certificate && { name: s.certificate.name, pinStored: Boolean(s.certificate.pin), info: s.certificate.info ?? null, uploaded: Boolean(s.certificate.data) },
    privacy: s.privacy,
    links,
  }
}

/** Loads the library once and notes its version. */
export async function testLibrary(db: Db): Promise<string> {
  const outcome = await runEric(db, { action: 'version' })
  if (outcome.code !== 0) throw new AppError(ericAdvice[outcome.code] ?? outcome.message)
  const version = parseVersion(outcome.version)
  saveSettings(db, { version })
  if (version && Number(version.split('.')[0]) < oldestMajor) throw new AppError(`ERiC ${version} ist zu alt. Nötig ist mindestens Version ${oldestMajor}.`)
  return version ?? 'unbekannt'
}

export interface CertificateInput {
  name: string
  bytes?: Uint8Array
  path?: string
  pin: string
  keepPin: boolean
}
/** Keeps the certificate sealed. With ERiC in place the PIN is tried first. */
export async function saveCertificate(db: Db, input: CertificateInput): Promise<void> {
  if (input.path && !existsSync(input.path)) throw new AppError('Diese Datei gibt es auf dem Server nicht.', 'path')
  if (!input.path && !input.bytes?.length) throw new AppError('Bitte die Zertifikatsdatei (.pfx) auswählen.')
  const before = elsterSettings(db).certificate
  const certificate: NonNullable<ElsterSettings['certificate']> = { name: input.name, ...(input.path ? { path: input.path } : { data: seal(db, Buffer.from(input.bytes!).toString('base64')) }), ...(input.pin && input.keepPin ? { pin: seal(db, input.pin) } : {}) }
  saveSettings(db, { certificate })
  if (!findLibrary(ericPath(elsterSettings(db))) || !input.pin) return
  const outcome = await runEric(db, { action: 'certificate', pin: input.pin })
  if (outcome.code !== 0) {
    saveSettings(db, { certificate: before })
    throw new AppError(ericAdvice[outcome.code] ?? outcome.message, 'pin')
  }
  const until = outcome.certificate?.match(/(?:gueltigBis|GueltigBis|NotAfter)>\s*([^<]+?)\s*</)?.[1]
  if (until) saveSettings(db, { certificate: { ...certificate, info: `gültig bis ${until}` } })
}

/** Sends a made-up return with a published test tax number and the test mark. */
export async function testTransmission(db: Db, pin?: string): Promise<{ ok: boolean; text: string }> {
  const s = elsterSettings(db)
  const gaps = missing(s)
  if (gaps.length) throw new AppError(`Der Test geht noch nicht. Es fehlt: ${gaps.join(', ')}.`)
  const created = today()
  const year = Number(created.slice(0, 4))
  const head = { period: `${year}-01`, taxNumber: testTaxNumbers[0]!, sender: { name: 'Testfall OpenKanzlei', street: 'Musterstr. 1', zip: '80331', city: 'München' }, created }
  const payload = created.slice(5) < '02-01' ? specialPrepaymentPayload({ ...head, period: String(year) }, 100_000) : vatAdvancePayload(head, { '81': 1_000_000, '66': 45_025, '83': 144_975 })
  const message = envelope({ type: 'UStVA', version: String(year), payload: xml(payload), manufacturerId: s.manufacturerId, sender: head.sender.name, ticket: `test-${Date.now()}`, productVersion: pkg.version, test: true })
  const outcome = await runEric(db, { action: 'send', xml: message, plugin: `UStVA_${year}`, pin })
  const problem = readResult(outcome.result ?? '').errors[0]?.text ?? readServerAnswer(outcome.server ?? '').codes[0]?.text
  if (outcome.code === 0 && !problem) return { ok: true, text: `Der Testfall ist angekommen. Transferticket ${readServerAnswer(outcome.server ?? '').ticket ?? 'nicht mitgeteilt'}.` }
  return { ok: false, text: ericAdvice[outcome.code] ?? problem ?? outcome.message }
}
