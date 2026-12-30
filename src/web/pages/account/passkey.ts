import type { Out } from '../../api.ts'

const decode = (text: string) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0))
const encode = (data: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(data))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const list = (credentials: { type: 'public-key'; id: string }[]) => credentials.map((c) => ({ ...c, id: decode(c.id) }))

/** Why passkeys cannot work on this page, or null. Browsers want https and a name. */
export function passkeyHurdle(): string | null {
  if (!isSecureContext) return 'Passkeys gehen nur, wenn die Adresse dieser Seite mit https:// beginnt.'
  if (typeof PublicKeyCredential === 'undefined') return 'Dieser Browser kann keine Passkeys.'
  if (/^[\d.]+$|^\[/.test(location.hostname)) return 'Passkeys brauchen einen Namen in der Adresse, eine IP-Adresse reicht nicht.'
  return null
}

const reasons: Record<string, string> = {
  NotAllowedError: 'Abgebrochen, oder es gibt hier keinen passenden Passkey.',
  AbortError: 'Abgebrochen, oder es gibt hier keinen passenden Passkey.',
  InvalidStateError: 'Auf diesem Gerät gibt es schon einen Passkey für Ihren Zugang.',
}
async function ask<T extends AuthenticatorResponse>(rpId: string, start: () => Promise<Credential | null>): Promise<{ id: string; response: T }> {
  try {
    const { id, response } = (await start()) as PublicKeyCredential
    return { id, response: response as T }
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ''
    throw new Error(name === 'SecurityError' ? `Passkeys gelten hier nur unter der Adresse ${rpId}.` : (reasons[name] ?? 'Dieses Gerät hat den Passkey nicht angenommen.'))
  }
}

export async function makePasskey(options: Out<'system', 'startPasskey'>) {
  const publicKey = { ...options, challenge: decode(options.challenge), user: { ...options.user, id: decode(options.user.id) }, excludeCredentials: list(options.excludeCredentials) }
  const { response } = await ask<AuthenticatorAttestationResponse>(options.rp.id, () => navigator.credentials.create({ publicKey }))
  return { clientDataJSON: encode(response.clientDataJSON), attestationObject: encode(response.attestationObject) }
}

export async function askPasskey(options: Out<'system', 'startPasskeyLogin'>) {
  const publicKey = { ...options, challenge: decode(options.challenge), allowCredentials: list(options.allowCredentials) }
  const { id, response } = await ask<AuthenticatorAssertionResponse>(options.rpId, () => navigator.credentials.get({ publicKey }))
  return { id, clientDataJSON: encode(response.clientDataJSON), authenticatorData: encode(response.authenticatorData), signature: encode(response.signature), userHandle: response.userHandle && encode(response.userHandle) }
}
