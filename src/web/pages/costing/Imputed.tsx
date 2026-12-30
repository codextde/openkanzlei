import { useState } from 'react'
import { Plus, Scale } from 'lucide-react'
import { imputedKinds, type ImputedKind, imputedPerYear } from '~/core/costing/imputed.ts'
import { formatMonth } from '~/core/dates.ts'
import { formatCents, formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, CostInput, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Select, Switch, Table, TextInput } from '../../kit/index.ts'
import { useRange } from './shared.tsx'

type Row = Out<'costing', 'imputed'>['rows'][number]
const baseLabel: Record<ImputedKind, string> = { depreciation: 'Wiederbeschaffungswert', interest: 'Betriebsnotwendiges Kapital', salary: 'Unternehmerlohn im Jahr', rent: 'Miete im Jahr', risk: 'Bezugsgröße im Jahr' }

export function Imputed() {
  const { clientId, fiscalYearId } = useRange()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const { data } = api.costing.imputed.use({ clientId, fiscalYearId })
  const post = api.costing.postImputed.useMutation({ success: (r) => (r.entries ? `${r.entries} Buchungen über ${formatEuro(r.amount)}` : 'Alles war schon gebucht') })
  const undo = api.costing.undoImputed.useMutation({ success: (r) => `${r.entries} Buchungen zurückgenommen` })
  const [from, to] = [period.from.slice(0, 7), period.to.slice(0, 7)]
  const booked = data?.months.filter((m) => m.month >= from && m.month <= to) ?? []
  return (
    <>
      <Callout>Kalkulatorische Kosten werden im eigenen Buch „kalkulatorisch“ gebucht. Handels- und Steuerbilanz ändern sich dadurch nicht. Kalkulatorische Abschreibungen ersetzen in der Kostenrechnung die gebuchten.</Callout>
      <Card
        flush title="Kalkulatorische Kosten"
        actions={mayWrite && (
          <>
            {booked.length > 0 && <Button busy={undo.isPending} onClick={async () => (await confirm({ title: `${period.label} zurücknehmen?`, text: 'Offene Buchungen werden gelöscht, festgeschriebene storniert.', action: 'Zurücknehmen' })) && undo.mutate({ clientId, from, to })}>Zurücknehmen</Button>}
            <Button disabled={!data?.rows.some((r) => r.active)} busy={post.isPending} onClick={() => post.mutate({ clientId, from, to })}>{period.label} buchen</Button>
            <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Anlegen</Button>
          </>
        )}
      >
        <Table<Row>
          rows={data?.rows} rowKey={(r) => r.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={Scale} title="Noch nichts angelegt">Zum Beispiel die Abschreibung vom Wiederbeschaffungswert, Zinsen auf das eigene Kapital oder ein Unternehmerlohn.</Empty>}
          columns={[
            { key: 'kind', label: 'Art', value: (r) => imputedKinds[r.kind], render: (r) => <span className="inline-flex gap-2 items-center">{imputedKinds[r.kind]}{!r.active && <Badge>Beendet</Badge>}</span> },
            { key: 'name', label: 'Bezeichnung' },
            { key: 'cost1', label: 'Kostenstelle', wide: true },
            { key: 'base', label: 'Bezugsgröße', type: 'money', wide: true },
            { key: 'how', label: 'Berechnung', wide: true, value: (r) => (r.kind === 'depreciation' ? `${r.years} Jahre` : r.rate ? `${r.rate.toLocaleString('de-DE')} %` : 'fest') },
            { key: 'perYear', label: 'Im Jahr', type: 'money', total: true },
            { key: 'month', label: 'Im Monat', type: 'money', value: (r) => Math.round(r.perYear / 12), total: true },
          ]}
        />
      </Card>
      {data && data.months.length > 0 && <p className="text-muted">Gebucht für {data.months.length === 1 ? formatMonth(data.months[0]!.month) : `${formatMonth(data.months[0]!.month)} bis ${formatMonth(data.months.at(-1)!.month)}`}, zusammen {formatCents(sum(data.months.map((m) => m.amount)))} Euro.</p>}
      {editing && <ImputedForm row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function ImputedForm({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const { clientId, fiscalYearId } = useRange()
  const period = usePeriod()
  const [form, setForm] = useState(() => (row ? { ...row, active: Boolean(row.active), base: row.base as number | null } : { kind: 'depreciation' as ImputedKind, name: '', base: null as number | null, rate: 5 as number | null, years: 8 as number | null, cost1: null as string | null, start: period.year.start.slice(0, 7), end: null as string | null, active: true }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const capital = api.costing.capitalInUse.use(form.kind === 'interest' && { clientId, fiscalYearId })
  const save = api.costing.saveImputed.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.costing.removeImputed.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const months = [...new Set([...period.months, form.start, ...(form.end ? [form.end] : [])])].sort().map((m) => ({ value: m, label: formatMonth(m) }))
  const perYear = imputedPerYear({ kind: form.kind, base: form.base ?? 0, rate: form.rate, years: form.years })
  return (
    <Dialog
      open title={row ? 'Kalkulatorische Kosten ändern' : 'Kalkulatorische Kosten anlegen'} onClose={onClose}
      footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ clientId, id: row.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="imputed" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="imputed" onSubmit={() => save.mutate({ clientId, id: row?.id, kind: form.kind, name: form.name, base: form.base ?? 0, rate: form.rate, years: form.years, cost1: form.cost1 || null, start: form.start, end: form.end || null, active: form.active })}>
        <Fields>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={imputedKinds} /></Field>
          <Field label="Bezeichnung"><TextInput value={form.name} onChange={(name) => set({ name })} autoFocus /></Field>
          <Field label={baseLabel[form.kind]} hint={form.kind === 'interest' && capital.data ? <button type="button" className="text-accent" onClick={() => set({ base: capital.data.capital })}>Aus der Bilanz: {formatEuro(capital.data.capital)} übernehmen</button> : undefined}><MoneyInput value={form.base} onChange={(base) => set({ base })} /></Field>
          {form.kind === 'depreciation' && <Field label="Nutzungsdauer in Jahren"><NumberInput value={form.years} onChange={(years) => set({ years })} /></Field>}
          {(form.kind === 'interest' || form.kind === 'risk') && <Field label="Satz in Prozent"><NumberInput value={form.rate} onChange={(rate) => set({ rate })} /></Field>}
          <Field label="Kostenstelle"><CostInput dimension={1} value={form.cost1} onChange={(cost1) => set({ cost1 })} /></Field>
          <Field label="Ab"><Select value={form.start} onChange={(start) => set({ start })} options={months} /></Field>
          <Field label="Bis"><Select value={form.end} onChange={(end) => set({ end })} options={months} empty="offen" /></Field>
        </Fields>
        <div className="mt-3"><Switch checked={form.active} onChange={(active) => set({ active })} label="Wird gebucht" /></div>
        <p className="mt-3 text-muted">{formatEuro(perYear)} im Jahr, {formatEuro(Math.round(perYear / 12))} im Monat.</p>
      </Form>
    </Dialog>
  )
}
