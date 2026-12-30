import { Map as MapIcon, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today, year as yearOf } from '~/core/dates.ts'
import { landUses, paymentKinds } from '~/core/industry/farming/data.ts'
import { formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Field, Fields, Form, Money, MoneyInput, NumberInput, Segmented, Select, Spacer, Spinner, Stat, Stats, Table, TextArea, TextInput, Toolbar } from '../../../kit/index.ts'
import { EditFooter, Notices, num, Tools, Two, useYear } from './shared.tsx'

type View = Out<'industry', 'farmLand'>
type Parcel = View['rows'][number]
type Payment = View['payments'][number]
type Held = Parcel['held']
const heldLabels: Record<Held, string> = { own: 'Eigen', leased: 'Gepachtet', out: 'Verpachtet' }
const place = (p: Parcel) => [p.municipality, p.field && `Flur ${p.field}`, p.parcel && `Flurstück ${p.parcel}`].filter(Boolean).join(', ')

export default function Land() {
  const { clientId, fiscalYearId, year } = useYear()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.farmLand.use({ clientId, fiscalYearId })
  const [parcel, setParcel] = useState<Parcel | 'new' | null>(null)
  const [payment, setPayment] = useState<Payment | 'new' | null>(null)
  if (!data) return <Spinner />
  const { sums, lease, support } = data
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setParcel('new')}>Fläche anlegen</Button>
  return (
    <>
      <Toolbar><p className="text-muted">Stand am {formatDate(data.day)}</p><Spacer /><Tools report="flaechen" />{data.rows.length > 0 && add}</Toolbar>
      <Notices tab="flaechen" />
      {data.rows.length > 0 && (
        <Stats>
          <Stat label="Bewirtschaftet" value={`${num(sums.farmed, 4)} ha`} delta={`${num(sums.own, 4)} ha eigen, ${num(sums.leased, 4)} ha gepachtet`} />
          <Stat label="Zählt für die Tiere" value={`${num(sums.counted, 4)} ha`} delta="ohne Forst, Wein und Gemüse" />
          <Stat label={`Pacht ${year.name} laut Verträgen`} value={`${formatWhole(lease.due)} €`} delta={lease.difference === 0 ? 'stimmt mit dem Konto überein' : `gebucht ${formatWhole(lease.booked)} €`} tone={lease.difference === 0 ? 'good' : 'plain'} />
          {lease.income > 0 && <Stat label="Pacht aus eigenen Flächen" value={`${formatWhole(lease.income)} €`} />}
        </Stats>
      )}
      <Card flush>
        <Table<Parcel>
          rows={data.rows} rowKey={(p) => p.id} onRow={mayWrite ? setParcel : undefined} rowClass={(p) => (p.active ? undefined : 'text-muted')}
          empty={<Empty icon={MapIcon} title="Noch keine Flächen" action={add}>Mit den Flächen rechnet die Seite Pachten, die Grenze für Tiere und den Gewinn nach § 13a EStG.</Empty>}
          columns={[
            { key: 'name', label: 'Fläche', value: (p) => p.name, render: (p) => <Two detail={place(p)}>{p.name}</Two> },
            { key: 'area', label: 'ha', type: 'number', width: 80 },
            { key: 'useLabel', label: 'Nutzung', wide: true },
            { key: 'held', label: 'Besitz', value: (p) => heldLabels[p.held], render: (p) => <Two detail={p.partner}>{heldLabels[p.held]}</Two> },
            { key: 'rentYear', label: `Pacht ${year.name}`, type: 'money', wide: true, value: (p) => (p.held === 'own' ? null : p.rentYear) },
            { key: 'until', label: 'Vertrag bis', type: 'date', wide: true, render: (p) => p.until && (p.until < today() ? <Badge>beendet {formatDate(p.until)}</Badge> : formatDate(p.until)) },
          ]}
        />
      </Card>
      <Card flush title="Direktzahlungen und Förderung" actions={mayWrite && <Button size="sm" look="quiet" icon={Plus} onClick={() => setPayment('new')}>Eintragen</Button>}>
        <Table<Payment>
          rows={data.payments} rowKey={(p) => p.id} onRow={mayWrite ? setPayment : undefined}
          empty={<p className="px-4 pb-4 text-muted">Tragen Sie die Beträge aus dem Bescheid ein. Dann zeigt die Seite, ob die Auszahlung gebucht ist.</p>}
          columns={[
            { key: 'year', label: 'Antrag', width: 80, value: (p) => p.year, render: (p) => p.year },
            { key: 'label', label: 'Art', render: (p) => (p.notes ? <Two detail={p.notes}>{p.label}</Two> : p.label) },
            { key: 'paidOn', label: 'Ausgezahlt', type: 'date', wide: true, render: (p) => (p.paidOn ? formatDate(p.paidOn) : <Badge tone="warn">Offen</Badge>) },
            { key: 'amount', label: 'Betrag', type: 'money' },
          ]}
        />
        {data.payments.length > 0 && <p className="px-4 py-3 text-sm text-muted border-t border-line">Ausgezahlt in {year.name}: <Money cents={support.listed} euro />. Gebucht: <Money cents={support.booked} euro />. Die Sätze je Hektar legt das Ministerium jedes Jahr neu fest; es zählt der Bescheid.</p>}
      </Card>
      {parcel && <ParcelDialog parcel={parcel === 'new' ? null : parcel} onClose={() => setParcel(null)} />}
      {payment && <PaymentDialog payment={payment === 'new' ? null : payment} onClose={() => setPayment(null)} />}
    </>
  )
}

function ParcelDialog({ parcel, onClose }: { parcel: Parcel | null; onClose: () => void }) {
  const { clientId, year } = useYear()
  const [f, setF] = useState({
    name: parcel?.name ?? '', municipality: parcel?.municipality ?? '', district: parcel?.district ?? '', field: parcel?.field ?? '', parcel: parcel?.parcel ?? '', area: parcel?.area ?? null as number | null,
    use: parcel?.use ?? 'arable', held: parcel?.held ?? 'own' as Held, partner: parcel?.partner ?? '', rent: parcel?.rent ?? null as number | null, from: parcel?.from ?? year.start, until: parcel?.until ?? null as string | null, notes: parcel?.notes ?? '',
  })
  const set = (change: Partial<typeof f>) => setF({ ...f, ...change })
  const save = api.industry.farmSaveParcel.useMutation({ success: 'Fläche gespeichert', onSuccess: onClose })
  const remove = api.industry.farmRemoveParcel.useMutation({ success: 'Fläche gelöscht', onSuccess: onClose })
  const own = f.held === 'own'
  const submit = () => save.mutate({
    clientId, ...(parcel ? { id: parcel.id } : {}),
    parcel: { ...f, area: f.area ?? 0, municipality: f.municipality || null, district: f.district || null, field: f.field || null, parcel: f.parcel || null, partner: own ? null : f.partner || null, rent: own ? null : f.rent, until: f.until, notes: f.notes || null },
  })
  return (
    <Dialog open title={parcel ? parcel.name : 'Neue Fläche'} onClose={onClose} footer={<EditFooter form="farm-parcel" busy={save.isPending} onClose={onClose} what="Fläche" onDelete={parcel ? () => remove.mutate({ clientId, id: parcel.id }) : undefined} />}>
      <Form id="farm-parcel" onSubmit={submit} className="grid gap-4">
        <Fields>
          <Field label="Bezeichnung"><TextInput autoFocus required maxLength={80} value={f.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Größe in Hektar"><NumberInput required digits={4} value={f.area} onChange={(area) => set({ area })} /></Field>
          <Field label="Gemeinde"><TextInput maxLength={80} value={f.municipality} onChange={(municipality) => set({ municipality })} /></Field>
          <Field label="Gemarkung"><TextInput maxLength={80} value={f.district} onChange={(district) => set({ district })} /></Field>
          <Field label="Flur"><TextInput maxLength={20} value={f.field} onChange={(field) => set({ field })} /></Field>
          <Field label="Flurstück"><TextInput maxLength={40} value={f.parcel} onChange={(value) => set({ parcel: value })} /></Field>
        </Fields>
        <Field label="Nutzung"><Select value={f.use} onChange={(use) => set({ use })} options={landUses.map((u) => ({ value: u.key, label: u.label }))} /></Field>
        <Field label="Besitz"><div><Segmented label="Besitz" value={f.held} onChange={(held) => set({ held })} items={(Object.keys(heldLabels) as Held[]).map((value) => ({ value, label: heldLabels[value] }))} /></div></Field>
        <Fields>
          {!own && <Field label={f.held === 'leased' ? 'Verpächter' : 'Pächter'}><TextInput maxLength={80} value={f.partner} onChange={(partner) => set({ partner })} /></Field>}
          {!own && <Field label="Pacht je Hektar und Jahr"><MoneyInput value={f.rent} onChange={(rent) => set({ rent })} /></Field>}
          <Field label={own ? 'Im Betrieb seit' : 'Vertrag ab'}><DateInput required value={f.from} onChange={(from) => set({ from: from ?? '' })} /></Field>
          <Field label={own ? 'Im Betrieb bis' : 'Vertrag bis'} hint="Leer: ohne Ende"><DateInput value={f.until} onChange={(until) => set({ until })} /></Field>
        </Fields>
        <Field label="Notiz"><TextArea rows={2} maxLength={500} value={f.notes} onChange={(notes) => set({ notes })} /></Field>
      </Form>
    </Dialog>
  )
}

function PaymentDialog({ payment, onClose }: { payment: Payment | null; onClose: () => void }) {
  const { clientId, year } = useYear()
  const [f, setF] = useState({ year: payment?.year ?? (yearOf(year.start) as number | null), kind: payment?.kind ?? 'basic' as Payment['kind'], amount: payment?.amount ?? null as number | null, paidOn: payment?.paidOn ?? null as string | null, notes: payment?.notes ?? '' })
  const set = (change: Partial<typeof f>) => setF({ ...f, ...change })
  const save = api.industry.farmSavePayment.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.industry.farmRemovePayment.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  return (
    <Dialog open title={payment ? 'Förderung ändern' : 'Förderung eintragen'} onClose={onClose} footer={<EditFooter form="farm-payment" busy={save.isPending} onClose={onClose} what="Eintrag" onDelete={payment ? () => remove.mutate({ clientId, id: payment.id }) : undefined} />}>
      <Form id="farm-payment" className="grid gap-4" onSubmit={() => save.mutate({ clientId, ...(payment ? { id: payment.id } : {}), payment: { ...f, year: f.year ?? 0, amount: f.amount ?? 0, notes: f.notes || null } })}>
        <Field label="Art"><Select value={f.kind} onChange={(kind) => set({ kind })} options={paymentKinds} /></Field>
        <Fields columns={3}>
          <Field label="Antragsjahr"><NumberInput required digits={0} value={f.year} onChange={(value) => set({ year: value })} /></Field>
          <Field label="Betrag laut Bescheid"><MoneyInput required value={f.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Ausgezahlt am" hint="Leer: noch offen"><DateInput value={f.paidOn} onChange={(paidOn) => set({ paidOn })} /></Field>
        </Fields>
        <Field label="Notiz"><TextInput maxLength={200} value={f.notes} onChange={(notes) => set({ notes })} /></Field>
      </Form>
    </Dialog>
  )
}
