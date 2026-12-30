import { z } from 'zod'
import { lawName, portalOf } from '../../../core/legal/library/state.ts'
import { AppError, type RouteCtx, zDate } from '../../module.ts'
import { readPaper, unpackFiles } from '../documents/read/extract.ts'
import { mostFiles, type Paper } from '../documents/read/paper.ts'
import { anchorComments } from './comments.ts'
import type { LawRow } from './libraryVersions.ts'
import { keepPaper, keepVersion, longest, readable } from './papers.ts'

/** The browser gives up on an answer after two minutes. */
const patience = 90_000
const zChosen = z.record(z.string().max(400), z.object({ abbr: z.string().trim().min(1, 'Kurzname fehlt').max(longest.abbr), title: z.string().trim().max(longest.title), validFrom: zDate.nullable() }))

export const stateLawRoutes = {
  /** Laws of a state from several files or a ZIP. Without `chosen` it says what is inside; with it, a list of file and facts, it keeps those. A name the firm has already becomes another version. */
  'POST /legal/laws/state': async (c: RouteCtx) => {
    if (c.user.kind !== 'staff' || !c.can('kanzlei:write')) throw new AppError('Dafür fehlt das Recht.', undefined, 403)
    const form = await c.req.formData()
    const uploads = form.getAll('file').filter((f): f is File => f instanceof File && f.size > 0)
    if (!uploads.length) throw new AppError('Bitte eine Datei wählen.', 'file')
    const portal = portalOf(String(form.get('state') ?? ''))
    if (!portal) throw new AppError('Bitte ein Land wählen.', 'state')
    const chosen = chosenOf(form.get('chosen'))
    const files: { name: string; bytes: Uint8Array }[] = []
    for (const f of uploads) files.push(...(await readable(f.name.slice(0, 200), unpackFiles(new Uint8Array(await f.arrayBuffer()), f.name.slice(0, 200)))))
    if (files.length > mostFiles) throw new AppError(`Bitte höchstens ${mostFiles} Dateien auf einmal hochladen.`, 'file')
    if (!files.length) throw new AppError('Darin steht keine Datei, die sich lesen lässt: PDF, Word, HTML, Text oder XML.', 'file')
    const until = Date.now() + patience
    const known = (abbr: string) => c.db.one<LawRow>("SELECT * FROM laws WHERE abbr = ? COLLATE NOCASE AND kind <> 'letter'", [abbr])
    const each = async <T>(work: (content: Paper, name: string) => T): Promise<(T | { name: string; error: string })[]> => {
      const done: (T | { name: string; error: string })[] = []
      for (const [n, f] of files.entries()) {
        const key = `${n}:${f.name}`
        if (chosen && !chosen[key]) continue
        try {
          if (Date.now() > until) throw new AppError('Dafür reichte die Zeit nicht. Bitte in Teilen hochladen.')
          done.push(work(await readable(f.name, readPaper(f.bytes, 'state')), key))
        } catch (cause) {
          if (!(cause instanceof AppError)) throw cause
          done.push({ name: f.name, error: cause.message.replace(`${f.name}: `, '') })
        }
      }
      return done
    }
    if (!chosen) {
      return Response.json({
        laws: await each((content, key) => {
          const { abbr, title } = content.law ?? lawName(content.head, portal.short)
          const have = abbr ? known(abbr) : null
          return { key, name: key.slice(key.indexOf(':') + 1), abbr: abbr.slice(0, longest.abbr), title: title.slice(0, longest.title), validFrom: content.facts.stand, places: content.norms.filter((n) => /\d/.test(n.key)).length, known: have?.kind === 'state' }
        }),
      })
    }
    const done = await each((content, key) => {
      const { abbr, title, validFrom } = chosen[key]!
      const name = key.slice(key.indexOf(':') + 1)
      const have = known(abbr)
      if (have && have.kind !== 'state') throw new AppError(`${abbr} heißt schon ein anderer Text.`)
      const span = { validFrom, validTo: null }
      if (have) keepVersion(c.db, have, { ...span, state: '' }, content, name, c.user.id)
      const { slug } = have ?? keepPaper(c.db, { kind: 'state', abbr, title, issuer: portal.name, fileNumber: '', issued: null, ...span }, content, name, c.user.id)
      return { slug, abbr, version: Boolean(have) }
    })
    anchorComments(c.db)
    c.audit('add', 'law', null, { state: portal.state, laws: done.flatMap((d) => ('slug' in d ? [d.abbr] : [])) })
    return Response.json({ saved: done.filter((d) => 'slug' in d), failed: done.filter((d) => 'error' in d) })
  },
}

function chosenOf(text: unknown): z.output<typeof zChosen> | null {
  if (typeof text !== 'string') return null
  try {
    return zChosen.parse(JSON.parse(text))
  } catch (cause) {
    throw new AppError(cause instanceof z.ZodError ? cause.issues[0]!.message : 'Bitte die Gesetze wählen, die übernommen werden.')
  }
}
