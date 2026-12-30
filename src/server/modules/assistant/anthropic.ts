import { AppError } from '../../module.ts'
import { type Answer, type Ask, base64, send, type ToolCall, type Turn } from './provider.ts'
import type { Access } from './settings.ts'

type Block = { type: string; [key: string]: unknown }

const pictures = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
function message(turn: Turn): { role: 'user' | 'assistant'; content: unknown } {
  if (turn.role === 'assistant') return { role: 'assistant', content: turn.raw ?? turn.text }
  if (turn.role === 'tools') return { role: 'user', content: turn.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.text, ...(r.error && { is_error: true }) })) }
  const files = (turn.files ?? []).flatMap((f): Block[] =>
    f.mime === 'application/pdf' ? [{ type: 'document', source: { type: 'base64', media_type: f.mime, data: base64(f.bytes) } }] : pictures.includes(f.mime) ? [{ type: 'image', source: { type: 'base64', media_type: f.mime, data: base64(f.bytes) } }] : [],
  )
  return { role: 'user', content: files.length > 0 ? [...files, { type: 'text', text: turn.text }] : turn.text }
}

/** Messages API of Anthropic, https://platform.claude.com/docs/en/api/messages/create */
export async function askAnthropic(access: Access, r: Ask): Promise<Answer> {
  const reply = await send(`${access.url}/v1/messages`, { 'x-api-key': access.key, 'anthropic-version': '2026-10-21' }, {
    model: access.model,
    max_tokens: r.maxTokens,
    system: r.system,
    messages: r.turns.map(message),
    cache_control: { type: 'ephemeral' },
    output_config: { effort: r.effort, ...(r.schema && { format: { type: 'json_schema', schema: r.schema } }) },
    ...(r.tools?.length && { tools: r.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema, strict: true })), tool_choice: { type: 'auto' } }),
  }, r.signal)
  if (!Array.isArray(reply.content)) throw new AppError('Unter dieser Adresse antwortet kein KI-Anbieter.', undefined, 502)
  // In these cases the content is incomplete or void and no tool may run.
  if (reply.stop_reason === 'refusal') throw new AppError(`Das Modell hat die Antwort abgelehnt.${reply.stop_details?.explanation ? ` (${reply.stop_details.explanation})` : ''}`, undefined, 502)
  if (reply.stop_reason === 'schema_enforcement_failed') throw new AppError('Die Antwort des Modells passte nicht zur Vorgabe. Bitte noch einmal versuchen.', undefined, 502)
  if (reply.stop_reason === 'max_tokens') throw new AppError('Die Antwort wurde zu lang und ist abgeschnitten. Bitte enger fragen.', undefined, 502)
  const content = reply.content as Block[]
  return {
    text: content.filter((b) => b.type === 'text').map((b) => b.text as string).join('\n').trim(),
    calls: reply.stop_reason === 'tool_use' ? content.filter((b) => b.type === 'tool_use').map((b): ToolCall => ({ id: b.id as string, name: b.name as string, input: b.input })) : [],
    raw: content,
    input: (reply.usage?.input_tokens ?? 0) + (reply.usage?.cache_read_input_tokens ?? 0) + (reply.usage?.cache_creation_input_tokens ?? 0),
    output: reply.usage?.output_tokens ?? 0,
  }
}
