import { AppError } from '../../module.ts'
import { type Answer, type Ask, base64, send, type ToolCall, type Turn } from './provider.ts'
import type { Access } from './settings.ts'

interface RawMessage {
  role: 'assistant'
  content: string | null
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
}

function messages(turn: Turn, vision: boolean): unknown[] {
  if (turn.role === 'assistant') return [turn.raw ?? { role: 'assistant', content: turn.text }]
  if (turn.role === 'tools') return turn.results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.error ? `Fehler: ${r.text}` : r.text }))
  const files = (turn.files ?? []).flatMap((f): unknown[] => (vision && f.mime.startsWith('image/') ? [{ type: 'image_url', image_url: { url: `data:${f.mime};base64,${base64(f.bytes)}` } }] : f.mime === 'audio/wav' ? [{ type: 'input_audio', input_audio: { data: base64(f.bytes), format: 'wav' } }] : []))
  return [{ role: 'user', content: files.length > 0 ? [...files, { type: 'text', text: turn.text }] : turn.text }]
}

/** Chat Completions as spoken by OpenAI, Azure, Mistral, vLLM, LM Studio and Ollama. */
export async function askOpenAi(access: Access, r: Ask): Promise<Answer> {
  const reply = await send(`${access.url}/chat/completions`, access.key ? { authorization: `Bearer ${access.key}` } : {}, {
    model: access.model,
    messages: [{ role: 'system', content: r.system }, ...r.turns.flatMap((t) => messages(t, access.vision))],
    ...(r.schema && { response_format: { type: 'json_schema', json_schema: { name: 'antwort', strict: true, schema: r.schema } } }),
    ...(r.tools?.length && { tools: r.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) }),
  }, r.signal)
  const choice = reply.choices?.[0]
  if (!choice?.message) throw new AppError('Unter dieser Adresse antwortet kein KI-Anbieter.', undefined, 502)
  const answer = choice.message as RawMessage & { refusal?: string | null }
  if (answer.refusal || choice.finish_reason === 'content_filter') throw new AppError('Das Modell hat die Antwort abgelehnt.', undefined, 502)
  if (choice.finish_reason === 'length') throw new AppError('Die Antwort wurde zu lang und ist abgeschnitten. Bitte enger fragen.', undefined, 502)
  const raw: RawMessage = { role: 'assistant', content: answer.content ?? null, ...(answer.tool_calls?.length && { tool_calls: answer.tool_calls }) }
  return {
    // Reasoning models of local servers print their thoughts in front of the answer.
    text: (answer.content ?? '').replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim(),
    calls: (answer.tool_calls ?? []).map((c): ToolCall => ({ id: c.id, name: c.function.name, input: jsonOr(c.function.arguments) })),
    raw,
    input: reply.usage?.prompt_tokens ?? 0,
    output: reply.usage?.completion_tokens ?? 0,
  }
}
const jsonOr = (text: string): unknown => {
  try {
    return JSON.parse(text || '{}')
  } catch {
    return null
  }
}
