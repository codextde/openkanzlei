import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { type ReserveKind, reserveKindIds, reserveKinds } from '~/core/industry/nonprofit/funds.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { Badge, Button, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, Progress, Segmented, Select, Sheet, Table, TextArea, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'

type Reserve = Out<'industry', 'npFunds'>['reserves'][number]

export function ReserveSheet({ reserve: r, room, onClose }: { reserve: Reserve; room: number | null; onClose: () => void }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const [editing, setEditing] = useState(false)
  const remove = api.industry.npRemoveReserve.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const drop = api.industry.npRemoveMove.useMutation({ success: 'Bewegung gelöscht' })
  const ask = async (id: number, booked: boolean) => (await confirm({ title: 'Bewegung löschen?', text: booked ? 'Die Buchung wird zurückgenommen, eine festgeschriebene storniert.' : undefined, action: 'Löschen', danger: true })) && drop.mutate({ clientId, id })
  return (
    <Sheet
      open title={r.name} hint={`${reserveKinds[r.kind].label}, ${reserveKinds[r.kind].law}`} onClose={onClose}
      footer={mayWrite && <>{!r.moves.length && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate({ clientId, id: r.id })}>Löschen</Button>}<Button onClick={() => setEditing(true)}>Angaben ändern</Button></>}
    >
      <Facts items={[['Stand', <b key="b">{formatEuro(r.amount)}</b>], ['Ziel', r.goal === null ? null : formatEuro(r.goal)], ['Geplant bis', r.until && formatDate(r.until)]]} />
      {r.goal !== null && r.goal > 0 && <div className="mt-2"><Progress value={r.amount / r.goal} tone="good" /></div>}
      {r.reason && <p className="mt-3">{r.reason}</p>}
      {mayWrite && <MoveForm reserve={r} room={room} />}
      <h3 className="font-semibold mt-6 mb-2">Bewegungen</h3>
      <Table
        rows={r.moves} rowKey={(m) => m.id}
        empty={<Empty title="Noch keine Bewegung">Führen Sie der Rücklage den ersten Betrag zu.</Empty>}
        columns={[
          { key: 'date', label: 'Datum', type: 'date', width: 96 },
          { key: 'note', label: 'Bemerkung', render: (m) => <span className="inline-flex flex-wrap items-center gap-2">{m.note ?? (m.amount > 0 ? 'Zuführung' : 'Auflösung')}{m.booked && <Badge tone="good">Gebucht</Badge>}</span> },
          { key: 'amount', label: 'Betrag', type: 'money', render: (m) => <Money cents={m.amount} signed /> },
          ...(mayWrite ? [{ key: 'remove', label: '', width: 44, sortable: false, render: (m: Reserve['moves'][number]) => <Button size="sm" look="quiet" icon={Trash2} aria-label="Bewegung löschen" onClick={() => void ask(m.id, m.booked)} /> }] : []),
        ]}
      />
      {editing && <ReserveDialog reserve={r} onClose={() => setEditing(false)} />}
    </Sheet>
  )
}

function MoveForm({ reserve: r, room }: { reserve: Reserve; room: number | null }) {
  const { clientId } = useRange()
  const { year } = usePeriod()
  const start = { date: year.end as string | null, amount: null as number | null, note: '' }
  const [form, setForm] = useState(start)
  const [up, setUp] = useState(true)
  const [wrong, setWrong] = useState<string | null>(null)
  const add = api.industry.npAddMove.useMutation({ success: 'Eingetragen', onSuccess: () => (setForm(start), setWrong(null)), onError: (e) => (setWrong(e.message), true) })
  const outside = form.date !== null && (form.date < year.start || form.date > year.end)
  return (
    <Form className="mt-5 border-y border-line py-4" onSubmit={() => (form.date && form.amount ? add.mutate({ clientId, reserveId: r.id, date: form.date, amount: up ? form.amount : -form.amount, note: form.note || null }) : setWrong('Geben Sie Datum und Betrag an.'))}>
      <div className="mb-3"><Segmented label="Richtung" value={up ? 'up' : 'down'} onChange={(v) => setUp(v === 'up')} items={[{ value: 'up', label: 'Zuführen' }, { value: 'down', label: 'Auflösen' }]} /></div>
      <Fields>
        <Field label="Datum" hint={outside ? 'Liegt nicht im gewählten Jahr' : undefined}><DateInput reference={year.end} value={form.date} onChange={(date) => setForm({ ...form, date })} /></Field>
        <Field label="Betrag" error={wrong} hint={up && room !== null ? `Dieses Jahr noch bis ${formatEuro(room)}` : up && r.goal !== null && r.goal > r.amount ? `Bis zum Ziel fehlen ${formatEuro(r.goal - r.amount)}` : !up ? `Höchstens ${formatEuro(r.amount)}` : undefined}><MoneyInput value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field>
        <Field label="Bemerkung" className="sm:col-span-2"><TextInput placeholder={up ? 'Beschluss vom' : 'Wofür das Geld verwendet wurde'} value={form.note} onChange={(note) => setForm({ ...form, note })} /></Field>
      </Fields>
      <div className="mt-4 flex justify-end"><Button look="primary" type="submit" busy={add.isPending}>{up ? 'Zuführen' : 'Auflösen'}</Button></div>
    </Form>
  )
}

export function ReserveDialog({ reserve, onClose, onSaved }: { reserve?: Reserve; onClose: () => void; onSaved?: (id: number) => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState({ kind: reserve?.kind ?? ('projekt' as ReserveKind), name: reserve?.name ?? '', reason: reserve?.reason ?? '', goal: reserve?.goal ?? null, until: reserve?.until ?? null })
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.npSaveReserve.useMutation({ success: 'Gespeichert', onSuccess: (r) => (onSaved?.(r.id), onClose()), onError: (e) => (setWrong({ field: e.field, text: e.message }), Boolean(e.field)) })
  const error = (field: string) => (wrong?.field === field ? wrong.text : undefined)
  return (
    <Dialog
      open title={reserve ? 'Rücklage ändern' : 'Rücklage anlegen'} onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="np-reserve" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="np-reserve" onSubmit={() => save.mutate({ clientId, id: reserve?.id, ...form, reason: form.reason || null })}>
        <Fields>
          <Field label="Art" className="sm:col-span-2" hint={reserveKinds[form.kind].hint} error={error('kind')}><Select value={form.kind} disabled={Boolean(reserve?.moves.length)} onChange={(kind) => set({ kind })} options={reserveKindIds.map((value) => ({ value, label: `${reserveKinds[value].label}, ${reserveKinds[value].law}` }))} /></Field>
          <Field label="Bezeichnung" className="sm:col-span-2" error={error('name')}><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Zweck und Zeitplan" className="sm:col-span-2" hint="Beschluss, Vorhaben, Kosten und Zeitpunkt. Steht so im Verzeichnis." error={error('reason')}><TextArea rows={3} value={form.reason} onChange={(reason) => set({ reason })} /></Field>
          <Field label="Zielbetrag"><MoneyInput value={form.goal} onChange={(goal) => set({ goal })} /></Field>
          <Field label="Geplant bis"><DateInput value={form.until} onChange={(until) => set({ until })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
