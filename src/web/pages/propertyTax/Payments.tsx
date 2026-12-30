import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { type Rhythm, rhythmAllowed, RHYTHMS } from '~/core/tax/property/procedure.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Checkbox, cx, Dialog, Field, Form, NumberInput, Select, Table } from '../../kit/index.ts'
import { PropertyRateHint } from './Municipal.tsx'
import { type Detail, useRights } from './shared.tsx'

/** § 28 GrStG: what is due in the year and what has been paid. */
export function Payments({ data }: { data: Detail }) {
  const client = useClient()
  const { mayWrite } = useRights()
  const { year, tax, rhythm, planned } = data.view
  const target = { clientId: client.id, propertyId: data.property.id }
  const make = api.propertyTax.makeDues.useMutation({ success: ({ count }) => (count === 1 ? 'Ein Termin angelegt' : `${count} Termine angelegt`) })
  const pay = api.propertyTax.payDue.useMutation()
  const change = api.propertyTax.saveRhythm.useMutation()
  const dues = data.dues.filter((d) => d.year === year)
  const rows: Pick<Detail['dues'][number], 'id' | 'due' | 'amount' | 'paidOn'>[] = dues.length ? dues : planned.map((p, i) => ({ id: -1 - i, ...p, paidOn: null }))
  const choices = (Object.keys(RHYTHMS) as Rhythm[]).filter((r) => r === rhythm || rhythmAllowed(r, tax ?? 0)).map((r) => ({ value: r, label: RHYTHMS[r] }))
  return (
    <Card flush title={`Zahlungen ${year}`} actions={mayWrite && tax !== null && <>
      <Select aria-label="Zahlungsweise" className="w-44!" value={rhythm} onChange={(r) => change.mutate({ ...target, year, rhythm: r })} options={choices} />
      {!dues.length && <Button size="sm" busy={make.isPending} onClick={() => make.mutate({ ...target, year })}>Termine anlegen</Button>}
    </>}>
      {rows.length === 0 ? <p className="px-4 pb-4 text-muted">{data.view.assessment ? 'Die Termine entstehen, sobald der Hebesatz eingetragen ist.' : `Für ${year} fällt keine Grundsteuer an.`}</p> : (
        <Table rows={rows} rowKey={(d) => d.id} columns={[
          { key: 'due', label: 'Fällig', type: 'date', render: (d) => <span className={cx(d.id > 0 && !d.paidOn && d.due < today() && 'text-bad')}>{formatDate(d.due)}</span> },
          { key: 'amount', label: 'Betrag', type: 'money', total: true },
          { key: 'paid', label: 'Bezahlt', sortable: false, render: (d) => (d.id < 0 ? <span className="text-faint">Vorschau</span> : <Checkbox checked={d.paidOn !== null} disabled={!mayWrite} onChange={(on) => pay.mutate({ ...target, id: d.id, paidOn: on ? (d.due < today() ? d.due : today()) : null })} label={d.paidOn ? formatDate(d.paidOn) : ''} />) },
        ]} />
      )}
      {rhythm !== 'yearly' && dues.length > 0 && <p className="px-4 py-3 text-sm text-muted">Eine Zahlung am 1. Juli gibt es auf Antrag bis 30. September des Vorjahres ({data.property.state === 'BW' ? '§\u00a052 Abs.\u00a03 LGrStG' : '§\u00a028 Abs.\u00a03 GrStG'}).</p>}
    </Card>
  )
}

/** Municipal rate with its first year. */
export function RateButton({ data }: { data: Detail }) {
  const client = useClient()
  const { mayWrite } = useRights()
  const [open, setOpen] = useState(false)
  const [rate, setRate] = useState<number | null>(data.view.rate)
  const [fromYear, setFromYear] = useState<number | null>(data.view.year)
  const save = api.propertyTax.saveRate.useMutation({ success: 'Hebesatz gespeichert', onSuccess: () => setOpen(false) })
  if (!mayWrite) return null
  return (
    <>
      <Button size="sm" look="quiet" icon={Pencil} aria-label="Hebesatz ändern" onClick={() => (setRate(data.view.rate), setFromYear(data.view.year), setOpen(true))} />
      {open && (
        <Dialog open size="sm" onClose={() => setOpen(false)} title="Hebesatz" hint="Gilt, bis ein neuer eingetragen ist." footer={<><Button onClick={() => setOpen(false)}>Abbrechen</Button><Button look="primary" type="submit" form="rate" disabled={rate === null || !fromYear} busy={save.isPending}>Speichern</Button></>}>
          <Form id="rate" className="grid gap-4" onSubmit={() => rate !== null && fromYear && save.mutate({ clientId: client.id, propertyId: data.property.id, fromYear, rate })}>
            <Field label="Hebesatz in %" hint={<>Manche Gemeinden haben eigene Sätze für Wohnen und Nichtwohnen.{data.view.statement && <PropertyRateHint state={data.property.state} place={data.property.place} year={fromYear ?? data.view.year} kind={data.view.statement.facts.kind} value={rate} onTake={setRate} />}</>}><NumberInput digits={2} value={rate === null ? null : rate / 100} onChange={(n) => setRate(n === null ? null : Math.round(n * 100))} /></Field>
            <Field label="Ab dem Jahr"><NumberInput digits={0} value={fromYear} onChange={setFromYear} /></Field>
          </Form>
        </Dialog>
      )}
    </>
  )
}
