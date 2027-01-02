import { z } from 'zod'
import open from '../../../data/steuer/hebesaetze.json'
import type { State } from '../../../core/tax/est.ts'
import { fit, type MunicipalRate, propertyRate, stateKeys } from '../../../core/tax/property/municipal.ts'
import { FIRST_YEAR } from '../../../core/tax/property/tables.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Ctx, firm, type RouteCtx } from '../../module.ts'
import { berlinDay } from '../../rows.ts'
import { readList } from '../documents/read/extract.ts'
import { requireStaff } from '../portal/service.ts'
import { states, zTaxYear } from './shapes.ts'
import { type Property, properties, yearView, type YearView } from './store.ts'

export interface YearRate extends MunicipalRate {
  year: number
  source: string
}
let known: YearRate[] | null = null
/** The list that comes with the program. Its property tax rates ended with the reform of 2025, the trade tax rates are a start. */
const openRates = (): YearRate[] => (known ??= open.rates.split(';').map((line) => {
  const [ags, name, ...rates] = line.split('|') as [string, string, ...string[]]
  const [a, b, trade] = rates.map((r) => Number(r) * 100) as [number, number, number]
  return { ags, name, a, b, homes: null, other: null, c: null, trade, year: open.year, source: open.source }
}))

/** Municipalities of a state whose name fits, each with its last list up to the year. */
export function ratesFor(db: Db, state: State, place: string, year: number): YearRate[] {
  const prefix = stateKeys[state]
  const own = db.all<YearRate>('SELECT ags, name, a, b, homes, other, c, trade, year, source FROM municipalRates WHERE ags >= $from AND ags < $to AND year <= $year ORDER BY year DESC', { from: prefix, to: `${prefix}:`, year })
  const last = new Map<string, YearRate>()
  for (const r of [...own, ...(year >= open.year ? openRates().filter((r) => r.ags.startsWith(prefix)) : [])]) if (!last.has(r.ags)) last.set(r.ags, r)
  return [...last.values()].flatMap((r) => { const at = fit(r.name, place); return at === null ? [] : [{ r, at }] }).sort((a, b) => a.at - b.at || a.r.name.localeCompare(b.r.name, 'de')).slice(0, 8).map(({ r }) => r)
}

/** Rate from the list of exactly this year when it differs from the one in use; only where one municipality fits. */
export function offeredRate(db: Db, p: Property, view: YearView): number | null {
  if (!view.assessment || view.fixedRate || !view.statement) return null
  const found = db.all<MunicipalRate>('SELECT * FROM municipalRates WHERE year = ? AND ags >= ? AND ags < ?', [view.year, stateKeys[p.state], `${stateKeys[p.state]}:`]).filter((r) => fit(r.name, p.place) === 0)
  const rate = found.length === 1 ? propertyRate(found[0]!, view.statement.facts.kind) : null
  return rate === view.rate ? null : rate
}

/** The lists count for all clients, so nobody of a single site changes them. */
function forFirm(c: Ctx): void {
  if (c.user.kind !== 'staff' || !c.can('steuern:write')) throw new AppError('Die Hebesätze kann nur Ihre Kanzlei ändern.', undefined, 403)
  if (c.user.siteId !== null) throw new AppError('Die Hebesätze gelten für die ganze Kanzlei. Ändern kann sie, wer für alle Standorte arbeitet.', undefined, 403)
}

/** POST /propertyTax/municipal: list of a statistics office for one year, for all clients. A second file of the same year adds municipalities and replaces known ones. With doubts nothing is read until the firm agrees to go on without those rates (`without`). */
export async function readMunicipalFile(c: RouteCtx): Promise<Response> {
  forFirm(c)
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || !file.size) throw new AppError('Bitte eine Datei auswählen.')
  if (file.size > 20_000_000) throw new AppError('Die Datei ist zu groß. Eine Liste aller Gemeinden hat unter 5 MB.')
  const year = zTaxYear.safeParse(Number(form.get('year')))
  if (!year.success) throw new AppError(`Bitte ein Jahr ab ${FIRST_YEAR} angeben.`, 'year')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const list = await readList(bytes, 'rates')
  if (list.year !== null && list.year !== year.data) throw new AppError(`Die Datei nennt das Jahr ${list.year}. Bitte das Jahr prüfen.`, 'year')
  if (list.doubts.length && form.get('without') !== '1') return Response.json({ count: 0, year: year.data, doubts: list.doubts })
  c.db.tx(() => {
    const row = { year: year.data, source: file.name.slice(0, 120), createdAt: new Date().toISOString(), createdBy: c.user.id }
    for (const r of list.rates) c.db.run('INSERT OR REPLACE INTO municipalRates (year, ags, name, a, b, homes, other, c, trade, source, createdAt, createdBy) VALUES ($year, $ags, $name, $a, $b, $homes, $other, $c, $trade, $source, $createdAt, $createdBy)', { ...row, ...r })
    c.audit('import', 'municipalRates', year.data, { file: file.name, count: list.rates.length })
  })
  return Response.json({ count: list.rates.length, year: year.data, doubts: [] })
}

export const municipalApi = {
  municipal: client('steuern:read', { state: z.enum(states), place: z.string().trim().max(120), year: z.number().int().min(2000).max(2100) }, (c, i) => (i.place.length < 2 ? [] : ratesFor(c.db, i.state, i.place, i.year))),
  municipalYears: firm('steuern:read', {}, (c) => c.db.all<{ year: number; count: number; source: string; readOn: string }>(`SELECT year, COUNT(*) AS count, MAX(source) AS source, ${berlinDay('MAX(createdAt)')} AS readOn FROM municipalRates GROUP BY year ORDER BY year DESC`)),
  removeMunicipal: firm('steuern:write', { year: zTaxYear }, (c, i) => {
    forFirm(c)
    c.db.run('DELETE FROM municipalRates WHERE year = ?', [i.year])
    c.audit('delete', 'municipalRates', i.year)
    return true
  }),
  /** New rates of the year for all properties of the client. */
  takeRates: client('steuern:write', { year: zTaxYear }, (c, i) => {
    requireStaff(c.user)
    return c.db.tx(() => {
      let count = 0
      for (const p of properties(c.db, c.clientId)) {
        const rate = offeredRate(c.db, p, yearView(c.db, p, i.year))
        if (rate === null) continue
        c.db.run('INSERT INTO landRates (propertyId, fromYear, rate) VALUES (?, ?, ?) ON CONFLICT (propertyId, fromYear) DO UPDATE SET rate = excluded.rate', [p.id, i.year, rate])
        c.audit('update', 'landRate', p.id, { fromYear: i.year, rate })
        count++
      }
      return { count }
    })
  }),
}
