import { useState } from 'react'
import { ArrowLeftRight, Plus } from 'lucide-react'
import { shiftGain } from '~/core/industry/church/shifts.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Money, MoneyInput, Spinner, Stat, Stats, Table, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'

type Row = Out<'industry', 'churchShifts'>['rows'][number]
type Draft = Pick<Row, 'date' | 'name' | 'book' | 'proceeds' | 'costs' | 'note'> & { id?: number }

export function Shifts() {
  const { clientId, fiscalYearId, from } = useRange()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.churchShifts.use({ clientId, fiscalYearId })
  const [editing, setEditing] = useState<Draft | null>(null)
  const book = api.industry.churchBookShifts.useMutation({ success: 'Eingestellt' })
  const undo = api.industry.churchUnbookShifts.useMutation({ success: 'Zurückgenommen' })
  if (!data) return <Spinner />
  const add = <Button icon={Plus} look={data.net !== 0 && !data.booked ? 'plain' : 'primary'} onClick={() => setEditing({ date: from, name: '', book: 0, proceeds: 0, costs: 0, note: null })}>Umschichtung erfassen</Button>
  return (
    <>
      {data.net !== data.ledger && <Callout tone="warn" title="Verzeichnis und Konten verschieden">Im Verzeichnis stehen für {year.name} {formatEuro(data.net)}, auf den Konten für Umschichtungsergebnisse {formatEuro(data.ledger)}.</Callout>}
      <Stats>
        <Stat label={`Ergebnis ${year.name}`} value={formatEuro(data.net)} tone={data.net !== 0 && !data.booked ? 'warn' : 'plain'} delta={data.net === 0 ? undefined : data.booked ? 'In das Eigenkapital eingestellt' : 'Noch nicht eingestellt'} />
        <Stat label="Umschichtungsergebnisse laut Bilanz" value={formatEuro(data.reserve)} />
        <Stat label="Für den Zweck verwendbar" value={data.usable === null ? 'Offen' : formatEuro(data.usable)} delta={data.shiftsExcluded ? 'Die Satzung schließt es aus' : data.usable === null ? 'Preisindex fehlt' : 'Soweit das Grundstockvermögen erhalten bleibt'} />
      </Stats>
      <Card
        flush title="Verzeichnis der Umschichtungen"
        actions={mayWrite && data.rows.length > 0 && (
          <>
            {data.booked ? <Button size="sm" busy={undo.isPending} onClick={() => undo.mutate({ clientId, fiscalYearId })}>Einstellung zurücknehmen</Button> : data.net !== 0 && <Button look="primary" busy={book.isPending} onClick={() => book.mutate({ clientId, fiscalYearId })}>Ergebnis {year.name} einstellen</Button>}
            {add}
          </>
        )}
      >
        <Table<Row>
          rows={data.rows} rowKey={(r) => r.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={ArrowLeftRight} title="Noch keine Umschichtungen" action={mayWrite && add}>Wird Grundstockvermögen verkauft und neu angelegt, gehört Gewinn oder Verlust nicht zu den laufenden Erträgen. Hier entsteht der Nachweis.</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 100 },
            { key: 'name', label: 'Vermögensgegenstand' },
            { key: 'book', label: 'Buchwert', type: 'money', wide: true },
            { key: 'proceeds', label: 'Erlös', type: 'money', wide: true },
            { key: 'costs', label: 'Kosten', type: 'money', wide: true },
            { key: 'gain', label: 'Ergebnis', type: 'money', render: (r) => <Money cents={r.gain} signed /> },
          ]}
        />
      </Card>
      {data.years.length > 1 && (
        <Card flush title="Je Jahr">
          <Table
            rows={data.years.toReversed()} rowKey={(y) => y.year}
            columns={[{ key: 'year', label: 'Jahr' }, { key: 'gains', label: 'Gewinne', type: 'money', wide: true }, { key: 'losses', label: 'Verluste', type: 'money', wide: true }, { key: 'net', label: 'Ergebnis', type: 'money', render: (y) => <Money cents={y.net} signed /> }, { key: 'balance', label: 'Stand', type: 'money' }]}
          />
        </Card>
      )}
      {editing && <ShiftDialog draft={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function ShiftDialog({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState(draft)
  const set = (change: Partial<Draft>) => setForm({ ...form, ...change })
  const save = api.industry.churchSaveShift.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.industry.churchRemoveShift.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const gain = shiftGain(form)
  return (
    <Dialog
      open title={draft.id ? 'Umschichtung ändern' : 'Umschichtung erfassen'} onClose={onClose}
      footer={
        <>
          {draft.id && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Umschichtung löschen?', action: 'Löschen', danger: true })) && remove.mutate({ clientId, id: draft.id! })}>Löschen</Button>}
          <Button onClick={onClose}>Abbrechen</Button>
          <Button look="primary" type="submit" form="church-shift" busy={save.isPending}>Speichern</Button>
        </>
      }
    >
      <Form id="church-shift" onSubmit={() => save.mutate({ clientId, id: draft.id, date: form.date, name: form.name, book: form.book, proceeds: form.proceeds, costs: form.costs, note: form.note || null })}>
        <Fields>
          <Field label="Vermögensgegenstand" className="sm:col-span-2"><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Datum"><DateInput value={form.date} onChange={(date) => date && set({ date })} /></Field>
          <Field label="Buchwert"><MoneyInput value={form.book || null} onChange={(n) => set({ book: n ?? 0 })} /></Field>
          <Field label="Erlös"><MoneyInput value={form.proceeds || null} onChange={(n) => set({ proceeds: n ?? 0 })} /></Field>
          <Field label="Kosten des Verkaufs"><MoneyInput value={form.costs || null} onChange={(n) => set({ costs: n ?? 0 })} /></Field>
        </Fields>
      </Form>
      {(form.book > 0 || form.proceeds > 0) && <p className="mt-4 flex items-center gap-2">Ergebnis <b>{formatEuro(gain)}</b> <Badge tone={gain < 0 ? 'bad' : 'good'}>{gain < 0 ? 'Verlust' : 'Gewinn'}</Badge></p>}
    </Dialog>
  )
}
