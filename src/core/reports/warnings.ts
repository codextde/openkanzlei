import { formatDate, formatMonth } from '../dates.ts'
import { type Cents, formatWhole, round } from '../money.ts'

/** When to speak up; null switches a limit off. */
export interface WarningLimits {
  /** Cash and bank last for fewer months of costs than this. */
  reach: number | null
  /** Result of the year so far is this many percent below the plan. */
  plan: number | null
  /** Equity below this share of the balance sheet total. */
  equity: number | null
  /** Overdue receivables above this share of an average month's turnover. */
  overdue: number | null
  /** VAT still to be paid above this share of cash and bank. */
  vat: number | null
  /** The cash book was below zero on some day. */
  cash: boolean
}
export const defaultLimits: WarningLimits = { reach: 1, plan: 20, equity: 15, overdue: 50, vat: 50, cash: true }

export interface WarningFacts {
  month: string
  money: Cents
  /** Averages of the last three months of the year so far; costs without depreciation. */
  monthlyCosts: Cents
  monthlyTurnover: Cents
  /** Year so far. */
  result: Cents
  planned: Cents | null
  equity: Cents | null
  total: Cents | null
  overdue: Cents
  vat: Cents
  cashBelowZero: { nr: string; name: string; day: string; amount: Cents }[]
}
export const warningNames = { reach: 'Liquidität', plan: 'Ergebnis unter Plan', equity: 'Eigenkapital', overdue: 'Überfällige Forderungen', cash: 'Kasse im Minus', vat: 'Umsatzsteuer' } as const
export type WarningKind = keyof typeof warningNames
export interface Finding {
  kind: WarningKind
  /** For the firm. */
  text: string
  /** The same for the client, without terms of the trade. */
  forClient: string
}

const euro = (n: Cents) => `${formatWhole(n)} €`
const figure = (n: number, digits = 1) => n.toLocaleString('de-DE', { maximumFractionDigits: digits })

/** What is outside the limits at the end of a month. */
export function checkLimits(limits: WarningLimits, f: WarningFacts): Finding[] {
  const found: Finding[] = []
  const add = (kind: WarningKind, text: string, forClient: string) => void found.push({ kind, text, forClient })
  const until = formatMonth(f.month)

  if (limits.reach !== null && (f.money < 0 || f.money < f.monthlyCosts * limits.reach)) {
    if (f.money < 0) add('reach', `Kasse und Bank sind zusammen mit ${euro(-f.money)} im Minus.`, `Ihre Konten sind zusammen mit ${euro(-f.money)} im Minus. Bitte sprechen Sie uns an, bevor größere Zahlungen anstehen.`)
    else {
      const months = figure(Math.floor((f.money / f.monthlyCosts) * 10) / 10)
      add('reach', `Kasse und Bank (${euro(f.money)}) reichen für ${months} Monate, die Grenze ist ${figure(limits.reach)}. Ein Monat kostet im Schnitt ${euro(f.monthlyCosts)}.`, `Ihr Guthaben von ${euro(f.money)} deckt die üblichen Kosten für etwa ${months} Monate.`)
    }
  }
  if (limits.plan !== null && f.planned !== null && f.result < f.planned - (Math.abs(f.planned) * limits.plan) / 100) {
    const short = f.planned - f.result
    add('plan', `Das Ergebnis bis ${until} ist ${euro(f.result)}, geplant waren ${euro(f.planned)}. Es fehlen ${euro(short)}.`, `Das Ergebnis seit Jahresbeginn liegt ${euro(short)} unter Ihrer Planung.`)
  }
  if (limits.equity !== null && f.equity !== null && f.total !== null && f.total > 0 && f.equity < (f.total * limits.equity) / 100) {
    if (f.equity < 0) add('equity', `Das Eigenkapital ist aufgebraucht (${euro(f.equity)}). Haftet niemand persönlich, bitte die Überschuldung prüfen (§ 19 InsO) und an den Hinweis nach § 102 StaRUG denken.`, `Die Schulden sind höher als das Vermögen in der Buchführung, es fehlen ${euro(-f.equity)}. Bitte vereinbaren Sie bald ein Gespräch mit uns.`)
    else add('equity', `Die Eigenkapitalquote ist ${figure(round((f.equity / f.total) * 100, 1))} %, die Grenze ist ${figure(limits.equity)} %.`, `Vom Vermögen gehören ${figure(round((f.equity / f.total) * 100, 1))} % dem Unternehmen selbst, der Rest ist geliehen. Banken achten auf diesen Wert.`)
  }
  if (limits.overdue !== null && f.overdue > 0 && f.overdue > (Math.max(0, f.monthlyTurnover) * limits.overdue) / 100) {
    add('overdue', `Überfällig sind ${euro(f.overdue)}. Ein Monat bringt im Schnitt ${euro(f.monthlyTurnover)} Umsatz, die Grenze ist ${figure(limits.overdue)} % davon.`, `Kunden haben Rechnungen über ${euro(f.overdue)} nicht pünktlich bezahlt. Eine Zahlungserinnerung hilft oft schon.`)
  }
  if (limits.cash) {
    for (const c of f.cashBelowZero) add('cash', `Die Kasse ${c.nr} ist ab ${formatDate(c.day)} im Minus, am tiefsten mit ${euro(-c.amount)}. Das kann nicht sein: Es fehlt eine Einlage oder eine Einnahme (§ 146 Abs. 1 AO).`, `Laut Buchführung war die Kasse ab ${formatDate(c.day)} im Minus. Das kann nicht sein. Bitte prüfen Sie, ob eine Einlage oder eine Einnahme fehlt.`)
  }
  if (limits.vat !== null && f.vat > 0 && f.vat > (Math.max(0, f.money) * limits.vat) / 100) {
    add('vat', `Noch zu zahlen sind ${euro(f.vat)} Umsatzsteuer, auf Kasse und Bank sind ${euro(f.money)}. Die Grenze ist ${figure(limits.vat)} % davon.`, `Es stehen noch ${euro(f.vat)} Umsatzsteuer zur Zahlung an. Bitte halten Sie den Betrag bereit.`)
  }
  return found
}
