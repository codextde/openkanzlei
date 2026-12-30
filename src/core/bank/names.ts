import { plain } from './statement.ts'

const noise = new Set(['GMBH', 'MBH', 'AG', 'KG', 'OHG', 'UG', 'EG', 'GBR', 'EV', 'EK', 'CO', 'SE', 'INH', 'INHABER', 'HAFTUNGSBESCHRAENKT', 'GGMBH', 'UND', 'DER', 'DIE', 'DAS', 'HERR', 'FRAU', 'DR', 'DIPL', 'ING', 'LTD', 'BV', 'SRL', 'FIRMA', 'NL', 'NDL'])
const tokens = (name: string) => name.split(/[^\p{L}\p{N}]+/u).map(plain).filter((t) => t.length > 1 && !noise.has(t))

/** 0 … 1: how much of the shorter name is found in the other. Banks cut names, so beginnings count. */
export function nameSimilarity(a: string | null | undefined, b: string | null | undefined): number {
  const [x, y] = [tokens(a ?? ''), tokens(b ?? '')].sort((p, q) => p.length - q.length) as [string[], string[]]
  if (x.length === 0 || y.length === 0) return 0
  const size = (list: string[]) => list.reduce((n, t) => n + t.length, 0)
  const hit = x.filter((t) => y.some((o) => o === t || (Math.min(o.length, t.length) >= 4 && (o.startsWith(t) || t.startsWith(o)))))
  const share = size(hit) / size(x)
  // One short common word such as "Hotel" says little when the other name has more to offer.
  return hit.length === 1 && y.length > 2 && size(hit) < 6 ? share * 0.6 : share
}

/** Key of a business partner without IBAN, for rules and recurring payments. */
export const nameKey = (name: string | null | undefined): string => tokens(name ?? '').slice(0, 4).join(' ')
