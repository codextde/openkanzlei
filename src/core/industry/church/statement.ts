import { type Cents, sum } from '../../money.ts'

export const assetKinds = { land: 'Grundstücke und Gebäude', shares: 'Beteiligungen', securities: 'Wertpapiere und Fonds', loans: 'Ausleihungen und Forderungen', goods: 'Kunst, Sammlungen und Einrichtung', cash: 'Bankguthaben und Kasse', other: 'Übriges Vermögen' } as const
export type AssetKind = keyof typeof assetKinds
export const assetParts = { grundstock: 'Grundstockvermögen', verbrauch: 'Verbrauchsvermögen', sonstig: 'Sonstiges Vermögen' } as const
export type AssetPart = keyof typeof assetParts

export interface StatementAsset {
  name: string
  kind: AssetKind
  part: AssetPart
  book: Cents
  /** null: not valued, the book value counts. */
  market: Cents | null
}
export interface Statement<T extends StatementAsset> {
  parts: { part: AssetPart; label: string; assets: T[]; book: Cents; market: Cents }[]
  book: Cents
  market: Cents
  debts: Cents
  /** Book values without debts. */
  net: Cents
  withoutMarket: number
}

/** Statement of assets for the foundation authority: by part, with book and market values. */
export function statement<T extends StatementAsset>(assets: T[], debts: Cents): Statement<T> {
  const value = (a: T) => a.market ?? a.book
  const order = Object.keys(assetKinds)
  const parts = (Object.keys(assetParts) as AssetPart[]).flatMap((part) => {
    const mine = assets.filter((a) => a.part === part).toSorted((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name, 'de'))
    return mine.length ? [{ part, label: assetParts[part], assets: mine, book: sum(mine.map((a) => a.book)), market: sum(mine.map(value)) }] : []
  })
  const book = sum(parts.map((p) => p.book))
  return { parts, book, market: sum(parts.map((p) => p.market)), debts, net: book - debts, withoutMarket: assets.filter((a) => a.market === null).length }
}
