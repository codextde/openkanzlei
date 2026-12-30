import { Card, cx, Table } from '../../kit/index.ts'
import { Whole } from '../costing/shared.tsx'

export interface ShownRow {
  nr: string
  label: string
  kind: 'in' | 'out' | 'sum'
  values: number[]
}
/** Statement with fixed rows and one column per year, in whole euros. `strong` is the column that counts, `narrow` what a phone keeps, `hide` what only the file shows. */
export function StatementTable({ heads, rows, notes = [], strong, narrow, hide = [], onRow }: { heads: string[]; rows: ShownRow[]; notes?: ShownRow[]; strong: number; narrow: number[]; hide?: number[]; onRow?: (row: ShownRow) => void }) {
  const shown = [...rows, ...notes]
  return (
    <Card flush className="overflow-hidden">
      <Table<ShownRow>
        rows={shown} rowKey={(r) => r.nr} onRow={onRow} rowClass={(r) => (r.kind === 'sum' ? 'font-semibold [&>td]:bg-sunken' : undefined)}
        columns={[
          { key: 'nr', label: 'Nr.', width: 50, sortable: false, wide: true, className: 'text-muted' },
          { key: 'label', label: 'In Euro', sortable: false, render: (r) => <span className="block py-1">{r.label}</span> },
          ...heads.flatMap((head, k) => (hide.includes(k) ? [] : [{ key: `v${k}`, label: head, type: 'number' as const, sortable: false, wide: !narrow.includes(k), render: (r: ShownRow) => <span className={cx(k === strong && 'text-text', k !== strong && r.kind !== 'sum' && 'text-muted')}><Whole cents={r.values[k]} signed={r.kind === 'sum' && head !== 'Abweichung'} /></span> }])),
        ]}
      />
    </Card>
  )
}
