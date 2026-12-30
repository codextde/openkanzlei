import { useState } from 'react'
import { formatMonth } from '~/core/dates.ts'
import { grades } from '~/core/industry/health/care.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { Button, Card, Chart, Dialog, Field, Fields, Form, NumberInput, Spinner, Table } from '../../../kit/index.ts'
import { percent, useRange } from '../../costing/shared.tsx'

type Month = Out<'industry', 'healthDays'>[number]

export function Days() {
  const { clientId, fiscalYearId } = useRange()
  const { months } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.healthDays.use({ clientId, fiscalYearId })
  const [editing, setEditing] = useState<Month | null>(null)
  if (!data) return <Spinner />
  const saved = data.filter((m) => m.saved)
  return (
    <>
      {saved.length > 1 && <Card title="Belegung in Prozent"><Chart kind="line" height={180} labels={months.map((m) => formatMonth(m).slice(0, 3))} series={[{ label: 'Belegung', values: data.map((m) => (m.saved ? m.rate : null)) }]} format={(n) => `${n.toLocaleString('de-DE')} %`} /></Card>}
      <Card flush title="Belegungstage je Monat">
        <Table<Month>
          rows={data} rowKey={(m) => m.month} onRow={mayWrite ? setEditing : undefined}
          columns={[
            { key: 'month', label: 'Monat', sortable: false, render: (m) => formatMonth(m.month) },
            { key: 'places', label: 'Plätze', type: 'number', sortable: false, wide: true },
            ...grades.map((g, i) => ({ key: `g${g}`, label: `Pflegegrad ${g}`, type: 'number' as const, wide: true, sortable: false, render: (m: Month) => (m.saved ? m.days[i]!.toLocaleString('de-DE') : <span className="text-faint">–</span>) })),
            { key: 'sum', label: 'Tage', type: 'number', sortable: false, render: (m) => (m.saved ? m.days.reduce((a, b) => a + b, 0).toLocaleString('de-DE') : '–') },
            { key: 'rate', label: 'Belegung', type: 'number', sortable: false, render: (m) => (m.saved ? percent(m.rate) : <span className="text-faint">Offen</span>) },
          ]}
        />
      </Card>
      {editing && <MonthDialog month={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function MonthDialog({ month, onClose }: { month: Month; onClose: () => void }) {
  const { clientId } = useRange()
  const [places, setPlaces] = useState(month.places)
  const [days, setDays] = useState(month.days)
  const [wrong, setWrong] = useState<string | null>(null)
  const save = api.industry.healthSaveDays.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setWrong(e.message), e.field === 'days') })
  return (
    <Dialog
      open title={`Belegung ${formatMonth(month.month)}`} hint="Belegte Tage je Pflegegrad, aus der Abrechnung mit den Kassen und Bewohnern." onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="health-days" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="health-days" onSubmit={() => save.mutate({ clientId, month: month.month, places, days })}>
        <Fields columns={3}>
          <Field label="Plätze"><NumberInput autoFocus digits={0} value={places} onChange={(n) => setPlaces(n ?? 0)} /></Field>
          {grades.map((g, i) => <Field key={g} label={`Pflegegrad ${g}`}><NumberInput digits={0} value={days[i]} onChange={(n) => setDays(days.map((d, k) => (k === i ? (n ?? 0) : d)))} /></Field>)}
        </Fields>
        {wrong && <p className="text-sm text-bad mt-3">{wrong}</p>}
      </Form>
    </Dialog>
  )
}
