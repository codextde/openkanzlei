import { formatDate } from '../../../core/dates.ts'
import { type Figures, figureFields, ratios } from '../../../core/public/groupFigures.ts'
import type { Books } from './base.ts'
import { type BodyView, bodyViews, pairsOf } from './bodies.ts'
import { bodyKinds, type Body } from './groupBooks.ts'
import { hasGap, holdingsTexts, percent, type TextBlock } from './groupTexts.ts'
import { requireYear } from './statements.ts'

export interface HoldingSheet {
  id: number
  name: string
  facts: [label: string, value: string][]
  texts: { title: string; text: string }[]
  /** Label, this year, last year; null where a year is unknown. */
  assets: [string, number, number | null][]
  capital: [string, number, number | null][]
  result: [string, number, number | null][]
  ratios: [string, number | null, number | null][]
  missing: string[]
}
export interface HoldingsReport {
  year: number
  end: string
  texts: TextBlock[]
  table: { name: string; kind: string; share: number; way: string; nominal: number | null; part: number | null; result: number | null }[]
  relations: { from: string; to: string; claims: number; debts: number; income: number; expense: number }[]
  payouts: { name: string; amount: number }[]
  sheets: HoldingSheet[]
  missing: string[]
}

const texts = [['purpose', 'Zweck der Beteiligung'], ['aim', 'Ziel und Erfüllung des öffentlichen Zwecks'], ['owners', 'Beteiligungsverhältnisse'], ['organs', 'Organe und ihre Zusammensetzung']] as const
export const yearTexts = { course: 'Geschäftsentwicklung', outlook: 'Chancen, Risiken und Ausblick' } as const

function sheetOf(v: BodyView, all: BodyView[]): HoldingSheet {
  const { figures: now, before } = v
  const row = (label: string, read: (f: Figures) => number): [string, number, number | null] => [label, now ? read(now) : 0, before && read(before)]
  const side = (kind: 'a' | 'p') => Object.entries(figureFields).filter(([, [s]]) => s === kind).map(([key, [, label]]) => row(label, (f) => f[key as keyof Figures]))
  const held = all.filter((x) => x.via === v.id).map((x) => `${x.name} (${percent(x.share)})`)
  const women = v.year.seats ? `Dem Aufsichtsgremium gehören von ${v.year.seats} Mitgliedern ${v.year.women ?? 0} Frauen an (${percent(((v.year.women ?? 0) / v.year.seats) * 100)}).` : ''
  const written = [
    ...texts.map(([key, title]) => ({ title, text: [v.texts[key] ?? '', key === 'owners' ? `Anteil der Kommune: ${percent(v.part)}${v.holder ? `, gehalten über ${v.holder}` : ''}.${held.length ? ` Eigene Beteiligungen: ${held.join(', ')}.` : ''}` : key === 'organs' ? women : ''].filter(Boolean).join('\n') })),
    { title: 'Finanz- und Leistungsbeziehungen zur Kommune', text: relationText(v) },
    ...(v.year.guarantee ? [{ title: 'Bürgschaften', text: `Die Kommune bürgt für ${(v.year.guarantee / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €${v.year.texts.guarantee ? `, ${v.year.texts.guarantee}` : ''}.` }] : []),
    ...Object.entries(yearTexts).map(([key, title]) => ({ title, text: v.year.texts[key] ?? '' })),
  ]
  const [r, last] = [now && ratios(now), before && ratios(before)]
  return {
    id: v.id, name: v.name, facts: [['Rechtsform', bodyKinds[v.kind]], ...(v.texts.base ? [['Basisdaten', v.texts.base] as [string, string]] : []), ...(v.nominal !== null ? [['Stammkapital', `${(v.nominal / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`] as [string, string]] : []), ...(v.staff !== null ? [['Beschäftigte', `${v.staff.toLocaleString('de-DE')}${v.staffBefore !== null ? ` (Vorjahr ${v.staffBefore.toLocaleString('de-DE')})` : ''}`] as [string, string]] : [])],
    texts: written.filter((t) => t.text), assets: now ? [...side('a'), row('Bilanzsumme', (f) => f.assets)] : [], capital: now ? [...side('p'), row('Bilanzsumme', (f) => f.assets)] : [],
    result: now ? [
      row('Umsatzerlöse', (f) => f.sales), row('Sonstige Erträge', (f) => f.otherIncome), row('Materialaufwand', (f) => -f.materials), row('Personalaufwand', (f) => -f.staffCosts), row('Abschreibungen', (f) => -f.depreciation), row('Sonstige Aufwendungen', (f) => -f.otherCosts),
      row('Finanzergebnis', (f) => f.financialIncome - f.interest), row('Ergebnis vor Steuern', (f) => f.result + f.taxes), row('Steuern', (f) => -f.taxes), row('Jahresergebnis', (f) => f.result),
    ] : [],
    ratios: r ? r.map((x, i): [string, number | null, number | null] => [x.label, x.value, last?.[i]!.value ?? null]) : [],
    missing: [...(now ? [] : ['Bilanz und Ergebnis']), ...(['purpose', 'aim', 'organs'] as const).filter((key) => !v.texts[key]).map((key) => texts.find((t) => t[0] === key)![1]), ...(v.year.texts.course ? [] : [yearTexts.course])],
  }
}
function relationText(v: BodyView): string {
  const { claims, debts, income, expense, profit } = v.relation
  const euro = (cents: number) => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`
  const parts = [[claims, 'Forderungen'], [debts, 'Verbindlichkeiten'], [income, 'Erträge'], [expense, 'Aufwendungen'], [profit, 'Gewinnausschüttung an die Kommune']] as const
  const said = parts.filter(([n]) => n).map(([n, label]) => `${label} ${euro(n)}`)
  return [said.length ? `Aus Sicht der Kommune: ${said.join(', ')}.` : 'Es gab keine wesentlichen Beziehungen.', v.year.texts.relations ?? ''].filter(Boolean).join('\n')
}

/** Later purchases and sales, and what was written for the year. The day a body came into the group accounts says nothing about when it was bought. */
function changesOf(views: BodyView[], year: number): string[] {
  const inYear = (day: string) => day.slice(0, 4) === String(year)
  return views.flatMap((v) => {
    const own = v.year.texts.change ? [`${v.name}: ${v.year.texts.change}`] : []
    if (!v.member) return own
    let share = v.member.share
    const steps = v.member.steps.flatMap((s) => {
      const line = `${v.name}: Anteil am ${formatDate(s.day)} von ${percent(share)} auf ${percent(s.share)} geändert.`
      share = s.share
      return inYear(s.day) ? [s.share ? line : `${v.name}: Die Beteiligung endete am ${formatDate(s.day)}.`] : []
    })
    return [...steps, ...own]
  })
}

/** The report on holdings of a year. */
export function holdingsReport(b: Books, bodies: Body[], year: number): HoldingsReport {
  const { end } = requireYear(b, year)
  const all = bodyViews(b, bodies, end)
  const views = all.filter((v) => v.reported)
  const names = new Map([[b.clientId, b.client.name], ...all.flatMap((v) => (v.bodyId ? [[v.bodyId, v.name] as const] : []))])
  const booked = pairsOf(b, bodies, end).map(({ owner, other, claims, debts, income, expense }) => ({ from: names.get(owner)!, to: names.get(other)!, claims, debts, income, expense }))
  // Bodies without books here show what was typed for them.
  const typed = views.filter((v) => v.year.relation).map((v) => ({ from: b.client.name, to: v.name, claims: v.relation.claims, debts: v.relation.debts, income: v.relation.income, expense: v.relation.expense }))
  const relations = [...booked.filter((r) => !typed.some((t) => t.from === r.from && t.to === r.to)), ...typed].filter((r) => r.claims || r.debts || r.income || r.expense)
  const sheets = views.filter((v) => v.part > 0).map((v) => sheetOf(v, all))
  const intro = holdingsTexts(b, year, end, views, changesOf(views, year))
  return {
    year, end, texts: intro, relations, sheets, payouts: views.filter((v) => v.relation.profit).map((v) => ({ name: v.name, amount: v.relation.profit })),
    table: views.map((v) => ({ name: v.name, kind: bodyKinds[v.kind], share: v.part, way: v.holder ? `mittelbar über ${v.holder}` : 'unmittelbar', nominal: v.nominal, part: v.nominal === null ? null : Math.round((v.nominal * v.part) / 100), result: v.figures?.result ?? null })),
    missing: [...intro.filter((t) => t.gap).map((t) => t.title), ...sheets.flatMap((s) => s.missing.map((m) => `${s.name}: ${m}`)), ...sheets.filter((s) => s.texts.some((t) => hasGap(t.text))).map((s) => `${s.name}: Text mit Lücke`)],
  }
}
