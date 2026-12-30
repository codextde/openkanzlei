import { useState } from 'react'
import { HandHelping, Plus, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, cx, DateInput, Details, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, Progress, Select, Sheet, Spacer, Spinner, Stat, Stats, Table, TextInput, Toolbar } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import { Tools } from './shared.tsx'

type Data = Out<'industry', 'npHelpers'>
type Row = Data['rows'][number]
type Open = Data['unregistered'][number]
const kinds = { trainer: 'Übungsleiterpauschale', office: 'Ehrenamtspauschale' }
const laws = { trainer: '§ 3 Nr. 26 EStG', office: '§ 3 Nr. 26a EStG' }
const examples = { trainer: 'Übungsleiter, Ausbilder, Erzieher, Betreuer, Künstler oder Pflege, nebenberuflich', office: 'Jede andere nebenberufliche Tätigkeit im ideellen Bereich oder Zweckbetrieb, zum Beispiel Vorstand, Kasse oder Platzwart' }

/** Who gets a tax-free allowance, and how much of it is left. */
export default function Helpers() {
  const { clientId } = useRange()
  const { year: period } = usePeriod()
  const year = Number(period.end.slice(0, 4))
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.npHelpers.use({ clientId, year })
  const take = api.industry.npTakeAllowances.useMutation({ success: (r) => (r.count === 1 ? 'Eine Vergütung zugeordnet' : `${r.count} Vergütungen zugeordnet`) })
  const [shown, setShown] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  if (!data) return <Spinner />
  const { rows, limit } = data
  const person = rows.find((r) => r.id === shown)
  const paid = (kind: Row['kind']) => sum(rows.filter((r) => r.kind === kind).map((r) => r.amount))
  const count = (kind: Row['kind']) => rows.filter((r) => r.kind === kind).length
  const over = sum(rows.map((r) => Math.max(0, -r.left)))
  const undeclared = rows.filter((r) => r.amount > 0 && !r.declaredOn).length
  const known = data.unregistered.filter((u) => u.helperId !== null).length
  const assign = (u: Open) => <Assign entry={u} people={rows.filter((r) => r.kind === u.kind)} />
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Person anlegen</Button>
  return (
    <>
      <Toolbar><p className="text-muted">Kalenderjahr {year}</p><Spacer /><Tools report="ehrenamt" />{add}</Toolbar>
      {data.both.length > 0 && <Callout tone="bad" title="Beide Pauschalen für dieselbe Tätigkeit">{rows.filter((r) => data.both.includes(r.id) && r.kind === 'office').map((r) => `${r.name}, ${r.activity}`).join('. ')}. Für eine Tätigkeit gibt es nur eine der beiden (§ 3 Nr. 26a Satz 2 EStG).</Callout>}
      <Stats>
        <Stat label={`Übungsleiter, je ${formatEuro(limit.trainer)}`} value={formatEuro(paid('trainer'))} delta={`${count('trainer')} Personen`} />
        <Stat label={`Ehrenamt, je ${formatEuro(limit.office)}`} value={formatEuro(paid('office'))} delta={`${count('office')} Personen`} />
        <Stat label="Über dem Freibetrag" value={formatEuro(over)} delta={over ? 'Arbeitslohn oder Einkünfte' : 'Alles steuerfrei'} tone={over ? 'bad' : 'good'} />
        <Stat label="Erklärung fehlt" value={undeclared} delta="von Personen mit Zahlungen" tone={undeclared ? 'warn' : 'plain'} />
      </Stats>
      {data.unregistered.length > 0 && (
        <Card flush title="Gebucht, aber noch keiner Person zugeordnet" actions={mayWrite && known > 1 && <Button size="sm" busy={take.isPending} onClick={() => take.mutate({ clientId, year })}>{`${known} nach dem Namen zuordnen`}</Button>}>
          <Table<Open>
            rows={data.unregistered} rowKey={(u) => `${u.id}:${u.account}`} height={320}
            columns={[
              { key: 'date', label: 'Datum', type: 'date', width: 96, wide: true }, { key: 'text', label: 'Text', render: (u) => <span className="block py-1">{u.text}<span className="block text-sm text-muted">{kinds[u.kind as Row['kind']]}</span>{mayWrite && <span className="md:hidden block">{assign(u)}</span>}</span> },
              { key: 'amount', label: 'Betrag', type: 'money' },
              ...(mayWrite ? [{ key: 'person', label: 'Person', sortable: false, width: 330, wide: true, render: assign }] : []),
            ]}
          />
        </Card>
      )}
      <Card flush title="Personen">
        <Table<Row>
          rows={rows} rowKey={(r) => r.id} onRow={(r) => setShown(r.id)}
          empty={<Empty icon={HandHelping} title="Noch niemand erfasst" action={add}>Tragen Sie ein, wer eine Vergütung im Rahmen der Freibeträge bekommt. Das Programm rechnet mit, wie viel im Jahr noch steuerfrei ist.</Empty>}
          columns={[
            { key: 'name', label: 'Name', render: (r) => <span className="block py-1.5">{r.name}<span className="block text-sm text-muted">{r.activity}</span></span> },
            { key: 'kind', label: 'Freibetrag', wide: true, value: (r) => kinds[r.kind] },
            { key: 'declaredOn', label: 'Erklärung', type: 'date', wide: true, render: (r) => (r.declaredOn ? formatDate(r.declaredOn) : <Badge tone={r.amount ? 'warn' : 'plain'}>Fehlt</Badge>) },
            { key: 'elsewhere', label: 'Woanders genutzt', type: 'money', wide: true, render: (r) => <Money cents={r.elsewhere} blankZero /> },
            { key: 'amount', label: 'Gezahlt', type: 'money' },
            { key: 'left', label: 'Noch frei', type: 'money', render: (r) => <span className="inline-block w-24 text-right"><Money cents={r.left} signed /><span className="block mt-1"><Progress value={(r.amount + r.elsewhere) / r.limit} tone={r.left < 0 || r.left < r.limit * 0.1 ? 'warn' : 'good'} /></span></span> },
          ]}
        />
      </Card>
      <p className="text-sm text-muted">Der Freibetrag gilt je Person und Kalenderjahr über alle Vereine zusammen. Lassen Sie sich deshalb jedes Jahr schriftlich bestätigen, wie viel davon bei Ihnen gilt. Mehr zahlt der Verein als Lohn über die <a className="text-accent" href={`/m/${clientId}/lohn`}>Lohnabrechnung</a> oder auf Rechnung.</p>
      {person && <PersonSheet row={person} year={year} onClose={() => setShown(null)} />}
      {adding && <PersonDialog year={year} onClose={() => setAdding(false)} />}
    </>
  )
}

function Assign({ entry: u, people }: { entry: Open; people: Row[] }) {
  const { clientId } = useRange()
  const [chosen, setChosen] = useState<number | null>(u.helperId)
  const add = api.industry.npAddAllowance.useMutation({ success: 'Zugeordnet' })
  if (!people.length) return <span className="text-muted">Legen Sie zuerst die Person an</span>
  return (
    <span className="flex flex-wrap items-center gap-2 py-1.5">
      <Select className="w-auto! flex-1 max-w-52" aria-label={`Person für ${u.text ?? 'die Buchung'}`} value={chosen} onChange={setChosen} options={people.map((p) => ({ value: p.id, label: p.name }))} />
      <Button size="sm" disabled={!chosen} busy={add.isPending} onClick={() => chosen && add.mutate({ clientId, helperId: chosen, date: u.date, amount: u.amount, entryId: u.id })}>Zuordnen</Button>
    </span>
  )
}

function PersonSheet({ row: r, year, onClose }: { row: Row; year: number; onClose: () => void }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const start = { date: (String(year) === today().slice(0, 4) ? today() : `${year}-12-31`) as string | null, amount: null as number | null }
  const [form, setForm] = useState(start)
  const [editing, setEditing] = useState(false)
  const add = api.industry.npAddAllowance.useMutation({ success: 'Eingetragen', onSuccess: () => setForm(start) })
  const drop = api.industry.npRemoveAllowance.useMutation({ success: 'Zuordnung entfernt' })
  return (
    <Sheet open title={r.name} hint={`${r.activity}, ${kinds[r.kind]} (${laws[r.kind]})`} onClose={onClose} footer={mayWrite && <Button onClick={() => setEditing(true)}>Angaben ändern</Button>}>
      <Facts items={[[`Freibetrag ${year}`, formatEuro(r.limit)], ['Bei anderen genutzt', r.elsewhere ? formatEuro(-r.elsewhere) : null], ['Hier gezahlt', formatEuro(-r.amount)], [<b key="l">{r.left < 0 ? 'Über dem Freibetrag' : 'Noch frei'}</b>, <b key="v" className={cx(r.left < 0 && 'text-bad')}>{formatEuro(Math.abs(r.left))}</b>], ['Erklärung vom', r.declaredOn ? formatDate(r.declaredOn) : 'Fehlt noch'], ['Bemerkung', r.note]]} />
      <h3 className="font-semibold mt-6 mb-2">Zahlungen {year}</h3>
      <Table
        rows={r.payments} rowKey={(p) => p.id}
        empty={<Empty title="Noch keine Zahlung">Gebuchte Vergütungen ordnen Sie in der Liste „Gebucht, aber noch keiner Person zugeordnet“ zu.</Empty>}
        columns={[
          { key: 'date', label: 'Datum', type: 'date' }, { key: 'entryId', label: 'Herkunft', value: (p) => (p.entryId ? 'Aus den Büchern' : 'Von Hand') }, { key: 'amount', label: 'Betrag', type: 'money', total: true },
          ...(mayWrite ? [{ key: 'remove', label: '', width: 44, sortable: false, render: (p: Row['payments'][number]) => <Button size="sm" look="quiet" icon={Trash2} aria-label="Zuordnung entfernen" onClick={() => drop.mutate({ clientId, id: p.id })} /> }] : []),
        ]}
      />
      {mayWrite && (
        <div className="mt-5"><Details label="Zahlung ohne Buchung eintragen"><Form onSubmit={() => form.date && form.amount && add.mutate({ clientId, helperId: r.id, date: form.date, amount: form.amount, entryId: null })}>
          <Fields>
            <Field label="Datum"><DateInput reference={`${year}-12-31`} value={form.date} onChange={(date) => setForm({ ...form, date })} /></Field>
            <Field label="Betrag" hint="Nur für Zahlungen, die nicht auf den Konten der Vergütungen stehen"><MoneyInput value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field>
          </Fields>
          <div className="mt-4 flex justify-end"><Button type="submit" disabled={!form.date || !form.amount} busy={add.isPending}>Eintragen</Button></div>
        </Form></Details></div>
      )}
      {editing && <PersonDialog row={r} year={year} onClose={() => setEditing(false)} onRemoved={onClose} />}
    </Sheet>
  )
}

function PersonDialog({ row, year, onClose, onRemoved }: { row?: Row; year: number; onClose: () => void; onRemoved?: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState({ name: row?.name ?? '', kind: row?.kind ?? ('trainer' as Row['kind']), activity: row?.activity ?? '', declaredOn: row?.declaredOn ?? null, elsewhere: row?.elsewhere ?? 0, note: row?.note ?? null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.npSaveHelper.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.industry.npRemoveHelper.useMutation({ success: 'Gelöscht', onSuccess: () => (onClose(), onRemoved?.()) })
  return (
    <Dialog
      open title={row ? row.name : 'Person anlegen'} onClose={onClose}
      footer={<>{row && !row.payments.length && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate({ clientId, id: row.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="np-helper" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="np-helper" onSubmit={() => save.mutate({ clientId, id: row?.id, year, ...form })}>
        <Fields>
          <Field label="Name"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Tätigkeit"><TextInput placeholder={form.kind === 'trainer' ? 'Training Jugend' : 'Kasse'} value={form.activity} onChange={(activity) => set({ activity })} /></Field>
          <Field label="Freibetrag" className="sm:col-span-2" hint={examples[form.kind]}><Select value={form.kind} onChange={(kind) => set({ kind })} options={{ trainer: `${kinds.trainer}, ${laws.trainer}`, office: `${kinds.office}, ${laws.office}` }} /></Field>
          <Field label={`Erklärung für ${year} vom`} hint="Schriftlich, zu den Unterlagen nehmen"><DateInput reference={`${year}-01-01`} value={form.declaredOn} onChange={(declaredOn) => set({ declaredOn })} /></Field>
          <Field label={`${year} bei anderen genutzt`} hint="Laut Erklärung"><MoneyInput value={form.elsewhere || null} onChange={(n) => set({ elsewhere: n ?? 0 })} /></Field>
          <Field label="Bemerkung" className="sm:col-span-2"><TextInput value={form.note} onChange={(note) => set({ note: note || null })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
