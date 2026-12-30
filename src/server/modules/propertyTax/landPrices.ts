import { z } from 'zod'
import type { IsoDate } from '../../../core/dates.ts'
import { type FoundParcel, isParcel, type LandPrice, landServices, matches, type ParcelKey, pricesAt } from '../../../core/tax/property/landPrices.ts'
import type { State } from '../../../core/tax/est.ts'
import { AppError, client, zDate } from '../../module.ts'
import { requireStaff } from '../portal/service.ts'
import { getDocument } from '../system/outside.ts'
import { states } from './shapes.ts'

/** Null when the service has nothing at this address, as for a year without values. */
type Ask = (address: string) => Promise<string | null>
const ask: Ask = async (address) => {
  const answer = await getDocument(address)
  return answer.status === 200 ? new TextDecoder().decode(answer.body) : null
}
const closed = 'Der Dienst des Landes antwortet gerade nicht. Bitte später noch einmal versuchen oder den Wert von Hand eintragen.'

/** Asks the land register for the parcel and then for the values at its place. Sends the parcel and nothing about the client. */
export async function landPrices(state: State, key: ParcelKey, date: IsoDate, get: Ask = ask): Promise<{ parcel: Omit<FoundParcel, 'at'>; prices: LandPrice[]; source: string; licence: string; page: string }> {
  const service = landServices[state]
  if (!service) throw new AppError('Für dieses Land gibt es keinen freien Dienst, den ein Programm fragen darf. Bitte den Wert von Hand eintragen.', 'state')
  if (!isParcel(key)) throw new AppError('Bitte Gemarkung und Flurstück angeben, zum Beispiel 311/7.', 'parcel')
  const read = async <T>(address: string, take: (text: string) => T): Promise<T | null> => {
    const text = await get(address).catch((e: unknown) => { throw e instanceof AppError ? e : new AppError(closed) })
    try {
      return text === null ? null : take(text)
    } catch {
      throw new AppError(closed)
    }
  }
  const all = await read(service.parcels(key), service.readParcels)
  if (!all) throw new AppError(closed)
  const found = all.filter((p) => matches(p.id, key))
  if (!found.length) throw new AppError(`Das Liegenschaftskataster kennt in der Gemarkung „${key.district.trim()}“ kein Flurstück ${key.parcel.trim()}${key.field.trim() ? ` in Flur ${key.field.trim()}` : ''}. Bitte die Gemarkung so schreiben wie im Grundbuch.`, 'parcel')
  if (new Set(found.map((p) => p.id)).size > 1) throw new AppError('Dieses Flurstück gibt es in mehreren Fluren. Bitte die Flur angeben.', 'field')
  const { at, ...parcel } = found[0]!
  for (const address of service.prices(at, date)) {
    const next = service.values ? await read(address, service.values) : address
    const prices = next && pricesAt((await read(next, (text) => service.readPrices(text, date))) ?? [], date)
    if (prices && prices.length) return { parcel, prices, source: service.source, licence: service.licence, page: service.page }
  }
  throw new AppError(state === 'NW' ? 'Nordrhein-Westfalen gibt über den Dienst nur die Werte dieses Jahres und die zum 1. Januar 2022 heraus. Andere Stichtage zeigt www.boris.nrw.de.' : 'Zu diesem Flurstück gibt es keinen Bodenrichtwert bis zu diesem Tag.', 'date')
}

export const landPriceApi = {
  landPrices: client('steuern:read', { state: z.enum(states), district: z.string().trim().max(120), field: z.string().trim().max(20), parcel: z.string().trim().max(40), date: zDate }, (c, { state, date, ...key }) => {
    requireStaff(c.user)
    return landPrices(state, key, date)
  }),
}
