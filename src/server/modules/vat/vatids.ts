import data from '../../../data/zm.json' with { type: 'json' }
import { compactNumber, isVatId } from '../../../core/checks.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { jsonAt, readRows } from '../../rows.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'

export interface VatIdCheck {
  id: number
  vatId: string
  service: 'evatr' | 'vies'
  at: string
  result: 'valid' | 'invalid'
  code: string | null
  message: string | null
  /** Number of the request at the authority, the proof. */
  requestId: string | null
  name: string | null
  city: string | null
  /** From an invalid answer: the days between which the number was or will be valid. */
  validFrom?: string | null
  validTo?: string | null
  /** Field by field: A agrees, B differs, C not asked, D not told by the country. */
  matches: Record<string, string>
}

const codes = new Map((data.evatr.status as { code: string; result: string; meaning: string }[]).map((s) => [s.code, s]))
const busy = new Set(data.vies.retry as string[])

/** The service said nothing about the number: busy, offline, or our own number is wrong. */
export class NoAnswer extends AppError {
  constructor(
    message: string,
    readonly reason: 'busy' | 'offline' | 'own' | 'limit',
  ) {
    super(message, undefined, reason === 'limit' ? 429 : reason === 'own' ? 400 : 503)
  }
}

/** The services are shared by everybody and block who asks too often. */
const perMinute = 20
let recent: number[] = []
/** Questions of the last minute. */
export function askedLately(): number {
  const now = Date.now()
  recent = recent.filter((at) => at <= now && at > now - 60_000)
  return recent.length
}
function throttle(): void {
  if (askedLately() >= perMinute) throw new NoAnswer(`Es sind höchstens ${perMinute} Abfragen je Minute möglich. Bitte kurz warten.`, 'limit')
  recent.push(Date.now())
}

/** Member states whose register is away right now, as the BZSt lists them. */
export async function statesAway(): Promise<Set<string>> {
  try {
    const response = await fetch(`${data.evatr.baseUrl}/app/v1/info/eu_mitgliedstaaten`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
    const list = (await response.json()) as { alpha2: string; verfuegbar: boolean }[]
    return new Set(list.filter((s) => s.verfuegbar === false).map((s) => s.alpha2))
  } catch {
    // The question itself will tell whether the service is there.
    return new Set()
  }
}

/** The BZSt answers one question at a time, so the next one waits for the last answer. */
let turn: Promise<unknown> = Promise.resolve()
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const mine = turn.then(run)
  turn = mine.catch(() => undefined)
  return mine
}

async function ask(url: string, body: unknown, service: string): Promise<Record<string, any>> {
  throttle()
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
    return (await response.json().catch(() => ({}))) as Record<string, any>
  } catch {
    throw new NoAnswer(`${service} ist gerade nicht erreichbar. Bitte die Internetverbindung prüfen und es später noch einmal versuchen.`, 'offline')
  }
}

type Outcome = Omit<VatIdCheck, 'id' | 'at' | 'vatId'> & { answer: unknown }
interface Partner {
  name: string | null
  city: string | null
  zip: string | null
  street: string | null
}

/** Confirmation of the BZSt (§ 18e UStG); with name and city it is the qualified one. */
async function evatr(own: string, vatId: string, partner: Partner): Promise<Outcome> {
  const qualified = partner.name && partner.city ? { firmenname: partner.name, ort: partner.city, ...(partner.zip ? { plz: partner.zip } : {}), ...(partner.street ? { strasse: partner.street } : {}) } : {}
  const send = async (more: object) => {
    const body = await inTurn(() => ask(`${data.evatr.baseUrl}/app/v1/abfrage`, { anfragendeUstid: own, angefragteUstid: vatId, ...more }, 'Die Bestätigungsabfrage des BZSt'))
    return { body, code: String(body.status ?? '') }
  }
  let { body, code } = await send(qualified)
  // After too many qualified questions the service wants a simple one before the next (status evatr-0008).
  if (codes.get(code)?.result === 'session') {
    ;({ body, code } = await send({}))
    if (codes.get(code)?.result === 'valid') ({ body, code } = await send(qualified))
  }
  const known = codes.get(code)
  if (known?.result === 'own') throw new NoAnswer(`Das BZSt nimmt die eigene USt-IdNr. ${own} nicht an: ${known.meaning}`, 'own')
  if (known?.result !== 'valid' && known?.result !== 'validWithRemark' && known?.result !== 'invalid') throw new NoAnswer(known?.meaning ?? 'Das BZSt hat eine unbekannte Antwort geschickt.', 'busy')
  const matches = Object.fromEntries(([['name', 'ergFirmenname'], ['city', 'ergOrt'], ['zip', 'ergPlz'], ['street', 'ergStrasse']] as const).flatMap(([k, f]) => (body[f] ? [[k, String(body[f])]] : [])))
  return { service: 'evatr', result: known.result === 'invalid' ? 'invalid' : 'valid', code, message: known.meaning, requestId: body.id ? String(body.id) : null, name: partner.name, city: partner.city, matches, answer: body }
}

async function vies(own: string | null, vatId: string): Promise<Outcome> {
  const body = await ask(`${data.vies.baseUrl}/check-vat-number`, { countryCode: vatId.slice(0, 2), vatNumber: vatId.slice(2), ...(own ? { requesterMemberStateCode: own.slice(0, 2), requesterNumber: own.slice(2) } : {}) }, 'VIES')
  const error = body.errorWrappers?.[0]?.error as string | undefined
  if (error || typeof body.valid !== 'boolean') {
    throw new NoAnswer(error && busy.has(error) ? 'Der Mitgliedstaat oder VIES antwortet gerade nicht. Bitte später noch einmal versuchen.' : `VIES hat die Anfrage abgelehnt${error ? ` (${error})` : ''}.`, 'busy')
  }
  const clean = (v: unknown) => (typeof v === 'string' && v.trim() && v !== '---' ? v.trim() : null)
  return { service: 'vies', result: body.valid ? 'valid' : 'invalid', code: null, message: body.valid ? 'Die USt-IdNr. ist gültig.' : 'Die USt-IdNr. ist nicht gültig.', requestId: clean(body.requestIdentifier), name: clean(body.name), city: clean(body.address), matches: {}, answer: body }
}

const german = (text: string | null | undefined): string | null => {
  const number = compactNumber(text ?? '')
  return number.startsWith('DE') && isVatId(number) ? number : null
}
/** The client asks for itself: the confirmation proves nothing for a business with another number. */
export const ownVatId = (client: Pick<Client, 'vatId'>): string | null => german(client.vatId)
export const ownMissing = 'Für die Abfrage beim BZSt braucht der Mandant eine eigene deutsche USt-IdNr. Bitte in den Stammdaten eintragen.'

export function refuseInDemo(db: Db): void {
  if (getSetting<boolean>(db, 'demo', false)) throw new AppError('Die Demo-Kanzlei sendet nichts an das BZSt oder an VIES. Die Beispiele zeigen, wie die Antworten aussehen.')
}

/** Asks the authority and keeps the answer as proof. */
export async function checkVatId(db: Db, client: Client, input: { vatId: string; service: 'evatr' | 'vies' }, userId: number | null): Promise<VatIdCheck> {
  const vatId = compactNumber(input.vatId)
  if (!isVatId(vatId)) throw new AppError('Der Aufbau dieser USt-IdNr. stimmt nicht.', 'vatId')
  refuseInDemo(db)
  const own = ownVatId(client)
  if (input.service === 'evatr') {
    if (vatId.startsWith('DE')) throw new AppError('Das BZSt bestätigt nur ausländische Nummern. Für deutsche bitte VIES wählen.')
    if (!own) throw new AppError(ownMissing)
  }
  const partner = db.one<Partner>("SELECT name, city, zip, street FROM partners WHERE clientId = ? AND upper(replace(replace(replace(vatId, ' ', ''), '.', ''), '-', '')) = ? ORDER BY kind LIMIT 1", [client.id, vatId])
  const outcome = input.service === 'evatr' ? await evatr(own!, vatId, partner ?? { name: null, city: null, zip: null, street: null }) : await vies(own ?? german(getSetting<FirmProfile>(db, 'firm', { name: '' }).vatId), vatId)
  const { matches, answer, ...rest } = outcome
  const at = new Date().toISOString()
  const id = db.insert('vatIdChecks', { clientId: client.id, vatId, at, ...rest, matches: JSON.stringify(matches), answer: JSON.stringify(answer), userId })
  return { id, vatId, at, ...rest, matches }
}

/** Days as the BZSt names them in its answer. */
export const validity = `${jsonAt('answer', '$.gueltigAb')} AS validFrom, ${jsonAt('answer', '$.gueltigBis')} AS validTo`
export const vatIdChecks = (db: Db, clientId: number, vatId?: string): VatIdCheck[] =>
  readRows('Prüfung einer USt-IdNr.', db.all<Omit<VatIdCheck, 'matches'> & { matches: string }>(`SELECT id, vatId, service, at, result, code, message, requestId, name, city, matches, ${validity} FROM vatIdChecks WHERE clientId = $clientId AND ($vatId IS NULL OR vatId = $vatId) ORDER BY id DESC LIMIT 500`, { clientId, vatId: vatId ? compactNumber(vatId) : null }), (r) => ({ ...r, matches: JSON.parse(r.matches) as Record<string, string> }))
