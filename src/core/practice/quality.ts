import data from '../../data/kanzlei/qualitaet.json'

/** audit: only for firms that carry out statutory audits (§ 55b Abs. 2, 3 WPO). */
export type QualityGroup = 'office' | 'audit'
export interface StandardChapter {
  key: string
  group: QualityGroup
  title: string
  law: string
  procedures: string[]
  text: string
}
export const standardChapters = data.chapters as StandardChapter[]
export interface StandardCheck {
  chapter: string
  title: string
  /** Looked at in single orders, not in the firm as a whole. */
  sample?: boolean
}
const groupOf = new Map(standardChapters.map((c) => [c.key, c.group]))
export const checksFor = (audit: boolean): StandardCheck[] => (data.checks as StandardCheck[]).filter((c) => audit || groupOf.get(c.chapter) === 'office')

export interface QualityRisk {
  chapter: string
  /** What shall be reached. */
  objective: string
  risk: string
  /** 1 to 3, rated like the risks of money laundering. */
  likelihood: number
  impact: number
  /** What the firm does about it. */
  response: string
}
export const standardRisks = data.risks as QualityRisk[]

/** Blanks that the firm has to fill in: "[Name]". */
export const blanksOf = (text: string): string[] => [...text.matchAll(/\[[^\]\n]{2,40}\]/g)].map((m) => m[0])

export interface OrderToDraw {
  id: number
  userId: number | null
  kind: string
}
/** Draws orders at random, one of each person and kind before a second one, so that a small sample shows the whole firm. */
export function drawSample<T extends OrderToDraw>(orders: T[], size: number, random: () => number = Math.random): T[] {
  const mixed = orders.map((o) => ({ o, at: random() })).sort((a, b) => a.at - b.at).map((x) => x.o)
  const turns = new Map<string, number>()
  return mixed
    .map((o) => {
      const key = `${o.userId}:${o.kind}`
      const turn = turns.get(key) ?? 0
      turns.set(key, turn + 1)
      return { o, turn }
    })
    .sort((a, b) => a.turn - b.turn)
    .slice(0, size)
    .map((x) => x.o)
}
