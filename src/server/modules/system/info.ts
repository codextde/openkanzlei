import { z } from 'zod'
import pkg from '../../../../package.json'
import type { Db } from '../../db.ts'
import { admin, AppError, self } from '../../module.ts'
import { checkTarget, getOutside } from './outside.ts'
import { getSetting, setSetting } from './settings.ts'

/** Whom to ask about the program and where its source is. */
interface Info {
  contact: string | null
  tracker: string | null
  /** Where people get the source of this installation (section 13 of the AGPL). */
  source: string | null
  /** Answers with JSON: {version, url}, or the latest release as GitHub, GitLab, Gitea and Forgejo describe it. */
  updates: string | null
}
const project: Info = { contact: null, tracker: `${pkg.repository}/issues`, source: pkg.repository, updates: `${pkg.repository.replace('github.com', 'api.github.com/repos')}/releases/latest` }
const infoOf = (db: Db): Info => ({ ...project, ...getSetting<Partial<Info>>(db, 'system.info', {}) })

const numbers = (version: string) => version.replace(/^v/i, '').split(/[-+]/)[0]!.split('.').map(Number)
export function newer(version: string, than: string): boolean {
  const [a, b] = [numbers(version), numbers(than)]
  const at = [0, 1, 2].find((i) => (a[i] ?? 0) !== (b[i] ?? 0))
  return at !== undefined && (a[at] ?? 0) > (b[at] ?? 0)
}

const zRelease = z.object({ version: z.string().optional(), tag_name: z.string().optional(), url: z.string().optional(), html_url: z.string().optional(), _links: z.object({ self: z.string().optional() }).optional() })

/** Asks the address of the settings, and only that one. */
export async function lookForUpdate(db: Db, read: typeof getOutside = getOutside): Promise<{ version: string; newer: boolean; url: string | null }> {
  const { updates } = infoOf(db)
  if (!updates) throw new AppError('Bitte zuerst eintragen, wo nach neuen Versionen gesucht wird.', 'updates')
  let answer: { status: number; body: string }
  try {
    answer = await read(checkTarget(updates))
  } catch (error) {
    throw new AppError(`Die Adresse ist nicht erreichbar. ${error instanceof Error ? error.message : ''}`.trim(), 'updates')
  }
  if (answer.status >= 300 && answer.status < 400) throw new AppError('Die Adresse leitet weiter. Bitte tragen Sie die endgültige Adresse ein.', 'updates')
  if (answer.status !== 200) throw new AppError(`Die Adresse antwortet mit ${answer.status}.`, 'updates')
  const release = zRelease.safeParse(parsed(answer.body)).data
  const version = (release?.version ?? release?.tag_name)?.trim()
  if (!release || !version || !/^v?\d+(\.\d+){0,2}([-+][\w.+-]{1,40})?$/i.test(version)) throw new AppError('Unter dieser Adresse steht keine Version.', 'updates')
  const url = [release.html_url, release._links?.self, release.url].find((u) => u?.startsWith('https://') && URL.canParse(u) && u.length <= 500) ?? null
  return { version: version.replace(/^v/i, ''), newer: newer(version, pkg.version), url }
}
function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const zWeb = z.url({ protocol: /^https$/, error: 'Bitte die ganze Adresse mit https:// eintragen.' }).max(500).nullable()

export const infoApi = {
  /** For everybody who is signed in, also clients and employees. */
  info: self({}, (c) => {
    const { contact, tracker, source } = infoOf(c.db)
    const check = getSetting<{ at: string; ok: boolean } | null>(c.db, 'system.check', null)
    // The project's own list is public: no place for a client's question about his books.
    const reports = c.user.kind === 'staff' || tracker !== project.tracker ? tracker : null
    return { version: pkg.version, license: pkg.license, contact, tracker: reports, source, checked: check && { at: check.at, ok: check.ok } }
  }),
  infoSettings: admin({}, (c) => infoOf(c.db)),
  saveInfo: admin({ contact: z.string().trim().max(200).nullable(), tracker: zWeb, source: zWeb, updates: zWeb }, (c, i) => {
    if (i.updates) checkTarget(i.updates)
    const next: Info = { ...i, contact: i.contact || null }
    setSetting(c.db, 'system.info', next)
    c.audit('update', 'info', null, next)
    return true
  }),
  checkUpdate: admin({}, (c) => lookForUpdate(c.db)),
}
