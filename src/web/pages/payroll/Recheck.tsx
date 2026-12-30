import { useState } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { monthNames } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Empty, Field, Money, Select, Spinner, Table } from '../../kit/index.ts'
import { plural } from './parts.tsx'

/** What the program calculates differently today for closed months; the chosen people are corrected with the next run. */
export function RecheckDialog({ last, onClose }: { last: string; onClose: () => void }) {
  const client = useClient()
  const [year, setYear] = useState(last.slice(0, 4))
  const from = `${year}-01`
  const { data } = api.payroll.recheck.use({ clientId: client.id, from })
  const [left, setLeft] = useState<Set<string | number>>(new Set())
  const save = api.payroll.finishRecheck.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const people = data?.people ?? []
  const chosen = people.map((p) => p.employeeId).filter((id) => !left.has(id))
  const years = Array.from({ length: Number(last.slice(0, 4)) - Number((data?.first ?? last).slice(0, 4)) + 1 }, (_, i) => String(Number(last.slice(0, 4)) - i))
  const finish = (employeeIds: number[]) => save.mutate({ clientId: client.id, from, employeeIds })
  const sum = (p: (typeof people)[number], key: 'tax' | 'social' | 'payout' | 'cost') => p.months.reduce((n, m) => n + m[key], 0)
  const money = (key: 'tax' | 'social' | 'payout' | 'cost', label: string, wide = false) => ({ key, label, type: 'money' as const, wide, value: (p: (typeof people)[number]) => sum(p, key), render: (p: (typeof people)[number]) => <Money cents={sum(p, key)} /> })
  return (
    <Dialog open size="lg" onClose={onClose} title="Festgeschriebene Monate prüfen" hint="Vergleicht die festgeschriebenen Monate mit dem, was das Programm heute rechnet"
      footer={people.length === 0 ? <Button look="primary" busy={save.isPending} disabled={!data} onClick={() => finish([])}>Fertig</Button> : <><Button busy={save.isPending && !chosen.length} onClick={() => finish([])}>Alles so lassen</Button><Button look="primary" busy={save.isPending} disabled={!chosen.length} onClick={() => finish(chosen)}>{plural(chosen.length, 'Person nachrechnen', 'Personen nachrechnen')}</Button></>}>
      <div className="flex flex-col gap-4">
        {years.length > 1 && <Field label="Ab Januar" className="w-40"><Select value={year} onChange={(v) => { setYear(v); setLeft(new Set()) }} options={years.map((y) => ({ value: y, label: y }))} /></Field>}
        {!data ? <Spinner /> : people.length === 0 ? <Empty icon={CheckCircle2} title="Keine Unterschiede">Alle festgeschriebenen Monate kommen heute gleich heraus.</Empty> : (
          <>
            <p className="text-muted">Entweder rechnet das Programm inzwischen anders, oder Sie haben seitdem Einstellungen geändert. Die Differenz der gewählten Personen steht dann in der nächsten Abrechnung. Dort prüfen Sie sie und geben sie frei.</p>
            <Table rows={people} rowKey={(p) => p.employeeId} selection={{ selected: new Set(chosen), onChange: (s) => setLeft(new Set(people.map((p) => p.employeeId).filter((id) => !s.has(id)))) }} columns={[
              { key: 'name', label: 'Mitarbeiter', render: (p) => <><div>{p.name}</div><div className="text-sm text-muted">{p.months.map((m) => `${monthNames[Number(m.month.slice(5)) - 1]}${years.length > 1 ? ` ${m.month.slice(0, 4)}` : ''}`).join(', ')}</div></> },
              money('tax', 'Steuern', true), money('social', 'Sozialvers.', true), money('payout', 'Auszahlung'), money('cost', 'Kosten', true),
            ]} />
          </>
        )}
      </div>
    </Dialog>
  )
}
