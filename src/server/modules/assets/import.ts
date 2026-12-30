import { z } from 'zod'
import { splitCsv } from '../../../core/bank/csv.ts'
import { formatDate, parseDate, today } from '../../../core/dates.ts'
import { parseCents } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Client } from '../../module.ts'
import { getChart } from '../ledger/chart.ts'
import { rehearse } from './entries.ts'
import { type Life, lifeForAccount, searchLives } from './lives.ts'
import { ownLives } from './lifeTables.ts'
import { saveAsset, typeForAccount } from './register.ts'
import { type AssetInput, mainBook, type Plan } from './types.ts'

/** Columns by the words other programs use in their header line. */
const columns = {
  number: ['inventarnummer', 'inventarnr', 'inventar-nr', 'inv-nr', 'nummer', 'anlagennummer'],
  name: ['bezeichnung', 'inventarbezeichnung', 'name', 'anlage'],
  account: ['konto', 'anlagenkonto', 'kontonummer', 'sachkonto'],
  acquired: ['anschaffung', 'anschaffungsdatum', 'ahk-datum', 'zugang', 'datum', 'kaufdatum'],
  cost: ['anschaffungskosten', 'ahk', 'ak', 'ak/hk', 'betrag', 'kosten', 'wert'],
  life: ['nutzungsdauer', 'nd', 'jahre', 'nutzungsdauer in jahren'],
  method: ['methode', 'afa-art', 'abschreibungsart', 'afa'],
  value: ['buchwert', 'restbuchwert', 'übernahmewert', 'buchwert beginn'],
  monthsLeft: ['restnutzungsdauer', 'restmonate', 'rnd'],
  cost1: ['kostenstelle', 'kost1', 'kst'],
  location: ['standort', 'ort', 'raum'],
  serial: ['seriennummer', 'serien-nr', 'fahrgestellnummer'],
  supplier: ['lieferant', 'hersteller'],
  insured: ['versicherungswert', 'versicherungssumme'],
} as const
type Field = keyof typeof columns
export const importColumns = Object.fromEntries(Object.entries(columns).map(([k, words]) => [k, words[0]])) as Record<Field, string>

export interface ImportLine {
  line: number
  name: string
  number: string
  account: string
  acquired: string | null
  cost: number | null
  plan: string
  problem: string | null
}

function readTable(text: string): Record<Field, string | undefined>[] {
  const content = text.replace(/^\ufeff/, '')
  const separator = [';', '\t', ','].map((s) => ({ s, n: content.split('\n')[0]!.split(s).length })).sort((a, b) => b.n - a.n)[0]!.s
  const [header, ...rows] = splitCsv(content, separator).filter((r) => r.some((cell) => cell.trim()))
  if (!header) throw new AppError('Die Datei ist leer.')
  const at = Object.fromEntries(Object.entries(columns).map(([field, words]) => [field, header.findIndex((h) => (words as readonly string[]).includes(h.trim().toLowerCase().replace(/\.$/, '')))])) as Record<Field, number>
  const missing = (['name', 'account', 'acquired', 'cost'] as const).filter((f) => at[f] < 0)
  if (missing.length) throw new AppError(`In der ersten Zeile fehlt: ${missing.map((f) => columns[f][0]).join(', ')}.`)
  return rows.map((r) => Object.fromEntries(Object.entries(at).map(([f, n]) => [f, n < 0 ? undefined : r[n]?.trim() || undefined])) as Record<Field, string | undefined>)
}

function toAsset(c: Client, chart: ReturnType<typeof getChart>, own: Life[], r: Record<Field, string | undefined>, takeoverDate: string | null): AssetInput {
  const acquired = r.acquired ? parseDate(r.acquired, today()) : null
  const cost = r.cost ? parseCents(r.cost) : null
  if (!r.name) throw new AppError('Bezeichnung fehlt')
  if (!acquired) throw new AppError('Datum nicht lesbar')
  if (cost === null) throw new AppError('Betrag nicht lesbar')
  const account = chart.get(r.account ?? '')
  if (!account) throw new AppError(`Konto ${r.account ?? ''} gibt es nicht`)
  const type = typeForAccount(chart, account.nr)
  const item = searchLives(r.name, own)[0] ?? lifeForAccount(chart, account.nr)
  const years = r.life ? Number(r.life.replace(',', '.')) : item?.years
  if (r.life && !(years! > 0)) throw new AppError('Nutzungsdauer nicht lesbar')
  const months = Math.max(1, Math.round((years ?? 10) * 12))
  const word = (r.method ?? '').toLowerCase()
  const method: Plan['method'] = type === 'land' || type === 'financial' || /^kein/.test(word) ? { kind: 'none' }
    : /gwg|sofort|gering/.test(word) ? { kind: 'immediate' }
    : /sammel|pool/.test(word) ? { kind: 'pool' }
    : /digital/.test(word) ? { kind: 'digital' }
    : /degr/.test(word) ? { kind: 'declining', months }
    : type === 'building' ? { kind: 'building', rate: Math.round(10_000 / (years && r.life ? years : 100 / 3)) }
    : { kind: 'linear', months }
  const value = r.value ? parseCents(r.value) : null
  const plan: Plan = { method }
  const taken = value !== null && takeoverDate !== null && acquired < takeoverDate
  if (taken) plan.takeover = { value, ...(r.monthsLeft ? { monthsLeft: Math.max(1, Number.parseInt(r.monthsLeft, 10)) } : {}) }
  return { number: r.number ?? '', name: r.name, account: account.nr, type, acquired, cost, takeoverDate: taken ? takeoverDate : null, plans: { [mainBook(c)]: plan }, cost1: r.cost1, location: r.location, serial: r.serial, supplier: r.supplier, insured: r.insured ? parseCents(r.insured) : null, afaNo: !r.life && item ? item.key : null }
}

const planText = (a: AssetInput) => {
  const m = Object.values(a.plans)[0]?.method
  return !m ? '' : m.kind === 'linear' || m.kind === 'declining' ? `${m.kind === 'linear' ? 'linear' : 'degressiv'}, ${(m.months / 12).toLocaleString('de-DE', { maximumFractionDigits: 1 })} Jahre` : { immediate: 'GWG', pool: 'Sammelposten', digital: 'digital', building: 'Gebäude', none: 'keine Abschreibung' }[m.kind as string] ?? ''
}

function importAll(db: Db, c: Client, text: string, takeoverDate: string | null, userId: number | null): { lines: ImportLine[]; ids: number[] } {
  const chart = getChart(db, c)
  const own = ownLives(db, c.id)
  const ids: number[] = []
  const lines = readTable(text).map((r, n): ImportLine => {
    const line: ImportLine = { line: n + 2, name: r.name ?? '', number: r.number ?? '', account: r.account ?? '', acquired: r.acquired ?? null, cost: null, plan: '', problem: null }
    try {
      const asset = toAsset(c, chart, own, r, takeoverDate)
      Object.assign(line, { acquired: formatDate(asset.acquired), cost: asset.cost, plan: planText(asset) })
      ids.push(saveAsset(db, c.id, asset, { userId }))
    } catch (error) {
      if (error instanceof AppError) line.problem = error.message
      else if (error instanceof z.ZodError) line.problem = error.issues[0]?.message ?? 'Angaben unvollständig'
      else throw error
    }
    return line
  })
  return { lines, ids }
}

export const importApi = {
  importColumns: client('rewe:read', {}, () => importColumns),
  importPreview: client('rewe:write', { text: z.string().max(5_000_000), takeoverDate: z.string().nullable() }, (c, i) => ({ lines: rehearse(c.db, () => importAll(c.db, c.client, i.text, i.takeoverDate, c.user.id)).lines })),
  importAssets: client('rewe:write', { text: z.string().max(5_000_000), takeoverDate: z.string().nullable() }, (c, i) => {
    const { lines, ids } = importAll(c.db, c.client, i.text, i.takeoverDate, c.user.id)
    const bad = lines.find((l) => l.problem)
    if (bad) throw new AppError(`Zeile ${bad.line}: ${bad.problem}.`)
    c.audit('import', 'asset', null, { count: ids.length })
    return { count: ids.length }
  }),
}
