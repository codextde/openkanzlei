import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { wageHours } from '~/core/tax/reliefs/research.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Select, Spinner, Table, TextInput } from '../../kit/index.ts'
import { type Data, hoursText, type Person, TwoLine } from './shared.tsx'

/** Only years that cross a change of the law have more than one. */
export function SegmentField({ data, value, onChange }: { data: Data; value: string; onChange: (from: string) => void }) {
  if (data.segments.length < 2) return null
  return <Field label="Zeitraum" hint="Sätze und Höchstbetrag ändern sich im Jahr"><Select value={value} onChange={onChange} options={data.segments.map((s) => ({ value: s.from, label: `${formatDate(s.from)} bis ${formatDate(s.to)}` }))} /></Field>
}

const fullYear = 52
export function PersonDialog({ data, row, onClose }: { data: Data; row: Person | null; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({
    role: row?.role ?? data.role ?? ('wages' as const), name: row?.name ?? '', activity: row?.activity ?? '', segment: row?.segment ?? data.segments.at(-1)!.from, pay: row?.pay ?? 0, social: row?.social ?? 0,
    weekHours: row?.weekHours ?? 40, weekDays: row?.weekDays ?? 5, weeks: row?.weeks ?? fullYear, absent: row?.absent ?? 0, months: row?.months ?? 12, hours: row?.hours ?? {},
  })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.reliefs.saveCost.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const wages = form.role === 'wages'
  const hour = data.segments.find((s) => s.from === form.segment)?.hour ?? 0
  const number = (key: 'weekHours' | 'weekDays' | 'weeks' | 'absent' | 'months') => <NumberInput value={form[key]} onChange={(v) => set({ [key]: v ?? 0 })} />
  return (
    <Dialog open size="lg" onClose={onClose} title={row ? form.name || 'Person' : 'Person hinzufügen'} hint={`Wirtschaftsjahr ${data.period.name}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="research-person" disabled={form.name.trim().length < 2 || form.weekDays < 1} busy={save.isPending}>Speichern</Button></>}>
      <Form id="research-person" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, id: row?.id, fiscalEnd: data.period.end, projectId: null, cost: { kind: 'person', ...form } })}>
        <Fields columns={data.role || data.segments.length > 1 ? 3 : 2}>
          <Field label="Name"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Tätigkeit im Vorhaben"><TextInput value={form.activity} onChange={(activity) => set({ activity })} /></Field>
          {data.role && <Field label="Art"><Select value={form.role} onChange={(role) => set({ role })} options={{ wages: 'Arbeitnehmer', ...(data.role === 'own' ? { own: 'Inhaber, Eigenleistung' } : { partner: 'Mitunternehmer, Vergütung' }) }} /></Field>}
          <SegmentField data={data} value={form.segment} onChange={(segment) => set({ segment })} />
        </Fields>
        {wages ? (
          <>
            <Fields>
              <Field label="Steuerpflichtiger Arbeitslohn" hint="Laut Lohnkonto, für das ganze Wirtschaftsjahr"><MoneyInput value={form.pay} onChange={(pay) => set({ pay: pay ?? 0 })} /></Field>
              <Field label="Arbeitgeberanteile zur Sozialversicherung" hint="Steuerfrei nach § 3 Nr. 62 EStG"><MoneyInput value={form.social} onChange={(social) => set({ social: social ?? 0 })} /></Field>
            </Fields>
            <Fields columns={4}>
              <Field label="Stunden je Woche">{number('weekHours')}</Field>
              <Field label="Arbeitstage je Woche">{number('weekDays')}</Field>
              <Field label="Wochen im Jahr">{number('weeks')}</Field>
              <Field label="Freie und kranke Tage" hint="Urlaub, Feiertage, Krankheit">{number('absent')}</Field>
            </Fields>
            <p className="text-sm text-muted">Maßgebliche Jahresarbeitszeit {hoursText(form.weekDays >= 1 ? wageHours(form) : 0)} Stunden.</p>
          </>
        ) : (
          <Fields>
            {form.role === 'partner' && <Field label="Vereinbarte Vergütung" hint={`Zählt bis ${hour} € je Stunde`}><MoneyInput value={form.pay} onChange={(pay) => set({ pay: pay ?? 0 })} /></Field>}
            <Field label="Monate mit Forschung" hint={`Je Monat zählen höchstens 173,33 Stunden${form.role === 'own' ? `, je Stunde ${hour} €` : ''}`}>{number('months')}</Field>
          </Fields>
        )}
        <Fields>
          {data.projects.map((p) => {
            const recorded = row?.recorded[p.id]
            return (
              <Field key={p.id} label={`Stunden für „${p.title}“`} hint={recorded === undefined ? undefined : 'Aus dem Stundenzettel'}>
                <NumberInput disabled={recorded !== undefined} value={recorded ?? form.hours[p.id] ?? null} onChange={(v) => set({ hours: { ...form.hours, [p.id]: v ?? 0 } })} />
              </Field>
            )
          })}
        </Fields>
      </Form>
    </Dialog>
  )
}

/** Takes people over from the locked pay slips. */
export function WagesDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const [segment, setSegment] = useState(data.segments.at(-1)!.from)
  const [selected, setSelected] = useState(new Set<string | number>())
  const { data: list } = api.reliefs.researchWages.use({ clientId: client.id, fiscalEnd: data.period.end, segment })
  const save = api.reliefs.saveCost.useMutation()
  const known = new Set(data.people.filter((p) => p.segment === segment).map((p) => p.name))
  const take = async () => {
    for (const w of (list ?? []).filter((x) => selected.has(x.employeeId)))
      await save.mutateAsync({ clientId: client.id, fiscalEnd: data.period.end, projectId: null, cost: { kind: 'person', role: 'wages', name: w.name, activity: w.activity, segment, pay: w.pay, social: w.social, weekHours: w.weekHours, weekDays: w.weekDays, weeks: w.weeks, absent: Math.min(366, w.vacation + w.sick), months: 12, hours: {} } })
    onClose()
  }
  return (
    <Dialog open size="lg" onClose={onClose} title="Aus der Lohnabrechnung übernehmen" hint={`Abgeschlossene Abrechnungen im Wirtschaftsjahr ${data.period.name}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!selected.size} busy={save.isPending} onClick={() => void take()}>{selected.size > 1 ? `${selected.size} übernehmen` : 'Übernehmen'}</Button></>}>
      <div className="grid gap-4">
        <SegmentField data={data} value={segment} onChange={(from) => (setSegment(from), setSelected(new Set()))} />
        {list === undefined ? <Spinner /> : !list?.length ? <Empty title="Keine abgeschlossenen Abrechnungen">Tragen Sie die Personen von Hand ein.</Empty> : (
          <Table rows={list} rowKey={(w) => w.employeeId} selection={{ selected, onChange: setSelected, disabled: (w) => known.has(w.name) }} columns={[
            { key: 'name', label: 'Name', render: (w) => <TwoLine title={w.name} note={known.has(w.name) ? 'Schon eingetragen' : w.activity} /> },
            { key: 'pay', label: 'Arbeitslohn', type: 'money' }, { key: 'social', label: 'Arbeitgeberanteile', type: 'money', wide: true },
            { key: 'weekHours', label: 'Woche', type: 'number', wide: true, render: (w) => `${hoursText(w.weekHours)} Std.` },
          ]} />
        )}
        <p className="text-sm text-muted">Urlaub und Krankheit kommen mit. Feiertage ergänzen Sie danach bei jeder Person. {(list ?? []).length > 0 && `Zusammen ${formatEuro((list ?? []).reduce((n, w) => n + w.pay + w.social, 0))}.`}</p>
      </div>
    </Dialog>
  )
}
