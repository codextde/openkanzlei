import { z } from 'zod'
import { states as stateNames } from '../../../core/advisory/calc/types.ts'
import { classOf, type FramePart, frameOf, marks, type OwnFrame } from '../../../core/public/frame.ts'
import { type Field, fieldOf, frameFields, readField } from '../../../core/public/frameFields.ts'
import { type FrameFile, frameSheets } from '../../../core/public/frameTables.ts'
import { type StateProfile, states } from '../../../core/public/state.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, fileResponse, type RouteCtx } from '../../module.ts'
import { xlsx, xlsxMime } from '../../xlsx.ts'
import { type FiscalYear, fiscalYears } from '../clients/index.ts'
import { readList } from '../documents/read/extract.ts'
import { registerAccounts } from '../ledger/accounts.ts'
import { getChart } from '../ledger/chart.ts'
import { type Books, booksOf, configOf, isPublic, stored } from './base.ts'
import { buildFrame, frameParts, frameRow, type FrameRow, noFrame, ownState, partNames, requireFrame, requireReady, zFrame, zParts } from './frames.ts'
import { balanceSheet, report } from './statements.ts'

/** Accounts the town has worked with. */
const accountColumns = [
  ['postings', 'account'], ['publicBudgetLines', 'account'], ['publicBudgetChanges', 'account'], ['publicBudgetChanges', 'coverAccount'], ['publicReservations', 'account'], ['publicOrders', 'account'], ['publicAssets', 'account'], ['publicItems', 'account'], ['publicItems', 'counter'], ['publicGrants', 'account'],
] as const
const usedAccounts = (db: Db, clientId: number) => new Set(accountColumns.flatMap(([table, column]) => db.all<{ nr: string | null }>(`SELECT DISTINCT ${column} AS nr FROM ${table} WHERE clientId = ?`, [clientId]).map((r) => r.nr)).filter((nr): nr is string => Boolean(nr)))

/** Every figure of the statements of a year that is not zero. */
function shown(b: Books, fy: FiscalYear): Map<string, string> {
  const { assets, liabilities } = balanceSheet(b, fy)
  const [result, finance] = [report(b, 'result', fy), report(b, 'finance', fy)]
  return new Map([
    ...([['Ergebnisrechnung', [...result.rows, ...result.notes]], ['Finanzrechnung', [...finance.rows, ...finance.notes]]] as const).flatMap(([name, rows]) => rows.map((r) => [`${name}, Zeile ${r.nr}`, r.values] as const)),
    ...([['Aktiva', assets], ['Passiva', liabilities]] as const).flatMap(([name, rows]) => rows.map((r) => [`${name}, Posten ${r.id}`, [r.value, r.before]] as const)),
  ].filter(([, values]) => values.some(Boolean)).map(([place, values]) => [place, values.join()]))
}
/** The statements are read from the books, so new rules would also change the years the council has already seen. */
function keepClosed(b: Books, old: StateProfile, profile: StateProfile): void {
  for (const fy of fiscalYears(b.db, b.clientId)) if (fy.status === 'closed') {
    const [before, after] = [shown({ ...b, profile: old }, fy), shown({ ...b, profile }, fy)]
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter((place) => before.get(place) !== after.get(place))
    if (changed.length) throw new AppError(`Das abgeschlossene Jahr ${fy.start.slice(0, 4)} würde sich ändern: ${changed.slice(0, 5).join('; ')}${changed.length > 5 ? ' und weitere' : ''}. Bitte lassen Sie die bisherigen Konten, wo sie sind, und legen Sie für die neue Zuordnung neue an.`)
  }
}

/** Saves a change. A chart in use must stay complete, nothing booked may lose its account or its side, and closed years stay as they are. */
function save(db: Db, c: Client, row: FrameRow | null, frame: OwnFrame, changed: Partial<Record<FramePart, 'template' | 'file' | 'checked'>>, by: string | null, base?: string): void {
  const now = new Date().toISOString()
  const before = row ? stored(zParts, row.parts, {}) : {}
  const next = { ...before, ...Object.fromEntries(Object.entries(changed).map(([part, from]) => [part, { from, at: from === 'template' ? null : now, by: from === 'template' ? null : by }])) }
  const inUse = configOf(c).state === ownState
  // What the program added to the chart of the template leaves with the last rule that names it.
  const lent = states[row?.base ?? base ?? '']?.ownAccounts ?? []
  const named = new Set(frameFields.filter((f) => f.part === 'keys').flatMap((f) => frame.values[f.key]?.match(/\d{4}/g) ?? []))
  frame = { ...frame, accounts: frame.accounts.filter((a) => a.mark !== marks.extra || !lent.includes(a.nr) || named.has(a.nr)) }
  db.tx(() => {
    const old = inUse && row ? buildFrame(db, c.id, row).profile : null
    const data = JSON.stringify(frame)
    if (row) db.update('publicFrames', row.id, { data, parts: JSON.stringify(next), changedAt: now })
    else db.insert('publicFrames', { clientId: c.id, base: base ?? '', data, parts: JSON.stringify(next), changedAt: now })
    if (!old) return
    const profile = requireReady(db, c.id)
    const have = new Set(profile.frame.map((a) => a.nr))
    const used = usedAccounts(db, c.id)
    const gone = old.frame.filter((a) => !have.has(a.nr)).map((a) => a.nr)
    const lost = gone.filter((nr) => used.has(nr))
    const turned = [...used].filter((nr) => have.has(nr) && classOf(old, nr) !== classOf(profile, nr))
    if (turned.length) throw new AppError(`Mit diesen Konten wurde schon gearbeitet, sie lassen sich in keine andere Kontengruppe legen: ${turned.slice(0, 10).join(', ')}. Bitte nehmen Sie dafür neue Konten.`)
    if (lost.length) throw new AppError(`Mit diesen Konten wurde schon gearbeitet, sie fehlen in der neuen Fassung: ${lost.slice(0, 10).join(', ')}.`)
    const groups = new Set(profile.areas.flatMap((a) => a.groups.map((g) => g.nr)))
    const products = db.all<{ nr: string; group: string }>('SELECT nr, "group" FROM publicProducts WHERE clientId = ?', [c.id]).filter((p) => !groups.has(p.group))
    if (products.length) throw new AppError(`Zu diesen Produkten fehlt die Produktgruppe in der neuen Fassung: ${products.slice(0, 10).map((p) => p.nr).join(', ')}.`)
    keepClosed(booksOf(db, c), old, profile)
    for (const nr of gone) db.run('DELETE FROM accountOverrides WHERE clientId = ? AND nr = ? AND source = ?', [c.id, nr, `public:${ownState}`])
    // The tax accounts keep what the VAT set-up gave them.
    const chart = getChart(db, c)
    registerAccounts(db, c, profile.frame.filter((a) => !chart.get(a.nr)?.does).map((a) => ({ ...a, auto: null })), { source: `public:${ownState}` })
  })
}
/** Replaces the parts a file has and keeps what the town added to the chart itself. */
function takeFile(db: Db, c: Client, file: FrameFile, name: string, by: string): { loaded: string[]; notes: string[] } {
  const row = requireFrame(db, c.id)
  if (file.errors.length) throw new AppError(`${file.errors.slice(0, 5).join(' ')}${file.errors.length > 5 ? ` Dazu ${file.errors.length - 5} weitere Fehler.` : ''} Es wurde nichts übernommen.`)
  if (!file.loaded.length) throw new AppError(`In „${name}“ steht kein Teil eines Kontenrahmens. ${file.notes.join(' ')}`.trim())
  const frame = stored(zFrame, row.data, noFrame)
  const own = frame.accounts.filter((a) => a.mark === marks.extra && !file.parts.accounts?.some((x) => x.nr === a.nr))
  const next = zFrame.safeParse({
    ...frame, ...file.parts, values: { ...frame.values, ...file.parts.values },
    accounts: file.parts.accounts ? [...file.parts.accounts, ...own].sort((a, b) => a.nr.localeCompare(b.nr)) : frame.accounts,
  })
  if (!next.success) throw new AppError(`Die Datei passt nicht zum Aufbau der Vorlage: ${next.error.issues[0]!.path.join(' ')}, ${next.error.issues[0]!.message}`)
  save(db, c, row, next.data, Object.fromEntries(file.loaded.map((p) => [p, 'file'])), by)
  return { loaded: file.loaded.map((p) => partNames[p]), notes: [...file.notes, ...(own.length && file.parts.accounts ? [`Konten: ${own.length} selbst ergänzte Konten sind geblieben.`] : [])] }
}

/** An account of the chart that could do the work of a missing one: what the shipped states use for it, by its name. */
function proposal(field: Field, accounts: OwnFrame['accounts']): { nr: string; name: string } | null {
  const words = (text: string) => new Set(text.toLowerCase().split(/[^a-zäöüß]+/).filter((w) => w.length > 4))
  let best: { nr: string; name: string; score: number } | null = null
  for (const s of Object.values(states)) {
    const nr = field.path.reduce<unknown>((v, k) => (v as Record<string, unknown>)?.[k], s)
    const like = s.frame.find((a) => a.nr === nr)
    if (!like) continue
    const wanted = words(like.name)
    for (const a of accounts) {
      const shared = [...words(a.name)].filter((w) => wanted.has(w)).length
      const score = shared + (a.nr === like.nr ? 0.5 : 0)
      if (shared && score > (best?.score ?? 0)) best = { nr: a.nr, name: a.name, score }
    }
  }
  return best && { nr: best.nr, name: best.name }
}

const need = (c: Client) => {
  if (!isPublic(c)) throw new AppError('Dieser Bereich gehört zu Mandanten mit der Rechtsform „Kommune, öffentliche Körperschaft“.')
}
export const framesApi = {
  frame: client('rewe:read', {}, (c) => {
    need(c.client)
    const row = frameRow(c.db, c.clientId)
    const all = Object.entries(stateNames).map(([state, name]) => ({ state, name }))
    const templates = Object.values(states).map((s) => ({ state: s.state, name: s.name }))
    if (!row) return { ready: false as const, states: all, templates, wanted: c.client.state }
    const frame = stored(zFrame, row.data, noFrame)
    const { profile, problems } = buildFrame(c.db, c.clientId, row)
    const from = stored(zParts, row.parts, {})
    const count: Record<FramePart, string> = { accounts: `${frame.accounts.length} Konten`, products: `${frame.products.filter((p) => p.nr).length} Produktgruppen`, forms: `${frame.forms.length} Zeilen und Posten`, keys: `${frameFields.filter((f) => f.part === 'keys' && frame.values[f.key]).length} Angaben`, texts: `${frameFields.filter((f) => f.part === 'texts' && frame.values[f.key]).length} Angaben` }
    return {
      ready: true as const, state: frame.state, name: frame.name, base: states[row.base]?.name ?? null, inUse: configOf(c.client).state === ownState, changedAt: row.changedAt,
      parts: frameParts.map((part) => ({ part, name: partNames[part], count: count[part], from: from[part]?.from ?? 'template', at: from[part]?.at ?? null, by: from[part]?.by ?? null, problems: problems.filter((p) => p.part === part && p.stops).length })),
      problems: problems.map((p) => ({ ...p, proposal: p.key && fieldOf.get(p.key)?.type === 'account' ? proposal(fieldOf.get(p.key)!, frame.accounts) : null })),
      missing: profile.missing, extra: frame.accounts.filter((a) => a.mark === marks.extra),
      fields: frameFields.map(({ key, part, group, label, type, need: must, choices, hint }) => ({ key, part, group, label, type, need: Boolean(must), choices: choices ? Object.entries(choices).map(([value, name]) => ({ value, label: name })) : null, hint: hint ?? null, value: frame.values[key] ?? '' })),
      accounts: frame.accounts.map((a) => ({ nr: a.nr, name: a.name })),
    }
  }),
  /** Starts with the shape of a state. Law, deadlines and fees of another one stay out. */
  startFrame: client('rewe:commit', { state: z.string(), base: z.string() }, (c, i) => {
    need(c.client)
    const [name, base] = [stateNames[i.state as keyof typeof stateNames], states[i.base]]
    if (!name) throw new AppError('Bitte wählen Sie das Land.', 'state')
    if (!base) throw new AppError('Bitte wählen Sie eine Vorlage.', 'base')
    if (configOf(c.client).state === ownState) throw new AppError('Der eigene Kontenrahmen ist in Gebrauch und lässt sich nicht neu beginnen.')
    const frame = frameOf(base)
    if (i.state !== i.base) for (const f of frameFields) if (f.law) delete frame.values[f.key]
    c.db.run('DELETE FROM publicFrames WHERE clientId = ?', [c.clientId])
    save(c.db, c.client, null, { ...frame, state: i.state, name }, Object.fromEntries(frameParts.map((p) => [p, 'template'])), null, i.base)
    c.audit('create', 'publicFrame', c.clientId, i)
    return true
  }),
  saveFrameValues: client('rewe:commit', { values: z.record(z.string().max(60), z.string().max(4000)) }, (c, i) => {
    const row = requireFrame(c.db, c.clientId)
    const frame = stored(zFrame, row.data, noFrame)
    for (const [key, value] of Object.entries(i.values)) {
      const field = fieldOf.get(key)
      if (!field) throw new AppError(`Die Angabe ${key} gibt es nicht.`)
      try {
        readField(field, value)
      } catch (e) {
        throw new AppError((e as Error).message, key)
      }
    }
    save(c.db, c.client, row, { ...frame, values: { ...frame.values, ...i.values } }, {}, c.user.name)
    c.audit('update', 'publicFrame', c.clientId, i.values)
    return true
  }),
  /** Somebody compared the part with the official document. */
  checkFrame: client('rewe:commit', { part: z.enum(frameParts) }, (c, i) => {
    const row = requireFrame(c.db, c.clientId)
    save(c.db, c.client, row, stored(zFrame, row.data, noFrame), { [i.part]: 'checked' }, c.user.name)
    c.audit('check', 'publicFrame', c.clientId, i)
    return true
  }),
  /** An account the program needs and the official chart leaves open. */
  addFrameAccount: client('rewe:commit', { nr: z.string().regex(/^\d{4}$/, 'Vier Ziffern'), name: z.string().trim().min(2).max(200) }, (c, i) => {
    const row = requireFrame(c.db, c.clientId)
    const frame = stored(zFrame, row.data, noFrame)
    if (frame.accounts.some((a) => a.nr === i.nr)) throw new AppError(`Das Konto ${i.nr} gibt es schon.`, 'nr')
    save(c.db, c.client, row, { ...frame, accounts: [...frame.accounts, { ...i, mark: marks.extra }].sort((a, b) => a.nr.localeCompare(b.nr)) }, {}, c.user.name)
    c.audit('create', 'publicFrameAccount', c.clientId, i)
    return true
  }),
  dropFrame: client('rewe:commit', {}, (c) => {
    if (configOf(c.client).state === ownState) throw new AppError('Der eigene Kontenrahmen ist in Gebrauch.')
    c.db.run('DELETE FROM publicFrames WHERE clientId = ?', [c.clientId])
    c.audit('delete', 'publicFrame', c.clientId)
    return true
  }),
}

const largest = 10_000_000
export const frameRoutes = {
  'GET /public/:clientId/frame.xlsx': (c: RouteCtx) => {
    const target = c.requireClient(Number(c.params.clientId), 'rewe:read')
    const frame = stored(zFrame, requireFrame(c.db, target.id).data, noFrame)
    return fileResponse(xlsx(frameSheets(frame)), `Kontenrahmen ${frame.name}.xlsx`, xlsxMime)
  },
  'POST /public/:clientId/frame': async (c: RouteCtx) => {
    const target = c.requireClient(Number(c.params.clientId), 'rewe:commit')
    need(target)
    const file = (await c.req.formData()).get('file')
    if (!(file instanceof File)) throw new AppError('Es ist keine Datei angekommen.')
    if (file.size > largest) throw new AppError('Die Datei ist größer als 10 MB. Das kann kein Kontenrahmen sein.')
    const done = takeFile(c.db, target, await readList(new Uint8Array(await file.arrayBuffer()), 'frame'), file.name, c.user.name)
    c.audit('import', 'publicFrame', target.id, { file: file.name, ...done })
    return Response.json(done)
  },
}
