import type { World } from '../helpers.ts'

export interface Actor {
  id: number
  cookie: string
  /** Calls a procedure; throws the error text. */
  call<T = any>(name: string, input?: unknown): Promise<T>
  fetch(path: string, init?: RequestInit): Promise<Response>
}
const password = 'sehr-geheim-1'

async function post(w: World, path: string, input: unknown, cookie = ''): Promise<Response> {
  return w.fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(input ?? {}) })
}

export async function signIn(w: World, email: string, extra: Record<string, string> = {}, pass = password): Promise<{ response: Response; cookie: string; body: any }> {
  const response = await post(w, 'system.login', { email, password: pass, ...extra })
  return { response, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '', body: await response.json() }
}

export function actor(w: World, id: number, cookie: string): Actor {
  return {
    id, cookie,
    fetch: (path, init = {}) => w.fetch(path, { ...init, headers: { ...init.headers, cookie } }),
    async call(name, input) {
      const response = await post(w, name, input, cookie)
      const body = await response.json()
      if (!response.ok) throw new Error((body as { error: string }).error)
      return body as never
    },
  }
}

/** Invites a person as the admin does and signs them in. */
export async function person(w: World, user: Record<string, unknown> & { email: string }): Promise<Actor> {
  const { id, invite } = await w.call('system.saveUser', { name: user.email.split('@')[0], kind: 'client', role: 'client', ...user })
  const accepted = await post(w, 'system.acceptInvite', { token: invite, password })
  return actor(w, id, accepted.headers.get('set-cookie')!.split(';')[0]!)
}

export const upload = async (a: Actor, clientId: number, name: string, content: string | Uint8Array, fields: Record<string, string> = {}): Promise<{ ids: number[]; status: number; error?: string }> => {
  const form = new FormData()
  form.append('file', new File([content as BlobPart], name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  const response = await a.fetch(`portal/${clientId}/upload`, { method: 'POST', body: form })
  return { status: response.status, ...((await response.json()) as { ids: number[]; error?: string }) }
}
export const pdf = '%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'
