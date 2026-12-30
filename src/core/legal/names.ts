/** Comparing names for the conflict check (§ 43a Abs. 4 BRAO). */
const noise = new Set(['gmbh', 'ug', 'haftungsbeschraenkt', 'ag', 'se', 'kg', 'ohg', 'gbr', 'mbh', 'co', 'ev', 'eg', 'partg', 'partgmbb', 'inh', 'inhaber', 'herr', 'frau', 'dr', 'prof', 'dipl', 'ing', 'und', 'von', 'der', 'die', 'das', 'firma', 'fa', 'ltd', 'inc', 'bv', 'srl', 'ek', 'i', 'g'])
export const nameWords = (name: string): string[] =>
  name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\be\.\s?v\.?/g, ' ').split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !noise.has(w))

/** One letter wrong, missing or too many. */
function near(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (a[i] === b[i]) i++
  let j = 0
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  return Math.max(a.length, b.length) - i - j <= 1
}
export type Match = 'same' | 'similar'
/** same: the shorter name is contained in full. similar: a rare word agrees or differs by one letter. */
export function compareNames(a: string, b: string): Match | null {
  const x = nameWords(a)
  const y = nameWords(b)
  if (!x.length || !y.length) return null
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  if (short.every((w) => long.includes(w)) && (short.length > 1 || long.length === 1)) return 'same'
  const shared = short.filter((w) => w.length > 3 && long.some((l) => near(w, l)))
  return shared.length ? 'similar' : null
}
