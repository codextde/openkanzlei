import type { Account } from './types.ts'

const small = new Set('und oder von für mit der die das des den dem im in an auf aus zu zum zur bis nach bei als sowie bzw nicht'.split(' '))
/** Short forms and other names for what the standard charts call differently. */
const sameAs: Record<string, string> = {
  ust: 'umsatzsteuer', umsatzst: 'umsatzsteuer', mwst: 'umsatzsteuer', mehrwertsteuer: 'umsatzsteuer', vst: 'vorsteuer', vorst: 'vorsteuer', afa: 'abschreibungen', pkw: 'fahrzeug', kraftfahrzeug: 'fahrzeug', fuhrpark: 'fahrzeug',
  gwg: 'geringwertige wirtschaftsgüter', wg: 'wirtschaftsgüter', ford: 'forderungen', verb: 'verbindlichkeiten', lul: 'lieferungen leistungen', ll: 'lieferungen leistungen', ig: 'innergemeinschaftlich', umsatzerlöse: 'erlöse', umsätze: 'erlöse', stammkapital: 'gezeichnetes kapital',
  girokonto: 'bank', strom: 'gas strom wasser', heizung: 'heizung', sozialversicherung: 'sozialaufwendungen soziale', sozialaufwendungen: 'soziale aufwendungen', zinserträge: 'zinsen ähnliche erträge', zinsaufwand: 'zinsaufwendungen', skontoertrag: 'erhaltene skonti', wareneinkauf: 'wareneingang', warenverkauf: 'erlöse',
  mitgliedsbeiträge: 'beiträge', steuerberatung: 'abschluss prüfungskosten', steuerberater: 'abschluss prüfungskosten', büromaterial: 'bürobedarf', kaltmiete: 'miete', geschäftsräume: 'unbewegliche wirtschaftsgüter',
}

const split = (name: string) => name.toLowerCase().replace(/ß/g, 'ss').split(/[^\p{L}\d]+/u)
export const chartWords = (name: string): string[] => [...new Set(split(name).flatMap((w) => (sameAs[w] ?? w).split(' ')).filter((w) => /^\d+$/.test(w) || (w.length > 1 && !small.has(w))))]

const isNumber = (w: string) => /^\d+$/.test(w)
/** 1 for the same word, less when one shortens the other or sits inside it, as German compounds do. */
function alike(a: string, b: string): number {
  if (a === b) return 1
  if (isNumber(a) || isNumber(b)) return 0
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  if (short.length < 5) return 0
  if (long.startsWith(short.slice(0, -2)) && long.length - short.length <= 2) return 0.95
  return long.startsWith(short) ? 0.6 : long.includes(short) ? 0.5 : 0
}
const closest = (w: string, list: string[]) => list.reduce((most, x) => Math.max(most, alike(w, x)), 0)
const rates = (list: string[]) => list.filter((w) => ['5', '7', '16', '19'].includes(w)).sort().join()

/** Finds the standard account whose name is closest; rare words count more than common ones. */
export function matcher(base: Account[]): (nr: string, name: string) => { nr: string; sure: boolean } | null {
  const list = base.filter((a) => a.kind !== 'stat').map((a) => {
    const words = chartWords(a.name)
    const main = new Set(chartWords(a.name.replace(/\([^)]*\)/g, ' ')))
    return { nr: a.nr, words, aside: new Set(words.filter((w) => !main.has(w))) }
  })
  const count = new Map<string, number>()
  for (const { words } of list) for (const w of words) count.set(w, (count.get(w) ?? 0) + 1)
  const weight = (w: string) => Math.log(1 + list.length / (1 + (count.get(w) ?? 0)))
  const score = (a: string[], { words: b, aside }: (typeof list)[number]) => {
    // "7 %" and "19 %" are different accounts however much the rest agrees.
    if (rates(a) !== rates(b)) return 0
    const hits = a.reduce((n, w) => n + weight(w) * closest(w, b), 0)
    // What the standard name only adds in brackets hardly counts when it is missing.
    const missing = b.reduce((n, w) => n + weight(w) * (1 - closest(w, a)) * (aside.has(w) ? 0.2 : 1), 0)
    return hits / (a.reduce((n, w) => n + weight(w), 0) + missing)
  }
  return (nr, name) => {
    const words = chartWords(name)
    if (words.length === 0) return null
    const same = list.find((a) => a.nr === nr.slice(0, 4) && /^0*$/.test(nr.slice(4)))
    const own = same ? score(words, same) : 0
    if (same && own >= 0.75) return { nr: same.nr, sure: true }
    let best = same && own > 0 ? { nr: same.nr, value: own + 0.15 } : { nr: '', value: 0 }
    for (const a of list) {
      const value = score(words, a)
      if (value > best.value) best = { nr: a.nr, value }
    }
    return best.value >= 0.45 ? { nr: best.nr, sure: best.value >= 0.95 && !split(name).some((w) => sameAs[w]) } : null
  }
}
