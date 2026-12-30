import { type Cents, sum } from '../../money.ts'

export interface AnnexAmounts {
  costOpening: Cents
  costAdditions: Cents
  costTransfers: Cents
  costDisposals: Cents
  costClosing: Cents
  depreciationOpening: Cents
  depreciationYear: Cents
  depreciationTransfers: Cents
  writeUps: Cents
  depreciationDisposals: Cents
  depreciationClosing: Cents
  bookValue: Cents
}
/** Columns 2 to 13 of annexes 3a and 3b in their order. */
export const annexColumns: { key: keyof AnnexAmounts; label: string; group: 'cost' | 'depreciation' | 'value' }[] = [
  { key: 'costOpening', label: 'Anfangsstand', group: 'cost' }, { key: 'costAdditions', label: 'Zugang', group: 'cost' }, { key: 'costTransfers', label: 'Umbuchungen', group: 'cost' }, { key: 'costDisposals', label: 'Abgang', group: 'cost' }, { key: 'costClosing', label: 'Endstand', group: 'cost' },
  { key: 'depreciationOpening', label: 'Anfangsstand', group: 'depreciation' }, { key: 'depreciationYear', label: 'Abschreibungen des Geschäftsjahres', group: 'depreciation' }, { key: 'depreciationTransfers', label: 'Umbuchungen', group: 'depreciation' },
  { key: 'writeUps', label: 'Zuschreibungen', group: 'depreciation' }, { key: 'depreciationDisposals', label: 'Entnahme für Abgänge', group: 'depreciation' }, { key: 'depreciationClosing', label: 'Endstand', group: 'depreciation' }, { key: 'bookValue', label: 'Restbuchwert', group: 'value' },
]

export interface AnnexInput {
  /** Row of the balance sheet after annex 1, "a.a2.1". */
  row: string
  name: string
  amounts: AnnexAmounts
}
interface AnnexRow {
  no: string
  label: string
  of: string
  /** "darunter": only a part of the row above. */
  part?: (name: string) => boolean
}
const work = (name: string) => !/Wohnbau/.test(name)
/** Land under buildings (group 010) does not belong to "Betriebsbauten und Außenanlagen". */
const built = (name: string) => work(name) && (!/^Grundst/.test(name) || / und Bauten /.test(name))
const tangible: AnnexRow[] = [
  { no: '1.1.', label: 'Grundstücke und grundstücksgleiche Rechte mit Betriebsbauten, auch auf fremden Grundstücken', of: 'a.a2.1' }, { no: '1.2.', label: 'darunter: Betriebsbauten und Außenanlagen', of: 'a.a2.1', part: built },
  { no: '2.', label: 'Grundstücke und grundstücksgleiche Rechte mit Wohnbauten, auch auf fremden Grundstücken', of: 'a.a2.2' }, { no: '3.', label: 'Grundstücke und grundstücksgleiche Rechte ohne Bauten', of: 'a.a2.3' },
  { no: '4.1.', label: 'Technische Anlagen', of: 'a.a2.4' }, { no: '4.2.', label: 'darunter: in Betriebsbauten und in Außenanlagen', of: 'a.a2.4', part: work },
  { no: '5.1.', label: 'Einrichtungen und Ausstattungen ohne Fahrzeuge', of: 'a.a2.5' }, { no: '5.2.', label: 'darunter: in Betriebsbauten, in Außenanlagen, geringwertige Wirtschaftsgüter und Festwerte', of: 'a.a2.5', part: work },
  { no: '6.', label: 'Fahrzeuge', of: 'a.a2.6' }, { no: '7.1.', label: 'Geleistete Anzahlungen und Anlagen im Bau', of: 'a.a2.7' }, { no: '7.2.', label: 'darunter: für Betriebsbauten', of: 'a.a2.7', part: work },
]
/** § 8 Abs. 1 Satz 4 PBV: the same for intangible and financial assets. */
const others: AnnexRow[] = [{ no: 'I.', label: 'Immaterielle Vermögensgegenstände', of: 'a.a1' }, { no: 'III.', label: 'Finanzanlagen', of: 'a.a3' }]

export interface AnnexLine extends AnnexAmounts {
  no: string
  label: string
  look: 'position' | 'part' | 'sum'
}
const add = (list: AnnexAmounts[]) => Object.fromEntries(annexColumns.map(({ key }) => [key, sum(list.map((a) => a[key]))])) as unknown as AnnexAmounts

/** Annex 3a, and in the same form annex 3b for what was paid with grants. */
export function annex3(input: AnnexInput[]): AnnexLine[] {
  const pick = (r: AnnexRow) => add(input.filter((i) => (i.row === r.of || i.row.startsWith(`${r.of}.`)) && (!r.part || r.part(i.name))).map((i) => i.amounts))
  const lines = tangible.map((r): AnnexLine => ({ no: r.no, label: r.label, look: r.part ? 'part' : 'position', ...pick(r) }))
  const some = (l: AnnexLine) => annexColumns.some(({ key }) => l[key] !== 0)
  return [
    ...lines,
    { no: '', label: 'Summe Sachanlagen', look: 'sum', ...add(lines.filter((l) => l.look === 'position')) },
    { no: '', label: 'darunter: Summe der Positionen 1.2., 4.2., 5.2., 6. und 7.2.', look: 'part', ...add(lines.filter((l) => l.look === 'part' || l.no === '6.')) },
    ...others.map((r): AnnexLine => ({ no: r.no, label: r.label, look: 'position', ...pick(r) })).filter(some),
  ]
}

/** What a grant paid of an asset: its part of the cost, written off in step with the asset. `before` and `through`: dissolved up to the start of the year and up to its end, or the disposal. */
export function grantMovement(g: { amount: Cents; opened: boolean; gone: boolean; before: Cents; through: Cents; from: { row: string; name: string }; to: { row: string; name: string } }): AnnexInput[] {
  const same = g.from.row === g.to.row && g.from.name === g.to.name
  const zero: AnnexAmounts = { costOpening: 0, costAdditions: 0, costTransfers: 0, costDisposals: 0, costClosing: 0, depreciationOpening: 0, depreciationYear: 0, depreciationTransfers: 0, writeUps: 0, depreciationDisposals: 0, depreciationClosing: 0, bookValue: 0 }
  const change = g.through - g.before
  const start = { ...zero, costOpening: g.opened ? g.amount : 0, costAdditions: g.opened ? 0 : g.amount, depreciationOpening: g.before }
  const end = { ...zero, depreciationYear: Math.max(0, change), writeUps: Math.max(0, -change), costDisposals: g.gone ? g.amount : 0, depreciationDisposals: g.gone ? g.through : 0 }
  const close = (a: AnnexAmounts): AnnexAmounts => {
    const costClosing = a.costOpening + a.costAdditions + a.costTransfers - a.costDisposals
    const depreciationClosing = a.depreciationOpening + a.depreciationYear + a.depreciationTransfers - a.writeUps - a.depreciationDisposals
    return { ...a, costClosing, depreciationClosing, bookValue: costClosing - depreciationClosing }
  }
  if (same) return [{ ...g.to, amounts: close(add([start, end])) }]
  return [{ ...g.from, amounts: close({ ...start, costTransfers: -g.amount, depreciationTransfers: -g.before }) }, { ...g.to, amounts: close({ ...end, costTransfers: g.amount, depreciationTransfers: g.before }) }]
}
