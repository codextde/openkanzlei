import { strFromU8, unzipSync } from 'fflate'
import { addDays } from '../../../core/dates.ts'
import type { Db } from '../../db.ts'

export interface FxRate {
  /** Units of the currency for one euro, as the ECB quotes it. */
  rate: number
  date: string
  source: 'ecb' | 'entry'
}

const source = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip'
/** When a currency was last loaded: the ECB adds one day at a time, in the afternoon. */
const loaded = new WeakMap<Db, Map<string, number>>()

/** The stored rate of a day or of the last banking day up to a week before it. */
export const storedRate = (db: Db, currency: string, date: string) =>
  db.one<{ rate: number; date: string }>('SELECT rate, date FROM fxRates WHERE currency = ? AND date <= ? AND date >= ? ORDER BY date DESC LIMIT 1', [currency, date, addDays(date, -7)])

/** Loads the published history of all reference rates once and keeps those of the given currencies. Returns the ones the ECB quotes. */
export async function loadRates(db: Db, currencies: string[], fetcher: (url: string, init?: RequestInit) => Promise<Response> = fetch): Promise<string[]> {
  const response = await fetcher(source, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) return []
  const [csv] = Object.values(unzipSync(new Uint8Array(await response.arrayBuffer())))
  const [head = '', ...lines] = strFromU8(csv!).split(/\r?\n/)
  const names = head.split(',').map((name) => name.trim())
  const quoted = currencies.filter((c) => names.indexOf(c) > 0)
  db.tx(() => {
    for (const cells of lines.map((line) => line.split(','))) {
      for (const currency of quoted) {
        const rate = Number(cells[names.indexOf(currency)])
        if (rate > 0) db.run('INSERT OR IGNORE INTO fxRates (currency, date, rate) VALUES (?, ?, ?)', [currency, cells[0], rate])
      }
    }
  })
  if (!loaded.has(db)) loaded.set(db, new Map())
  for (const currency of currencies) loaded.get(db)!.set(currency, Date.now())
  return quoted
}

/** Loads what is missing for a day, at most once an hour. Without a connection nothing happens. */
export async function ensureRates(db: Db, currencies: string[], date: string, fetcher: typeof fetch = fetch): Promise<void> {
  const missing = currencies.filter((c) => !db.value('SELECT 1 FROM fxRates WHERE currency = ? AND date >= ? LIMIT 1', [c, date]) && Date.now() - (loaded.get(db)?.get(c) ?? 0) >= 3_600_000)
  if (missing.length === 0 || (await loadRates(db, missing, fetcher).catch(() => [])).length) return
  // Asks again in five minutes, so that nobody waits for a dead line with every click.
  if (!loaded.has(db)) loaded.set(db, new Map())
  for (const c of missing) loaded.get(db)!.set(c, Math.max(loaded.get(db)!.get(c) ?? 0, Date.now() - 3_300_000))
}

/** Reference rate of the European Central Bank for a day, or of the last banking day before it. */
export async function fxRate(db: Db, clientId: number, currency: string, date: string, fetcher: typeof fetch = fetch): Promise<FxRate | null> {
  // Offline: an older rate below is better than none, and the field can be typed.
  await ensureRates(db, [currency], date, fetcher)
  const found = storedRate(db, currency, date)
  if (found) return { ...found, source: 'ecb' }
  const used = db.one<{ rate: number; date: string }>('SELECT fxRate AS rate, date FROM entries WHERE clientId = ? AND currency = ? AND fxRate IS NOT NULL ORDER BY date DESC LIMIT 1', [clientId, currency])
  return used && { ...used, source: 'entry' }
}
