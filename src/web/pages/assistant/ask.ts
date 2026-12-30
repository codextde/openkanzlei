import { useEffect, useRef, useState } from 'react'
import { fileUrl, queryClient } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'

interface Running {
  question: string
  steps: string[]
}
type Line = { step?: string; error?: string; chatId?: number }

/** Asks and follows what the model looks up. The finished answer is then loaded with the conversation. */
export function useAsk(onDone: (chatId: number) => void) {
  const client = useClient()
  const { label: period } = usePeriod()
  const [running, setRunning] = useState<Running | null>(null)
  const [error, setError] = useState('')
  const stop = useRef<AbortController>(undefined)
  useEffect(() => () => stop.current?.abort(), [])

  /** `body` is a question, or the start of an own assistant; `question` is what the page shows meanwhile. */
  const ask = async (question: string, body: { question: string; chatId?: number; documentId?: number } | { recipe: { id: number; values: Record<string, string> } }) => {
    const control = (stop.current = new AbortController())
    setError('')
    setRunning({ question, steps: [] })
    try {
      const response = await fetch(fileUrl(`assistant/${client.id}/ask`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify('recipe' in body ? body : { ...body, period }), signal: control.signal })
      if (!response.ok || !response.body) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Das hat nicht geklappt.')
      let rest = ''
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        const lines = (rest + part.value).split('\n')
        rest = lines.pop()!
        for (const line of lines.filter(Boolean).map((l) => JSON.parse(l) as Line)) {
          if (line.error) throw new Error(line.error)
          if (line.step) setRunning((r) => r && { ...r, steps: [...r.steps, line.step!] })
          if (line.chatId) {
            await queryClient.invalidateQueries({ queryKey: ['assistant'] })
            onDone(line.chatId)
          }
        }
      }
      return true
    } catch (e) {
      if (!control.signal.aborted) setError(e instanceof TypeError ? 'Die Verbindung ist abgebrochen. Bitte noch einmal fragen.' : (e as Error).message)
      return false
    } finally {
      if (stop.current === control) setRunning(null)
    }
  }
  return { ask, running, error, cancel: () => stop.current?.abort() }
}
