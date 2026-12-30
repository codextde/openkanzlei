import type { World } from '../helpers.ts'

/** Stands in for a provider: keeps what it was sent and gives the next prepared answer. */
export interface Seen {
  path: string
  body: any
}
const usage = { input_tokens: 10, output_tokens: 5 }
export const says = (text: string) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage })
export const uses = (name: string, input: unknown, id = 'tu_1') => ({ content: [{ type: 'tool_use', id, name, input }], stop_reason: 'tool_use', usage })

/** Every test file starts its own: bun runs all files in one process, and one of them would stop the server of the others. */
export function startModel() {
  const seen: Seen[] = []
  const answers: unknown[] = []
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      seen.push({ path: new URL(req.url).pathname, body: await req.json() })
      return Response.json(answers.shift() ?? { error: { message: 'keine Antwort vorbereitet' } })
    },
  })
  return {
    seen, answers,
    stop: () => void server.stop(true),
    settings: { active: true, provider: 'anthropic' as const, url: `http://localhost:${server.port}`, model: 'claude-opus-5-6', readModel: '', key: 'k', vision: true, read: true, chat: true, letters: true, help: true, matters: true, forClients: false, mask: true },
    /** Everything that went over the line, as one text. */
    sent: () => JSON.stringify(seen.map((s) => s.body)),
    next(...list: unknown[]) {
      seen.length = 0
      answers.splice(0, answers.length, ...list)
    },
  }
}

export async function question(w: World, clientId: number, input: unknown, cookie = w.cookie) {
  const response = await w.fetch(`assistant/${clientId}/ask`, { method: 'POST', body: JSON.stringify(input), headers: { cookie, 'content-type': 'application/json' } })
  if (!response.ok) throw new Error(((await response.json()) as { error: string }).error)
  const lines = (await response.text()).trim().split('\n').map((l) => JSON.parse(l))
  return lines.at(-1) as { chatId: number; messageId: number; error?: string }
}
