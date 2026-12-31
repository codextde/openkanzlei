import { Bus, MoreHorizontal, Plus } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, Card, confirm, DateInput, Details, Dialog, Empty, Facts, Field, Fields, Form, Menu, MoneyInput, NumberInput, Output, Select, Sheet, Spacer, Spinner, Stat, Stats, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { Muted } from '../vat/parts.tsx'
import { ContraFields } from './GoodsDialogs.tsx'

type Trip = Out<'margin', 'trips'>[number]
type Cost = Trip['costs'][number]
const costKinds: Record<Cost['kind'], string> = { transport: 'Beförderung', lodging: 'Unterkunft', meals: 'Verpflegung', guide: 'Betreuung', other: 'Sonstiges' }
const percent = (n: number) => `${String(n).replace('.', ',')} %`
const figures = (t: Trip) => (t.over ? t.real : t.planned)

export function Trips({ year }: { year: number }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const { data } = api.margin.trips.use({ clientId: client.id, year })
  const [open, setOpen] = useState<number | null>(null)
  const [edit, setEdit] = useState(false)
  if (!data) return <Spinner />
  const over = data.filter((t) => t.over && t.endsOn.startsWith(String(year)))
  const trip = data.find((t) => t.id === open)
  return (
    <>
      <Stats>
        <Stat label="Marge der beendeten Reisen" value={formatEuro(sum(over.map((t) => t.real.margin)))} delta={over.length === 1 ? 'eine Reise' : `${over.length} Reisen`} />
        <Stat label="Davon steuerfrei" value={formatEuro(sum(over.map((t) => t.real.free)))} delta="Leistungen außerhalb der EU" />
        <Stat label="Umsatzsteuer" value={formatEuro(sum(over.map((t) => t.real.tax)))} delta="19 % aus der Marge" />
      </Stats>
      <Toolbar>
        <Spacer />
        <Output files={[{ label: 'Aufzeichnungen als PDF', href: fileUrl(`margin/${client.id}/trips/${year}/pdf`) }, { label: 'CSV je Reise', href: fileUrl(`margin/${client.id}/trips/${year}/csv`) }, { label: 'CSV je Kunde', href: fileUrl(`margin/${client.id}/customers/${year}/csv`) }]} disabled={data.length === 0} />
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setEdit(true)}>Neue Reise</Button>}
      </Toolbar>
      <Card flush>
        <Table rows={data} rowKey={(t) => t.id} onRow={(t) => setOpen(t.id)} current={open} empty={<Empty icon={Bus} title="Noch keine Reise">Legen Sie jede Reise an, für die Sie Hotel, Flug oder Bus bei anderen einkaufen. Versteuert wird nur, was nach diesen Vorleistungen übrig bleibt.</Empty>} columns={[
          { key: 'name', label: 'Reise', render: (t) => <>{t.name}{!t.over && <span className="ml-2"><Badge>geplant</Badge></span>}<span className="block text-sm text-muted">{t.number}, {formatDate(t.startsOn)} – {formatDate(t.endsOn)}</span></> },
          { key: 'persons', label: 'Reisende', type: 'number', width: 90, wide: true }, { key: 'sold', label: 'Verkauft', type: 'money', width: 116, wide: true, total: true },
          { key: 'costs', label: 'Vorleistungen', type: 'money', width: 124, wide: true, value: (t) => figures(t).costs, total: true }, { key: 'margin', label: 'Marge', type: 'money', width: 110, value: (t) => figures(t).margin, total: true },
          { key: 'tax', label: 'Steuer', type: 'money', width: 100, value: (t) => figures(t).tax, total: true },
        ]} />
      </Card>
      <Muted>Jede Reise zählt für sich und in ihr jeder Kunde: Zahlt einer weniger als seinen Anteil an den Vorleistungen, ist seine Marge 0 und mindert die der anderen nicht (Abschnitt 25.3 Abs. 1 UStAE). Die Vorleistungen verteilt das Programm nach Köpfen, außer denen für einen einzelnen Kunden. Die Gesamtmarge über alle Reisen ist seit 2022 nicht mehr erlaubt, ein Verlust mindert keine andere Reise (§ 25 Abs. 3 UStG). Für Reiseveranstalter mit Sitz außerhalb der EU gilt die Regelung nicht; bis 31.12.2029 beanstandet das Finanzamt sie dort nicht (BMF-Schreiben vom 28.4.2026).</Muted>
      {edit && <TripDialog trip={null} onClose={() => setEdit(false)} onSaved={setOpen} />}
      {trip && <TripSheet trip={trip} mayWrite={mayWrite} onClose={() => setOpen(null)} />}
    </>
  )
}

function TripSheet({ trip: t, mayWrite, onClose }: { trip: Trip; mayWrite: boolean; onClose: () => void }) {
  const client = useClient()
  const [, navigate] = useLocation()
  const mayInvoice = useCan('auftrag:write')
  const [dialog, setDialog] = useState<{ kind: 'trip' | 'booking' } | { kind: 'cost'; cost: Cost | null } | { kind: 'cancel'; id: number } | { kind: 'persons'; id: number; persons: number } | null>(null)
  const remove = api.margin.removeTrip.useMutation({ success: 'Reise gelöscht.', onSuccess: onClose })
  const drop = api.margin.removeCost.useMutation({ success: 'Vorleistung gelöscht.' })
  const m = figures(t)
  const only = (c: Cost) => c.bookingId && `nur ${t.bookings.find((b) => b.id === c.bookingId)?.buyer ?? 'für einen Kunden'}`
  return (
    <Sheet open size="lg" onClose={onClose} title={t.name} hint={`${t.number}, ${formatDate(t.startsOn)} – ${formatDate(t.endsOn)}`} footer={mayWrite && <>
      <Menu trigger={(p) => <Button icon={MoreHorizontal} aria-label="Weitere Funktionen" {...p} />} items={[
        { label: 'Reise ändern', onSelect: () => setDialog({ kind: 'trip' }) },
        { label: 'Buchung ohne Rechnung eintragen', onSelect: () => setDialog({ kind: 'booking' }) },
        t.bookings.length === 0 && { label: 'Löschen', danger: true, onSelect: () => void confirm({ title: `${t.name} löschen?`, text: 'Die Vorleistungen dieser Reise gehen mit.', action: 'Löschen', danger: true }).then((ok) => ok && remove.mutate({ clientId: client.id, id: t.id })) },
      ]} />
      {mayInvoice && <Button look="primary" onClick={() => navigate(`/rechnungen/neu?reise=${t.id}`)}>Rechnung schreiben</Button>}
    </>}>
      <div className="grid gap-5">
        <Card title={t.over ? 'Marge' : 'Geplante Marge'}>
          <Facts items={[
            [t.over ? 'Preise aller Reisenden' : 'Geplanter Preis der ganzen Reise', formatEuro(t.over ? t.sold : t.price)],
            ...(m.ownPart ? [['Davon eigene Leistungen', `${formatEuro(m.ownPart)}, ${t.ownRate ? `mit ${t.ownRate} % USt` : 'nicht im Inland steuerbar'}`] as [string, string]] : []),
            ['Reisevorleistungen', formatEuro(m.costs)], ['Marge', <strong key="m">{formatEuro(m.margin)}</strong>], ['Steuerfrei, außerhalb der EU', formatEuro(m.free)], ['Bemessungsgrundlage', formatEuro(m.net)], ['Umsatzsteuer', formatEuro(m.tax)], ['Davon schon gebucht', formatEuro(t.booked)],
          ]} />
          <p className="text-muted mt-3">{t.over ? `${t.real.below ? `${t.real.below === 1 ? 'Ein Kunde zahlt' : `${t.real.below} Kunden zahlen`} weniger als den Anteil an den Vorleistungen. Das Minus mindert die Marge der anderen nicht. ` : ''}Kommt noch eine Rechnung eines Leistungsträgers, tragen Sie den Betrag nach. Ist der Monat der Reise schon gemeldet, zählt der Unterschied heute.` : 'Anzahlungen versteuert das Programm schon beim Zahlungseingang, mit dem Anteil der geplanten Marge (§ 13 Abs. 1 Nr. 1 Buchst. a UStG).'}</p>
        </Card>
        <Card flush title="Reisevorleistungen" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setDialog({ kind: 'cost', cost: null })}>Vorleistung</Button>}>
          <Table rows={t.costs} rowKey={(c) => c.id} onRow={mayWrite ? (cost) => setDialog({ kind: 'cost', cost }) : undefined} empty={<p className="px-4 pb-4 text-muted">Tragen Sie Hotel, Flug, Bus und Verpflegung ein, auch wenn die Rechnung noch fehlt. Sonst wäre der ganze Preis Marge.</p>} columns={[
            { key: 'supplier', label: 'Leistungsträger', render: (c) => <>{c.supplier}<span className="block text-sm text-muted">{[costKinds[c.kind], only(c)].filter(Boolean).join(', ')}</span></> }, { key: 'outside', label: 'Außerhalb EU', type: 'number', width: 110, wide: true, render: (c) => percent(c.outside) },
            { key: 'planned', label: 'Geplant', type: 'money', width: 100, total: true }, { key: 'amount', label: 'Berechnet', type: 'money', width: 100, total: true },
            ...(mayWrite ? [{ key: 'menu', label: '', width: 44, sortable: false, render: (c: Cost) => <span onClick={(e) => e.stopPropagation()}><Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label={`${c.supplier} bearbeiten`} {...p} />} items={[{ label: 'Löschen', danger: true, onSelect: () => drop.mutate({ clientId: client.id, id: c.id }) }]} /></span> }] : []),
          ]} />
        </Card>
        {t.customers.length > 0 && (
          <Card flush title={t.over ? 'Marge je Kunde' : 'Marge je Kunde, Stand heute'}>
            <Table rows={t.customers} rowKey={(k) => `${k.number}${k.name}`} columns={[
              { key: 'name', label: 'Kunde', render: (k) => <>{k.name ?? '–'}<span className="block text-sm text-muted">{k.number}</span></> }, { key: 'price', label: 'Preis', type: 'money', width: 104, wide: true, total: true },
              { key: 'costs', label: 'Vorleistungen', type: 'money', width: 116, total: true }, { key: 'margin', label: 'Marge', type: 'money', width: 100, total: true }, { key: 'free', label: 'Steuerfrei', type: 'money', width: 100, wide: true, total: true }, { key: 'tax', label: 'Steuer', type: 'money', width: 92, wide: true, total: true },
            ]} />
          </Card>
        )}
        <Card flush title="Reisende">
          <Table rows={t.bookings} rowKey={(b) => b.id} onRow={(b) => b.docId && navigate(`/rechnungen/${b.docId}`)} empty={<p className="px-4 pb-4 text-muted">Schreiben Sie eine Rechnung zu dieser Reise. Sie erscheint hier von selbst.</p>} columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 100 }, { key: 'buyer', label: 'Name', render: (b) => <>{b.buyer ?? '–'}{b.kind === 'cancel' || b.cancelled ? <span className="ml-2"><Badge tone="warn">storniert</Badge></span> : b.kind === 'credit' && <span className="ml-2"><Badge>Nachlass</Badge></span>}<span className="block text-sm text-muted">{b.number}</span></> },
            { key: 'persons', label: 'Personen', type: 'number', width: 96, wide: true, value: (b) => (b.kind === 'sale' ? (b.persons ?? 1) : null) }, { key: 'price', label: 'Preis', type: 'money', width: 110, total: true },
            ...(mayWrite ? [{ key: 'menu', label: '', width: 44, sortable: false, render: (b: Trip['bookings'][number]) => b.kind === 'sale' && !b.cancelled && <span onClick={(e) => e.stopPropagation()}><Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label="Buchung bearbeiten" {...p} />} items={[{ label: 'Zahl der Personen ändern', onSelect: () => setDialog({ kind: 'persons', id: b.id, persons: b.persons ?? 1 }) }, !b.docId && { label: 'Stornieren', onSelect: () => setDialog({ kind: 'cancel', id: b.id }) }]} /></span> }] : []),
          ]} />
        </Card>
      </div>
      {dialog?.kind === 'trip' && <TripDialog trip={t} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'cost' && <CostDialog trip={t} cost={dialog.cost} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'booking' && <BookingDialog trip={t} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'persons' && <PersonsDialog id={dialog.id} before={dialog.persons} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'cancel' && <CancelDialog id={dialog.id} onClose={() => setDialog(null)} />}
    </Sheet>
  )
}

function TripDialog({ trip, onClose, onSaved }: { trip: Trip | null; onClose: () => void; onSaved?: (id: number) => void }) {
  const client = useClient()
  const [form, setForm] = useState(() => ({ number: trip?.number ?? '', name: trip?.name ?? '', startsOn: trip?.startsOn ?? (null as string | null), endsOn: trip?.endsOn ?? (null as string | null), price: trip?.price ?? (null as number | null), ownBy: trip?.ownBy ?? ('none' as Trip['ownBy']), own: trip?.own ?? 0, foreignPart: trip?.foreignPart ?? 0, ownRate: (trip?.ownRate ?? 19) as 19 | 7 | 0, note: trip?.note ?? '' }))
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const save = api.margin.saveTrip.useMutation({ success: 'Gespeichert.', onSuccess: (r) => (onClose(), onSaved?.(r.id)) })
  const { startsOn, endsOn, price } = form
  return (
    <Dialog open onClose={onClose} title={trip ? 'Reise ändern' : 'Neue Reise'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="margin-trip" busy={save.isPending} disabled={!form.name.trim() || !startsOn || !endsOn || !price}>Speichern</Button></>}>
      <Form id="margin-trip" className="grid gap-4" onSubmit={() => startsOn && endsOn && price && save.mutate({ clientId: client.id, id: trip?.id, trip: { ...form, startsOn, endsOn, price, note: form.note || null } })}>
        <Field label="Name der Reise"><TextInput value={form.name} onChange={(name) => set({ name })} placeholder="Toskana mit dem Bus" maxLength={200} autoFocus={!trip} /></Field>
        <Fields>
          <Field label="Beginn"><DateInput value={form.startsOn} onChange={(startsOn) => set({ startsOn })} /></Field>
          <Field label="Ende" hint="An diesem Tag entsteht die Steuer"><DateInput value={form.endsOn} reference={form.startsOn ?? undefined} onChange={(endsOn) => set({ endsOn })} /></Field>
          <Field label="Geplanter Preis der ganzen Reise" hint="Alle Reisenden zusammen, mit Umsatzsteuer"><MoneyInput value={form.price} min={1} onChange={(price) => set({ price })} /></Field>
        </Fields>
        <Details label="Eigene Leistungen, zum Beispiel ein eigener Bus" open={form.ownBy !== 'none'}>
          <div className="grid gap-4">
            <p className="text-muted">Was Sie mit eigenen Mitteln leisten, versteuern Sie wie sonst auch. Der Reisepreis wird dafür aufgeteilt (Abschnitt 25.3 Abs. 2 UStAE).</p>
            <Fields>
              <Field label="Aufteilen nach"><Select value={form.ownBy} onChange={(ownBy) => set({ ownBy })} options={{ none: 'Keine eigenen Leistungen', prices: 'Einzelpreisen', costs: 'Kosten' }} /></Field>
              {form.ownBy !== 'none' && <Field label="Steuer auf die eigenen Leistungen"><Select value={form.ownRate} onChange={(ownRate) => set({ ownRate })} options={[{ value: 19 as 19 | 7 | 0, label: '19 %' }, { value: 7, label: '7 %' }, { value: 0, label: 'Im Ausland, keine deutsche' }]} /></Field>}
              {form.ownBy !== 'none' && <Field label={form.ownBy === 'prices' ? 'Einzelpreis der eigenen Leistungen' : 'Eigene Kosten'}><MoneyInput value={form.own} min={0} onChange={(own) => set({ own: own ?? 0 })} /></Field>}
              {form.ownBy === 'prices' && <Field label="Einzelpreis der eingekauften"><MoneyInput value={form.foreignPart} min={0} onChange={(v) => set({ foreignPart: v ?? 0 })} /></Field>}
            </Fields>
          </div>
        </Details>
      </Form>
    </Dialog>
  )
}

function CostDialog({ trip, cost, onClose }: { trip: Trip; cost: Cost | null; onClose: () => void }) {
  const client = useClient()
  const accounts = api.ledger.accounts.use({ clientId: client.id })
  const [form, setForm] = useState(() => ({ bookingId: cost?.bookingId ?? null, kind: cost?.kind ?? ('lodging' as Cost['kind']), supplier: cost?.supplier ?? '', planned: cost?.planned ?? (null as number | null), amount: cost?.amount ?? (null as number | null), outside: cost?.outside ?? 0, date: cost?.date ?? (null as string | null), contra: cost ? cost.contra : ('' as string | null), doc1: cost?.doc1 ?? '', documentId: cost?.documentId ?? null }))
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const save = api.margin.saveCost.useMutation({ success: 'Gespeichert. Die Marge ist neu gerechnet.', onSuccess: onClose })
  if (!accounts.data) return null
  const customers = trip.bookings.filter((b) => b.kind === 'sale' && (!b.cancelled || b.id === form.bookingId)).map((b) => ({ value: b.id, label: [b.buyer, b.number].filter(Boolean).join(', ') }))
  return (
    <Dialog open onClose={onClose} title={cost ? cost.supplier : 'Vorleistung eintragen'} hint={trip.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="margin-cost" busy={save.isPending} disabled={!form.supplier.trim() || (form.planned === null && form.amount === null) || (form.amount !== null && form.contra === '')}>Speichern</Button></>}>
      <Form id="margin-cost" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, id: cost?.id, cost: { ...form, tripId: trip.id, planned: form.planned ?? form.amount ?? 0, contra: form.contra || null, doc1: form.doc1 || null } })}>
        <Fields>
          <Field label="Leistungsträger"><TextInput value={form.supplier} onChange={(supplier) => set({ supplier })} placeholder="Hotel Firenze" maxLength={200} autoFocus={!cost} /></Field>
          <Field label="Leistung"><Select value={form.kind} onChange={(kind) => set({ kind })} options={costKinds} /></Field>
          <Field label="Geplanter Betrag" hint="Mit Umsatzsteuer"><MoneyInput value={form.planned} min={0} onChange={(planned) => set({ planned })} /></Field>
          <Field label="Anteil außerhalb der EU in %" hint="Bei Flügen nach der Strecke"><NumberInput value={form.outside} min={0} max={100} onChange={(v) => set({ outside: v ?? 0 })} /></Field>
          {customers.length > 0 && <Field label="Für wen" hint="Ein Einzelzimmer oder ein eigener Flug gehört zu einem Kunden"><Select value={form.bookingId ?? 0} onChange={(id) => set({ bookingId: id || null })} options={[{ value: 0, label: 'Alle Reisenden, nach Köpfen' }, ...customers]} /></Field>}
        </Fields>
        <Details label="Rechnung des Leistungsträgers" open={form.amount !== null}>
          <div className="grid gap-4">
            <Fields>
              <Field label="Betrag"><MoneyInput value={form.amount} min={0} onChange={(amount) => set({ amount })} /></Field>
              <Field label="Datum"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
              <ContraFields side="buy" value={form.contra} onChange={(contra) => set({ contra })} />
              <Field label="Beleg"><TextInput value={form.doc1} onChange={(doc1) => set({ doc1 })} maxLength={36} /></Field>
            </Fields>
            <p className="text-muted">Vorsteuer aus Reisevorleistungen dürfen Sie nicht abziehen (§ 25 Abs. 4 UStG). Gebucht wird deshalb der volle Betrag.</p>
          </div>
        </Details>
      </Form>
    </Dialog>
  )
}

function BookingDialog({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({ date: today() as string | null, price: null as number | null, persons: 1 as number | null, buyer: '', contra: '', doc1: '' })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const save = api.margin.addBooking.useMutation({ success: 'Eingetragen und gebucht.', onSuccess: onClose })
  const { date, price } = form
  return (
    <Dialog open onClose={onClose} title="Buchung ohne Rechnung" hint={trip.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="margin-booking" busy={save.isPending} disabled={!date || !price || !form.contra}>Eintragen</Button></>}>
      <Form id="margin-booking" className="grid gap-4" onSubmit={() => date && price && save.mutate({ clientId: client.id, booking: { ...form, tripId: trip.id, date, price, buyer: form.buyer || null, doc1: form.doc1 || null } })}>
        <Fields>
          <Field label="Kunde" hint="Anzahlungen zählen über seine offenen Posten"><AccountInput only="customer" value={form.contra} onChange={(contra) => set({ contra })} /></Field>
          <Field label="Name"><TextInput value={form.buyer} onChange={(buyer) => set({ buyer })} maxLength={200} /></Field>
          <Field label="Gebucht am"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
          <Field label="Preis"><MoneyInput value={form.price} min={1} onChange={(price) => set({ price })} /></Field>
          <Field label="Reisende"><NumberInput value={form.persons} min={1} digits={0} onChange={(persons) => set({ persons })} /></Field>
          <Field label="Beleg"><TextInput value={form.doc1} onChange={(doc1) => set({ doc1 })} placeholder="Wird sonst vergeben" maxLength={36} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

function PersonsDialog({ id, before, onClose }: { id: number; before: number; onClose: () => void }) {
  const client = useClient()
  const [persons, setPersons] = useState<number | null>(before)
  const save = api.margin.setPersons.useMutation({ success: 'Gespeichert. Die Marge ist neu gerechnet.', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Zahl der Personen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="margin-persons" busy={save.isPending} disabled={persons === null}>Speichern</Button></>}>
      <Form id="margin-persons" className="grid gap-4" onSubmit={() => persons !== null && save.mutate({ clientId: client.id, id, persons })}>
        <Field label="Personen" hint="Danach verteilt das Programm die Vorleistungen. Ein Zuschlag wie das Einzelzimmer hat 0."><NumberInput value={persons} min={0} digits={0} onChange={setPersons} /></Field>
      </Form>
    </Dialog>
  )
}

function CancelDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const save = api.margin.cancelBooking.useMutation({ success: 'Storniert.', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Buchung stornieren" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="margin-cancel" busy={save.isPending} disabled={!date}>Stornieren</Button></>}>
      <Form id="margin-cancel" className="grid gap-4" onSubmit={() => date && save.mutate({ clientId: client.id, id, date })}>
        <Field label="Storniert am"><DateInput value={date} onChange={setDate} /></Field>
        <p className="text-muted">Die Steuer auf Anzahlungen geht erst zurück, wenn Sie das Geld zurückzahlen (Abschnitt 25.3 Abs. 5 UStAE). Eine Stornogebühr ist Entschädigung ohne Umsatzsteuer; dafür schreiben Sie eine eigene Rechnung.</p>
      </Form>
    </Dialog>
  )
}
