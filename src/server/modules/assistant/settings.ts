import { unseal } from '../../secrets.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { getSetting } from '../system/settings.ts'

export interface AssistantSettings {
  active: boolean
  provider: 'anthropic' | 'openai'
  /** Base address, without a slash at the end. */
  url: string
  model: string
  readModel: string
  /** Sealed; empty for local servers without a key. */
  key: string
  /** The model takes pictures; always so at Anthropic. */
  vision: boolean
  read: boolean
  chat: boolean
  letters: boolean
  /** Questions on the use of the program, answered from the handbook. */
  help: boolean
  /** Files of the legal part: summary, periods, letters. */
  matters: boolean
  /** Client users may ask about their own books, too. */
  forClients: boolean
  /** Names and numbers become placeholders before anything is sent. */
  mask: boolean
}
export const anthropicUrl = 'https://api.anthropic.com'
export const defaults: AssistantSettings = { active: false, provider: 'anthropic', url: anthropicUrl, model: 'claude-opus-5-6', readModel: 'claude-opus-5-6', key: '', vision: true, read: true, chat: true, letters: true, help: true, matters: false, forClients: false, mask: true }
export const assistantSettings = (db: Db): AssistantSettings => ({ ...defaults, ...getSetting<Partial<AssistantSettings>>(db, 'assistant', {}) })
export const clientSwitch = (client: Client): boolean => clientSetting(client, 'assistant', { active: false }).active

/** The data stays in the house when the server runs on this machine or in the own network. */
export function isLocal(url: string): boolean {
  const host = URL.canParse(url) ? new URL(url).hostname.replace(/^\[|\]$/g, '') : ''
  return host === 'localhost' || host === '::1' || /\.(local|internal|lan|home\.arpa)$/.test(host) || (/^\d+(\.\d+){3}$/.test(host) && /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host)) || /^f[cd][0-9a-f]{2}:/i.test(host)
}

export type Use = 'read' | 'chat' | 'letters' | 'matters'
export interface Access {
  provider: AssistantSettings['provider']
  url: string
  model: string
  key: string
  vision: boolean
  mask: boolean
}
export const ready = (s: AssistantSettings): boolean => s.active && s.url !== '' && s.model !== '' && (s.key !== '' || s.provider === 'openai')

/** Why this use is not available for the client; null when it is. */
export function blocked(db: Db, client: Client, use: Use, kind: 'staff' | 'client' | 'employee' = 'staff'): string | null {
  const s = assistantSettings(db)
  if (!ready(s)) return 'Es ist kein KI-Anbieter eingerichtet.'
  if (!s[use]) return 'Diese Funktion ist in der Kanzlei ausgeschaltet.'
  if (kind !== 'staff' && !(use === 'chat' && s.forClients)) return 'Diese Funktion ist nur für die Kanzlei freigeschaltet.'
  return clientSwitch(client) ? null : `Für ${client.name} ist die KI nicht freigegeben.`
}

/** The same for questions on the program, which belong to no client. */
export function helpBlocked(db: Db, kind: 'staff' | 'client' | 'employee'): string | null {
  const s = assistantSettings(db)
  if (!ready(s)) return 'Es ist kein KI-Modell eingerichtet.'
  if (!s.help) return 'Antworten der KI auf Fragen zum Programm sind in der Kanzlei ausgeschaltet.'
  return kind === 'staff' || (kind === 'client' && s.forClients) ? null : 'Antworten der KI sind nur für die Kanzlei freigeschaltet.'
}

/** What a page has to say before anything is sent: which model, where, and what is replaced. */
export function target(db: Db) {
  const s = assistantSettings(db)
  const on = ready(s) && URL.canParse(s.url)
  return { configured: on, local: isLocal(s.url), host: on ? new URL(s.url).host : null, model: on ? s.model : null, masked: s.mask }
}

export function accessFor(db: Db, client: Client, use: Use, kind: 'staff' | 'client' | 'employee' = 'staff'): Access {
  const reason = blocked(db, client, use, kind)
  if (reason) throw new AppError(reason)
  return open(db, assistantSettings(db), use === 'read')
}
export const open = (db: Db, s: AssistantSettings, reading = false): Access => ({ provider: s.provider, url: s.url, model: reading ? s.readModel || s.model : s.model, key: s.key ? unseal(db, s.key) : '', vision: s.provider === 'anthropic' || s.vision, mask: s.mask })
