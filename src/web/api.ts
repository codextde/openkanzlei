import { hashKey, notifyManager, QueryClient, useMutation, useQuery, type UseMutationResult, type UseQueryResult } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import type { Proc } from '~/server/module.ts'
import type { modules } from '~/server/modules/index.ts'
import { toast } from './kit/toast.tsx'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly field?: string,
  ) {
    super(message)
  }
}

type Modules = typeof modules
type Input<P> = P extends Proc<infer I, any> ? I : never
type Output<P> = P extends Proc<any, infer O> ? O : never
type Args<I> = Record<never, never> extends I ? [input?: I] : [input: I]

interface MutationOptions<O, I> {
  /** Toast after it worked. */
  success?: string | ((output: O, input: I) => string)
  onSuccess?: (output: O, input: I) => void
  /** Return true when the error is shown elsewhere; otherwise it becomes a toast. */
  onError?: (error: ApiError) => boolean | void
}

interface Endpoint<I, O> {
  /** Loads and caches. Pass `false` as input to wait, e.g. `id ? { id } : false`. */
  use(...args: Args<I> extends [input?: I] ? [input?: I | false, options?: QueryOptions] : [input: I | false, options?: QueryOptions]): UseQueryResult<O, ApiError>
  /** Writes; afterwards every query on the page is refreshed. */
  useMutation(options?: MutationOptions<O, I>): UseMutationResult<O, ApiError, I>
  call(...args: Args<I>): Promise<O>
  types: { input: I; output: O }
}
interface QueryOptions {
  refetchInterval?: number
  keepPrevious?: boolean
}

type Api = { [M in keyof Modules]: { [P in keyof Modules[M]['api']]: Endpoint<Input<Modules[M]['api'][P]>, Output<Modules[M]['api'][P]>> } }

/** The output of a procedure: `Out<'ledger', 'entries'>`. */
export type Out<M extends keyof Modules, P extends keyof Modules[M]['api']> = Output<Modules[M]['api'][P]>

export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, retry: (count, error) => !(error instanceof ApiError) && count < 2, refetchOnWindowFocus: false } } })

/** Entries the server could not read, by the query they are missing in. */
const unreadable = new Map<string, string[]>()
const cache = queryClient.getQueryCache()
const watch = (changed: () => void) => cache.subscribe(notifyManager.batchCalls(changed))
const onPage = () => (unreadable.size ? [...new Set(cache.findAll({ type: 'active' }).flatMap((q) => unreadable.get(q.queryHash) ?? []))].join('\n') : '')
/** Those missing on the page that is open. */
export const useUnreadable = (): string[] => useSyncExternalStore(watch, onPage).split('\n').filter(Boolean)
const refusal = (names: string[]) => new ApiError(`Nicht lesbar: ${names.join('; ')}. ${names.length === 1 ? 'Ohne diesen Eintrag geht es hier nicht weiter. Eine ältere Datensicherung kann ihn' : 'Ohne diese Einträge geht es hier nicht weiter. Eine ältere Datensicherung kann sie'} noch enthalten.`, 409)
/** Before a file is made from what the page shows: a row it had to leave out would be missing there without a word. */
export function mustBeWhole(): void {
  const names = onPage()
  if (names) throw refusal(names.split('\n'))
}

async function request(path: string, init: RequestInit, queryKey?: unknown[]): Promise<unknown> {
  const response = await fetch(`/api/${path}`, { credentials: 'same-origin', ...init }).catch(() => {
    throw new ApiError('Der Server antwortet nicht. Bitte die Verbindung prüfen.', 0)
  })
  const body = (await response.json().catch(() => null)) as { error?: string; field?: string } | null
  const missing = response.headers.get('x-openkanzlei-unreadable')
  const names = missing ? (JSON.parse(decodeURIComponent(missing)) as string[]) : null
  if (queryKey && names) unreadable.set(hashKey(queryKey), names)
  else if (queryKey) unreadable.delete(hashKey(queryKey))
  // No page shows what is missing: the answer goes into a form or a file.
  else if (names) throw refusal(names)
  if (response.ok) return body
  if (response.status === 401 && !path.startsWith('system.')) void queryClient.invalidateQueries({ queryKey: ['system', 'me'] })
  throw new ApiError(body?.error ?? 'Das hat nicht geklappt.', response.status, body?.field)
}

const call = (path: string, input: unknown, queryKey?: unknown[]) => request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input ?? {}) }, queryKey)

/** Uploads to a raw route: upload('/documents/7', files). */
export function upload<T>(path: string, files: File[] | FileList, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData()
  for (const file of files) form.append('file', file)
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  return request(path.replace(/^\//, ''), { method: 'POST', body: form }).then((result) => {
    void queryClient.invalidateQueries()
    return result as T
  })
}

export const fileUrl = (path: string) => `/api/${path.replace(/^\//, '')}`
/** Address of a stored document. */
export const documentUrl = (clientId: number, id: number, download = false) => `/api/files/${clientId}/${id}${download ? '?download=1' : ''}`

const endpoint = (module: string, name: string) => ({
  call: (input: unknown) => call(`${module}.${name}`, input),
  use: (input?: unknown, options: QueryOptions = {}) =>
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useQuery({ queryKey: [module, name, input ?? {}], queryFn: ({ queryKey }) => call(`${module}.${name}`, input, queryKey), enabled: input !== false, refetchInterval: options.refetchInterval, placeholderData: options.keepPrevious === false ? undefined : (previous: unknown) => previous }),
  useMutation: (options: MutationOptions<unknown, unknown> = {}) =>
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useMutation({
      mutationFn: (input: unknown) => call(`${module}.${name}`, input),
      onSuccess: (output, input) => {
        void queryClient.invalidateQueries()
        if (options.success) toast(typeof options.success === 'function' ? options.success(output, input) : options.success)
        options.onSuccess?.(output, input)
      },
      onError: (error) => {
        if (!options.onError?.(error as ApiError)) toast(error.message, 'bad')
      },
    }),
})

export const api = new Proxy({}, { get: (_, module: string) => new Proxy({}, { get: (__, name: string) => endpoint(module, name) }) }) as Api
