import { z } from 'zod'
import { sum } from '../../../core/money.ts'
import { type Certificate, certificates as names, readCertificates } from '../../../core/tax/certificates.ts'
import { AppError, client, type ClientCtx, zId } from '../../module.ts'
import { readDoc } from '../documents/access.ts'
import type { DocumentRow } from '../files/service.ts'
import { finishRequest, requireStaff } from '../portal/service.ts'
import { hasSpouse } from './est.ts'
import { figuresOf } from './figures.ts'
import { formOf } from './forms/index.ts'
import { type Data, findGroup, groupKey, only, pathOf, type Person, type Reader, type Value } from './forms/types.ts'
import { contentOf } from './papersIn.ts'
import { refOf } from './papers.ts'
import { change, editable } from './returns.ts'
import { getReturn, logReturn, type ReturnRow } from './store.ts'

/** take: the value of the certificate counts. add: it comes on top. leave: the return stays as it is. */
type Choice = 'take' | 'add' | 'leave'
interface Line {
  path: string
  label: string
  value: Exclude<Value, null>
  /** The rows of the certificate. */
  text: string
  /** What the return says before. */
  current: Value
  /** From this very file already. */
  taken: boolean
  /** Amounts can be added up. */
  money: boolean
  /** Counted before from another file: `same` is the certificate once more, `other` one of the same insurer with another amount. */
  twin: 'same' | 'other' | null
  /** What the certificate it takes the place of gave to the field. */
  old: { documentId: number; value: number } | null
  /** What happens unless somebody chooses. */
  usual: Choice
  choice: Choice
  /** What the return says if it is taken. */
  next: Exclude<Value, null>
}
interface Read {
  kind: Certificate['kind']
  issuer: string | null
  name: string
  year: number | null
  documentId: number
  /** Null: the number on it belongs to nobody in the return. */
  person: Person | null
  /** Why nothing can be taken from it. */
  problem: string | null
  lines: Line[]
  unclear: string[]
}
interface Source {
  id: number
  name: string
  list: Certificate[]
}
/** A certificate whose amounts are in the return. `paths`: the fields; null: ask the record of the return. */
interface Counted {
  cert: Certificate
  documentId: number
  paths: Set<string> | null
}

const originOf = (c: Pick<Certificate, 'kind' | 'issuer'>): string => [names[c.kind], c.issuer].filter(Boolean).join(', ')
const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').replace(/ (gmbh|mbh|co|kg|ag|se|ohg|gbr|eg|e k|e v|und|u)(?= |$)/g, '').trim()
const alike = (a: string, b: string) => a !== '' && b !== '' && (a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `))

/** Whether two papers say the same: one certificate downloaded twice, or a corrected one. `sure`: both name the same insurer, not just nobody else. */
function twinOf(a: Certificate, b: Certificate): { sure: boolean } | null {
  const [mine, theirs] = [plain(a.issuer ?? ''), plain(b.issuer ?? '')]
  const differs = <T>(x: T | null, y: T | null) => x !== null && y !== null && x !== y
  if (a.kind !== b.kind || differs(a.year, b.year) || differs(a.taxId, b.taxId) || (mine && theirs && !alike(mine, theirs))) return null
  return { sure: alike(mine, theirs) }
}

function personOf(c: Certificate, r: Reader): Person | null {
  const people: Person[] = hasSpouse(r) ? ['A', 'B'] : ['A']
  const idOf = (p: Person) => r.one('person', p).text('taxId').replace(/\s/g, '')
  const known = c.taxId && people.find((p) => idOf(p) === c.taxId)
  if (known) return known
  // A number that is no one's here speaks louder than a first name.
  const open = people.filter((p) => !c.taxId || !idOf(p))
  if (people.length === 1) return open[0] ?? null
  return open.find((p) => c.firstName && alike(plain(r.one('person', p).text('firstName')), plain(c.firstName))) ?? null
}

/** Lays the certificates beside the return, one after the other, so that a second contribution to the same field sees the first. */
function plan(c: ClientCtx, row: ReturnRow, { sources, earlier }: Sources, persons: (Person | null)[], choices: Record<string, Choice> = {}): Read[] {
  const { reader } = figuresOf(c.db, c.client, row)
  const before = Map.groupBy(c.db.all<{ path: string; documentId: number; taken: string }>('SELECT path, documentId, taken FROM taxFieldDocuments WHERE returnId = ? AND taken IS NOT NULL', [row.id]), (x) => x.path)
  const now = new Map<string, Value>()
  const fresh = new Map<string, { id: string; name: string }[]>()
  const counted: Counted[] = earlier.flatMap((s) => s.list.map((cert) => ({ cert, documentId: s.id, paths: null })))
  let n = -1
  return sources.flatMap((s) => s.list.map((cert, at): Read => {
    n++
    const person = persons[n] ?? personOf(cert, reader)
    const read: Read = { kind: cert.kind, issuer: cert.issuer, name: [cert.firstName, cert.lastName].filter(Boolean).join(' '), year: cert.year, documentId: s.id, person, lines: [], unclear: cert.unclear, problem: cert.year && cert.year !== row.year ? `Diese Bescheinigung gilt für ${cert.year}, die Erklärung für ${row.year}.` : null }
    if (read.problem || !person) return read
    const own: Counted = { cert, documentId: s.id, paths: new Set() }
    /** The certificate among those counted already that this amount comes from, or a different amount of the same insurer in another file. */
    const known = (path: string, value: number, same: (v: Certificate['values'][number]) => boolean): Pick<Line, 'twin' | 'old'> => {
      const hits = counted.flatMap((x) => {
        const like = (x.paths ? x.paths.has(path) : before.get(path)?.some((p) => p.documentId === x.documentId)) ? twinOf(cert, x.cert) : null
        const amount = like && x.cert.values.find(same)?.value
        return typeof amount === 'number' && (amount === value || (like!.sure && x.documentId !== s.id)) ? [{ documentId: x.documentId, value: amount }] : []
      })
      const old = hits.find((h) => h.value === value) ?? hits.at(-1) ?? null
      return { twin: old && (old.value === value ? 'same' : 'other'), old }
    }
    const put = (key: string, item: string, field: string, value: Line['value'], text: string) => {
      const group = findGroup(reader.form, key.split(':')[0]!)!
      const { label, type } = group.fields.find((f) => f.id === field)!
      const path = pathOf(key, item, field)
      const [current, prior] = [now.get(path) ?? reader.at(path), before.get(path) ?? []]
      const taken = prior.some((p) => p.documentId === s.id)
      if (group.id === 'person' && current !== null && !taken) return
      const money = type === 'money'
      // Several insurers report to one field. What is there came from certificates alone, so the next one comes on top.
      const grows = money && !group.list && Number(reader.at(path) ?? 0) === sum(prior.map((p) => Number(p.taken)))
      const { twin, old } = taken || !money || group.list || current === null ? { twin: null, old: null } : known(path, value as number, (x) => x.group === group.id && x.field === field)
      const usual: Choice = taken || twin ? 'leave' : current === null ? 'take' : grows ? 'add' : current === value ? 'take' : 'leave'
      const wanted = choices[`${n}:${path}`]
      const choice = taken || !wanted || (wanted === 'add' && !money) ? usual : wanted
      const instead = grows ? old : null
      const next = choice === 'add' ? Number(current ?? 0) + Number(value) : instead ? Number(current) - instead.value + Number(value) : value
      if (choice !== 'leave') now.set(path, next)
      if (choice !== 'leave' || taken || twin === 'same') own.paths!.add(path)
      read.lines.push({ path, label, value, text, current, taken, money, twin, old: instead, usual, choice, next })
    }
    for (const key of new Set(cert.values.filter((v) => v.group !== 'person').map((v) => v.group))) {
      const group = findGroup(reader.form, key)!
      const place = groupKey(group, person)
      let item: string = only
      if (group.list) {
        const known = [...reader.list(key, person).map((e) => ({ id: e.id, name: e.text(group.name!) })), ...(fresh.get(place) ?? [])]
        const own = `bescheinigung-${s.id}-${at}`
        const found = known.find((k) => k.id === own) ?? known.find((k) => (cert.issuer ? alike(plain(k.name), plain(cert.issuer)) : known.length === 1))
        item = found?.id ?? own
        if (!found) fresh.set(place, [...(fresh.get(place) ?? []), { id: own, name: cert.issuer ?? '' }])
        if (item === own && cert.issuer) put(place, item, group.name!, cert.issuer, cert.issuer)
      }
      for (const v of cert.values.filter((x) => x.group === key)) put(place, item, v.field, v.value, v.text)
    }
    const about = { firstName: cert.firstName, lastName: cert.lastName, taxId: cert.taxId, ...Object.fromEntries(cert.values.filter((v) => v.group === 'person').map((v) => [v.field, v.value])) }
    for (const [field, value] of Object.entries(about)) if (value) put(groupKey(findGroup(reader.form, 'person')!, person), only, field, value as string, String(value))
    counted.push(own)
    return read
  }))
}

interface Sources {
  sources: Source[]
  /** Files the return already has amounts from. */
  earlier: Source[]
  unread: string[]
}
async function sourcesOf(c: ClientCtx, returnId: number, documentIds: number[]): Promise<Sources> {
  const all = await Promise.all([...new Set(documentIds)].map(async (id): Promise<Source> => {
    const doc = readDoc(c, id)
    const content = await contentOf(c.db, doc).catch((e: Error) => (e instanceof AppError ? null : Promise.reject(e)))
    return { id, name: doc.title ?? doc.name, list: content ? readCertificates(content.text) : [] }
  }))
  const sources = all.filter((s) => s.list.length)
  if (!sources.length) throw new AppError('Hier ist keine Bescheinigung zu erkennen. Bitte die Werte von Hand eintragen.')
  const before = c.db.all<DocumentRow>('SELECT * FROM documents WHERE clientId = ? AND id IN (SELECT documentId FROM taxFieldDocuments WHERE returnId = ? AND taken IS NOT NULL)', [c.clientId, returnId]).filter((d) => !documentIds.includes(d.id))
  // Only compared with, their text is shown to nobody.
  const earlier = await Promise.all(before.map(async (doc): Promise<Source> => ({ id: doc.id, name: '', list: await contentOf(c.db, doc).then((x) => readCertificates(x.text), () => []) })))
  return { sources, earlier, unread: all.filter((s) => !s.list.length).map((s) => s.name) }
}

const input = { id: zId, documentIds: z.array(zId).min(1, 'Bitte eine Datei wählen').max(20), persons: z.array(z.enum(['A', 'B']).nullable()).max(200).default([]) }
const zChoices = z.record(z.string().max(200), z.enum(['take', 'add', 'leave'])).default({})
const incomeTax = (c: ClientCtx, id: number): ReturnRow => {
  const row = editable(getReturn(c.db, c.clientId, id))
  if (row.kind !== 'est') throw new AppError('Bescheinigungen gehören in die Einkommensteuererklärung.')
  return row
}

export const certificateApi = {
  /** What the certificates from Mein ELSTER say, beside what the return says. Nothing is written yet. */
  readCertificates: client('steuern:write', { ...input, choices: zChoices }, async (c, i) => {
    requireStaff(c.user)
    const found = await sourcesOf(c, i.id, i.documentIds)
    const row = incomeTax(c, i.id)
    const { reader } = figuresOf(c.db, c.client, row)
    return { joint: hasSpouse(reader), names: { A: reader.one('person', 'A').text('firstName'), B: reader.one('person', 'B').text('firstName') }, certificates: plan(c, row, found, i.persons, i.choices), unread: found.unread }
  }),
  takeCertificates: client('steuern:write', { ...input, choices: zChoices }, async (c, i) => {
    requireStaff(c.user)
    const found = await sourcesOf(c, i.id, i.documentIds)
    return c.db.tx(() => {
      const row = incomeTax(c, i.id)
      const chosen = plan(c, row, found, i.persons, i.choices).map((x) => ({ ...x, lines: x.lines.filter((l) => l.choice !== 'leave') })).filter((x) => x.lines.length)
      const form = formOf(row)
      const lines = chosen.flatMap((x) => x.lines.map((line) => ({ from: x, line })))
      if (!lines.length) return { taken: 0 }
      change(c, row, (data: Data) => {
        for (const { line: l } of lines) {
          // Equal: the return keeps its own source and only learns the proof.
          if (l.choice === 'take' && l.current === l.value) continue
          const [key = '', item = '', field = ''] = l.path.split('/')
          const items = (data[key] ??= [])
          let entry = items.find((x) => x.id === item)
          if (!entry) items.push((entry = { id: item, values: {} }))
          entry.values[field] = l.next
        }
      }, { certificates: i.documentIds, values: lines.map(({ line: l }) => ({ path: l.path, value: l.value, choice: l.choice })) })
      for (const { from, line: l } of lines) {
        const [key = '', item = ''] = l.path.split('/')
        const [group = ''] = key.split(':')
        // An entry of a list carries the name of the employer or insurer itself.
        const origin = findGroup(form, group)!.list ? names[from.kind] : originOf(from)
        c.db.run(
          `INSERT INTO taxFieldDocuments (returnId, path, documentId, origin, taken) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT DO UPDATE SET origin = excluded.origin, taken = CASE WHEN ${l.money ? 1 : 0} AND taken IS NOT NULL THEN taken + excluded.taken ELSE excluded.taken END`,
          [row.id, l.path, from.documentId, origin, l.money ? Number(l.value) : String(l.value)])
        if (l.old && l.choice === 'take') c.db.run('UPDATE taxFieldDocuments SET taken = taken - ? WHERE returnId = ? AND path = ? AND documentId = ?', [l.old.value, row.id, l.path, l.old.documentId])
        if (!['job', 'pension', 'riester'].includes(group)) continue
        const paper = group === 'riester' ? key : `${key}:${item}`
        c.db.run('INSERT OR IGNORE INTO taxFieldDocuments (returnId, path, documentId) VALUES (?, ?, ?)', [row.id, `paper:${paper}`, from.documentId])
        finishRequest(c.db, refOf(row.id, paper))
      }
      logReturn(c.db, row.id, 'certificates', c.user.id, `Übernommen: ${chosen.map(originOf).join('; ')}`)
      return { taken: lines.length }
    })
  }),
}
