import data from '../../data/lohn/unfalltraeger.json' with { type: 'json' }
import type { IsoDate } from '../dates.ts'

/** Institutionskennzeichen of the accident insurers, as the health insurers check them in the block DBUN. */
interface Institution { ik: string; name: string; part: string | null; city: string; from: IsoDate | null; to: IsoDate | null }
const list = data.list as Institution[]
export const isInstitution = (ik: string, day: IsoDate): boolean => list.some((e) => e.ik === ik && (!e.to || e.to >= day))
export const institutionNames = (day: IsoDate): Record<string, string> =>
  Object.fromEntries(list.filter((e) => !e.to || e.to >= day).map((e) => [e.ik, `${[e.name, e.part].filter(Boolean).join(', ')}, ${e.city} (${e.ik})`]))
