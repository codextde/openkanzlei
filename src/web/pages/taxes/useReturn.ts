import { useCallback, useEffect, useRef, useState } from 'react'
import { effective, type Value } from '~/server/modules/taxes/forms/types.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'

export type ReturnData = Out<'taxes', 'return'>
export interface Editor {
  data: ReturnData
  locked: boolean
  saving: boolean
  /** What stands in a field now, with typing that is not saved yet. */
  value(path: string): Value
  /** Entered here, not taken over from elsewhere. */
  own(path: string): boolean
  set(path: string, value: Value): void
  flush(): void
}

const wait = 700
/** Keeps typing apart from what the server knows and saves it in small batches. */
export function useEditor(data: ReturnData): Editor {
  const client = useClient()
  const locked = !useCan('steuern:write') || data.status === 'filed' || data.status === 'assessed'
  const [draft, setDraft] = useState<Record<string, Value>>({})
  const waiting = useRef<Record<string, Value>>({})
  const flying = useRef(new Set<string>())
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const drop = () => setDraft((old) => {
    const left = Object.entries(old).filter(([path]) => path in waiting.current || flying.current.has(path))
    return left.length === Object.keys(old).length ? old : Object.fromEntries(left)
  })
  const save = api.taxes.save.useMutation({
    onSuccess: (_, input) => input.changes.forEach((c) => flying.current.delete(c.path)),
    // The server refused: show again what it has.
    onError: () => (flying.current.clear(), drop()),
  })
  const send = useRef(save.mutate)
  send.current = save.mutate

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    const changes = Object.entries(waiting.current).map(([path, value]) => ({ path, value }))
    waiting.current = {}
    for (const c of changes) flying.current.add(c.path)
    if (changes.length) send.current({ clientId: client.id, id: data.id, changes })
  }, [client.id, data.id])
  useEffect(() => flush, [flush])

  const stored = (path: string): Value => {
    const [key = '', item, field = ''] = path.split('/')
    return data.data[key]?.find((i) => i.id === item)?.values[field] ?? null
  }
  // Fresh figures from the server take over what has been saved.
  useEffect(drop, [data])

  const empty = (v: Value | undefined) => v === null || v === undefined || v === ''
  return {
    data,
    locked,
    saving: save.isPending || Object.keys(draft).length > 0,
    value: (path) => (path in draft && !empty(draft[path]) ? draft[path]! : path in draft ? (data.suggestions[path]?.value ?? null) : effective(data.data, data.suggestions, path)),
    own: (path) => (path in draft ? !empty(draft[path]) : !empty(stored(path))),
    set(path, value) {
      setDraft((old) => ({ ...old, [path]: value }))
      waiting.current[path] = value
      clearTimeout(timer.current)
      timer.current = setTimeout(flush, wait)
    },
    flush,
  }
}
