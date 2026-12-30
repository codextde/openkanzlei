import { z } from 'zod'
import { seal } from '../../secrets.ts'
import { getClient, writeAudit } from '../../access.ts'
import { admin, AppError, client, type ClientCtx, defineModule, fileResponse, zId } from '../../module.ts'
import { saveClientSetting } from '../clients/index.ts'
import { legalSettings } from '../legal/base.ts'
import { setSetting } from '../system/settings.ts'
import { askQuestion, type Chat, getChat, messagesOf } from './chat.ts'
import { demo } from './demo.ts'
import { handbookApi, handbookRoutes } from './handbook.ts'
import { letterApi, letterBytes, zPreview } from './letters.ts'
import { maskerFor } from './mask.ts'
import { matterApi } from './matters.ts'
import { ask } from './provider.ts'
import { recipeApi, runOf, zRun } from './recipes.ts'
import { resultApi } from './results.ts'
import { assistantSchema } from './schema.ts'
import { type AssistantSettings, assistantSettings, blocked, clientSwitch, isLocal, open, ready, target, type Use } from './settings.ts'

const zUrl = z.string().trim().max(300).transform((u) => u.replace(/\/+$/, '')).refine((u) => /^https?:$/.test(URL.canParse(u) ? new URL(u).protocol : ''), 'Die Adresse muss mit https:// oder http:// beginnen')
const zSettings = {
  active: z.boolean(), provider: z.enum(['anthropic', 'openai']), url: zUrl, model: z.string().trim().min(1, 'Modell fehlt').max(120), readModel: z.string().trim().max(120),
  /** Left out: the stored key stays. Empty: it is deleted. */
  key: z.string().trim().max(400).optional(),
  vision: z.boolean(), read: z.boolean(), chat: z.boolean(), letters: z.boolean(), help: z.boolean().default(true), matters: z.boolean().default(false), forClients: z.boolean(), mask: z.boolean().default(true),
}
const zQuestion = z.union([z.object({ recipe: zRun }), z.object({ chatId: zId.optional(), question: z.string().trim().min(2, 'Bitte eine Frage eingeben').max(4000), documentId: zId.optional(), period: z.string().max(60).optional() })])

/** What the browser may know: everything but the key. */
const shown = ({ key, ...s }: AssistantSettings) => ({ ...s, hasKey: key !== '', local: isLocal(s.url), ready: ready({ ...s, key }) })

export default defineModule({
  migrations: assistantSchema,
  api: {
    settings: admin({}, (c) => {
      const usage = c.db.all<{ purpose: string; calls: number; input: number; output: number; errors: number }>("SELECT purpose, COUNT(*) AS calls, SUM(input) AS input, SUM(output) AS output, SUM(error IS NOT NULL) AS errors FROM assistantCalls WHERE at >= ? GROUP BY purpose ORDER BY calls DESC", [new Date(Date.now() - 30 * 86_400_000).toISOString()])
      const clients = c.db.all<{ id: number; number: number; name: string }>('SELECT id, number, name FROM clients WHERE archived = 0 ORDER BY number').map((k) => ({ ...k, active: clientSwitch(getClient(c.db, k.id)) }))
      return { ...shown(assistantSettings(c.db)), usage, clients, legal: legalSettings(c.db).enabled }
    }),
    /** What left the house lately: when, who, for which client, to which model. */
    calls: admin({}, (c) => c.db.all<{ id: number; at: string; purpose: string; host: string; model: string; masked: number; error: string | null; userName: string | null; clientName: string | null }>('SELECT a.id, a.at, a.purpose, a.host, a.model, a.masked, a.error, u.name AS userName, k.name AS clientName FROM assistantCalls a LEFT JOIN users u ON u.id = a.userId LEFT JOIN clients k ON k.id = a.clientId ORDER BY a.id DESC LIMIT 100')),
    /** Shows what a text looks like once names and numbers are replaced. Nothing is sent. */
    maskPreview: admin({ clientId: zId.nullable(), text: z.string().max(8000) }, (c, i) => {
      if (i.clientId) getClient(c.db, i.clientId)
      const masker = maskerFor(c.db, i.clientId)
      return { text: masker.hide(i.text), count: masker.replacements.length }
    }),
    saveSettings: admin(zSettings, (c, { key, ...i }) => {
      const before = assistantSettings(c.db)
      if (!isLocal(i.url) && i.url.startsWith('http://')) throw new AppError('Außerhalb des eigenen Netzes geht es nur verschlüsselt, also mit https://.', 'url')
      // A stored key belongs to the address it was entered for.
      const moved = new URL(before.url).origin !== new URL(i.url).origin
      const next: AssistantSettings = { ...i, key: key === undefined ? (moved ? '' : before.key) : key ? seal(c.db, key) : '' }
      if (next.active && next.provider === 'anthropic' && !next.key) throw new AppError(moved && before.key ? 'Die Adresse ist neu. Bitte den Schlüssel dafür eingeben.' : 'Bitte den Schlüssel eingeben.', 'key')
      setSetting(c.db, 'assistant', next)
      c.audit('save', 'assistant', null, { ...i, key: key === undefined ? 'unverändert' : key ? 'neu' : 'gelöscht' })
      return shown(next)
    }),
    /** One small question to see whether address, key and model work. Nothing about any client is sent. */
    test: admin({}, async (c) => {
      const s = assistantSettings(c.db)
      if (!ready(s)) throw new AppError('Bitte zuerst Anbieter und Schlüssel speichern und einschalten.')
      const models = [...new Set([s.model, s.readModel || s.model])]
      for (const model of models) await ask(c.db, { ...open(c.db, s), model }, { system: 'Antworte mit einem Wort.', turns: [{ role: 'user', text: 'Antworte mit: bereit' }], maxTokens: 2000, effort: 'low' }, { purpose: 'test', clientId: null, userId: c.user.id })
      return { models }
    }),
    setClients: admin({ ids: z.array(zId).min(1).max(5000), active: z.boolean() }, (c, i) => {
      for (const id of i.ids) {
        saveClientSetting(c.db, getClient(c.db, id).id, 'assistant', { active: i.active })
        writeAudit(c.db, c.user.id, id, i.active ? 'allow' : 'block', 'assistant', null)
      }
      return i.ids.length
    }),

    /** Whether this person can use it here, and if not, why. */
    state: client('stammdaten:read', {}, (c) => {
      const why = (use: Use) => blocked(c.db, c.client, use, c.user.kind)
      return { ...target(c.db), chat: why('chat'), letters: why('letters'), read: why('read'), clientActive: clientSwitch(c.client) }
    }),
    chats: client('stammdaten:read', {}, (c) => c.db.all<Pick<Chat, 'id' | 'title' | 'recipeId' | 'updatedAt'>>('SELECT id, title, recipeId, updatedAt FROM assistantChats WHERE clientId = ? AND userId = ? ORDER BY updatedAt DESC LIMIT 100', [c.clientId, c.user.id])),
    chat: client('stammdaten:read', { id: zId }, (c, i) => {
      const { id, title, recipeId } = getChat(c, i.id)
      return { id, title, recipeId, letter: c.db.value<number>('SELECT letter FROM assistantRecipes WHERE id = ?', [recipeId]) === 1, messages: messagesOf(c.db, id) }
    }),
    removeChat: client('stammdaten:read', { id: zId }, (c, i) => {
      c.db.remove('assistantChats', getChat(c, i.id).id)
      return true
    }),
    ...letterApi, ...recipeApi, ...resultApi, ...handbookApi, ...matterApi,
  },
  routes: {
    ...handbookRoutes,
    /** Lines of JSON while the model works: {step}, {beat}, at the end {chatId, messageId} or {error}. */
    'POST /assistant/:clientId/ask': async (c) => {
      const clientId = Number(c.params.clientId)
      const ctx: ClientCtx = { ...c, client: c.requireClient(clientId, 'stammdaten:read'), clientId, can: (permission, id) => c.can(permission, id ?? clientId), audit: (action, entity, id, data) => writeAudit(c.db, c.user.id, clientId, action, entity, id, data) }
      const parsed = zQuestion.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? 'Bitte eine Frage eingeben.', 'question')
      const reason = blocked(c.db, ctx.client, 'chat', c.user.kind)
      if (reason) throw new AppError(reason)
      const question = 'recipe' in parsed.data ? runOf(ctx, parsed.data.recipe) : parsed.data
      const stop = new AbortController()
      const encoder = new TextEncoder()
      return new Response(
        new ReadableStream({
          async start(controller) {
            const say = (line: unknown) => !stop.signal.aborted && controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
            const beat = setInterval(() => say({ beat: true }), 10_000)
            try {
              say(await askQuestion(ctx, question, stop.signal, (step) => say({ step })))
            } catch (error) {
              if (!(error instanceof AppError)) console.error('assistant.ask', error)
              say({ error: error instanceof AppError ? error.message : 'Da ist etwas schiefgegangen.' })
            } finally {
              clearInterval(beat)
              if (!stop.signal.aborted) controller.close()
            }
          },
          cancel: () => stop.abort(),
        }),
        { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } },
      )
    },
    'POST /assistant/:clientId/letter.pdf': async (c) => {
      const client = c.requireClient(Number(c.params.clientId), 'belege:write')
      if (c.user.kind !== 'staff') throw new AppError('Das kann nur Ihre Kanzlei.', undefined, 403)
      const parsed = zPreview.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? 'Der Brief ist unvollständig.')
      return fileResponse(await letterBytes({ db: c.db, client }, parsed.data), 'Brief.pdf', 'application/pdf', true)
    },
  },
  demo,
})
