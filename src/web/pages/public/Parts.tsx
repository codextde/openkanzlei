import { FolderTree } from 'lucide-react'
import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Card, Empty, Sheet, Spinner, Table } from '../../kit/index.ts'
import { Whole } from '../costing/shared.tsx'
import { reportHeads } from './Report.tsx'
import { Export, type TownScope } from './shared.tsx'
import { StatementTable } from './StatementTable.tsx'

type Part = Out<'public', 'parts'>[number]
/** Teilrechnungen: every product with its own result, which add up to the whole. */
export function Parts({ clientId, year, to }: TownScope) {
  const { data } = api.public.parts.use({ clientId, year, to })
  const [part, setPart] = useState<Part | null>(null)
  const sum = (key: 'income' | 'expenses' | 'result' | 'plan' | 'difference') => <Whole cents={(data ?? []).reduce((n, p) => n + p[key], 0)} />
  const column = (key: 'income' | 'expenses' | 'result' | 'plan' | 'difference', label: string, wide = false) => ({ key, label, type: 'number' as const, wide, total: sum(key), render: (p: Part) => <Whole cents={p[key]} signed={key === 'result' || key === 'difference'} /> })
  return (
    <>
      <Card flush>
        <Table<Part>
          rows={data} rowKey={(p) => p.nr} onRow={setPart} height={640}
          columns={[{ key: 'nr', label: 'Produkt', render: (p) => <span><span className="tabular-nums text-muted mr-2">{p.nr}</span>{p.name}</span> }, column('income', 'Erträge', true), column('expenses', 'Aufwendungen', true), column('result', 'Ergebnis'), column('plan', 'Ansatz', true), column('difference', 'Abweichung', true)]}
          empty={<Empty icon={FolderTree} title="Noch keine Zahlen">Jede Buchung auf Aufwand und Ertrag trägt ein Produkt. Daraus entstehen die Teilrechnungen.</Empty>}
        />
      </Card>
      {part && <PartSheet clientId={clientId} year={year} to={to} part={part} onClose={() => setPart(null)} />}
    </>
  )
}

function PartSheet({ clientId, year, to, part, onClose }: { clientId: number; year: number; to: string; part: Part; onClose: () => void }) {
  const { data } = api.public.report.use({ clientId, year, kind: 'result', product: part.nr, to })
  const kept = (rows: NonNullable<typeof data>['rows']) => rows.filter((r) => r.kind === 'sum' || r.values.some(Boolean))
  return (
    <Sheet open size="lg" title={part.name} hint={`Teilergebnisrechnung ${part.nr}`} onClose={onClose} footer={<Export kind="result" params={{ product: part.nr, to }} />}>
      {data ? <StatementTable heads={reportHeads(year)} rows={kept(data.rows)} notes={kept(data.notes)} strong={3} narrow={[3]} hide={[2, 5]} /> : <Spinner />}
    </Sheet>
  )
}
