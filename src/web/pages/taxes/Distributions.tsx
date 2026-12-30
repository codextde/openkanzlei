import { useState } from 'react'
import { FileDown, MoreHorizontal, Plus, X } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Menu, MoneyInput, NumberInput, Spinner, Table, TextInput } from '../../kit/index.ts'
import { bookable, BookToo } from './Booking.tsx'

type Data = NonNullable<Out<'taxes', 'distributions'>>
type Row = Data['rows'][number]
type Holder = Data['holders'][number]

export function Distributions() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('steuern:write') && staff
  const mayFile = useCan('steuern:commit') && staff
  const { data } = api.taxes.distributions.use({ clientId: client.id })
  const [edit, setEdit] = useState<Row | 'new' | null>(null)
  const [filing, setFiling] = useState<Row | null>(null)
  const remove = api.taxes.removeDistribution.useMutation()
  if (data === undefined) return <Spinner />
  if (data === null) return null
  const drop = async (r: Row) => (await confirm({ title: 'Ausschüttung löschen?', text: 'Die offene Kapitalertragsteuer verschwindet auch aus dem Steuerkonto.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: r.id })
  return (
    <>
      <Card flush title="Ausschüttungen" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setEdit('new')}>Ausschüttung</Button>}>
        {data.rows.length === 0 && <Empty title="Noch keine Ausschüttung">Das Programm berechnet die Kapitalertragsteuer je Person, trägt sie ins Steuerkonto ein und erstellt die Steuerbescheinigungen.</Empty>}
        {data.rows.map((r) => (
          <section key={r.id} className="border-t border-line first:border-t-0">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pt-3">
              <h3 className="font-medium">{r.title}</h3>
              <span className="text-muted">{formatEuro(r.amount)}, ausgezahlt am {formatDate(r.paidOn)}</span>
              {r.filedAt ? <Badge tone="good">Angemeldet am {formatDate(r.filedAt)}</Badge> : <Badge tone="warn">Anmeldung offen</Badge>}
              <span className="flex-1" />
              {mayWrite && !r.filedAt && <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
                mayFile && { label: 'Als angemeldet eintragen', onSelect: () => setFiling(r) }, { label: 'Ändern', onSelect: () => setEdit(r) }, { label: 'Löschen', danger: true, onSelect: () => void drop(r) },
              ]} />}
            </div>
            <Table rows={r.holders.map((h, index) => ({ ...h, index }))} rowKey={(h) => h.index} columns={[
              { key: 'name', label: 'Person' },
              { key: 'amount', label: 'Anteil', type: 'money', total: true, wide: true },
              { key: 'free', label: 'Aus Einlagekonto', type: 'money', total: true, wide: true },
              { key: 'capitalTax', label: 'KapESt', type: 'money', total: true },
              { key: 'soli', label: 'SolZ', type: 'money', total: true, wide: true },
              { key: 'churchTax', label: 'KiSt', type: 'money', total: true, wide: true },
              { key: 'paidOut', label: 'Auszahlung', type: 'money', total: true },
              { key: 'pdf', label: '', width: 150, sortable: false, render: (h) => <Button size="sm" look="quiet" icon={FileDown} href={fileUrl(`taxes/${client.id}/distributions/${r.id}/${h.index}/certificate.pdf`)}>Bescheinigung</Button> },
            ]} />
          </section>
        ))}
      </Card>
      <Card flush title="Steuerliches Einlagekonto (§ 27 KStG)">
        <Table rows={data.account} rowKey={(a) => a.year} empty={<p className="px-4 pb-4 text-muted">Es gibt noch kein Wirtschaftsjahr.</p>} columns={[
          { key: 'year', label: 'Jahr' }, { key: 'opening', label: 'Anfangsbestand', type: 'money' }, { key: 'paidIn', label: 'Einlagen', type: 'money' }, { key: 'paidOut', label: 'Ausschüttungen', type: 'money', wide: true }, { key: 'distributable', label: 'Ausschüttbarer Gewinn', type: 'money', wide: true }, { key: 'used', label: 'Aus dem Einlagekonto', type: 'money', wide: true }, { key: 'closing', label: 'Endbestand', type: 'money', className: 'font-semibold' },
        ]} />
        <p className="px-4 py-3 text-sm text-muted">Einlagen und Anfangsbestand stehen in der Körperschaftsteuererklärung unter „Einlagekonto“.</p>
      </Card>
      {edit && <DistributionDialog data={data} row={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {filing && <FilingDialog row={filing} onClose={() => setFiling(null)} />}
    </>
  )
}

function FilingDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [ticket, setTicket] = useState('')
  const file = api.taxes.fileDistribution.useMutation({ success: 'Anmeldung eingetragen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Kapitalertragsteuer angemeldet" hint="Die Anmeldung geben Sie in Mein ELSTER ab. Für diesen Weg gibt es hier keine direkte Übermittlung." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="kapest" busy={file.isPending}>Eintragen</Button></>}>
      <Form id="kapest" className="grid gap-4" onSubmit={() => date && file.mutate({ clientId: client.id, id: row.id, date, ticket: ticket || null })}>
        <Field label="Abgegeben am"><DateInput value={date} onChange={setDate} /></Field>
        <Field label="Transferticket"><TextInput value={ticket} onChange={setTicket} /></Field>
      </Form>
    </Dialog>
  )
}

const nobody: Holder = { name: '', street: '', city: '', numerator: 1, denominator: 1, church: false }
function DistributionDialog({ data, row, onClose }: { data: Data; row: Row | null; onClose: () => void }) {
  const client = useClient()
  const latest = data.profits[1] ?? data.profits[0]
  const [form, setForm] = useState({ profitYear: row?.profitYear ?? latest?.year ?? new Date().getFullYear() - 1, resolvedOn: row?.resolvedOn ?? today(), paidOn: row?.paidOn ?? today(), amount: row?.amount ?? null as number | null })
  const [holders, setHolders] = useState<Holder[]>(row ? row.holders.map(({ name, street, city, numerator, denominator, church }) => ({ name, street, city, numerator, denominator, church })) : data.holders.length ? data.holders : data.rows[0] ? data.rows[0].holders.map(({ name, street, city, numerator, denominator, church }) => ({ name, street, city, numerator, denominator, church })) : [nobody])
  const set = (index: number, change: Partial<Holder>) => setHolders(holders.map((h, i) => (i === index ? { ...h, ...change } : h)))
  const ready = form.amount !== null && form.amount > 0 && holders.every((h) => h.numerator > 0 && h.denominator > 0)
  const { data: preview } = api.taxes.previewDistribution.use(ready ? { clientId: client.id, id: row?.id, ...form, amount: form.amount!, holders } : false)
  const mayBook = useCan('rewe:write')
  const [wanted, setWanted] = useState(true)
  const book = mayBook && wanted && bookable(preview?.proposals ?? [])
  const save = api.taxes.saveDistribution.useMutation({ success: 'Ausschüttung gespeichert', onSuccess: onClose })
  const profit = data.profits.find((p) => p.year === form.profitYear)
  return (
    <Dialog open size="lg" onClose={onClose} title="Ausschüttung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="distribution" disabled={!ready} busy={save.isPending}>Speichern</Button></>}>
      <Form id="distribution" className="grid gap-5" onSubmit={() => ready && save.mutate({ clientId: client.id, id: row?.id, ...form, amount: form.amount!, holders, note: null, book })}>
        <Fields columns={4}>
          <Field label="Betrag" hint={profit && `Ergebnis ${profit.year}: ${formatEuro(profit.result)}`}><MoneyInput value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field>
          <Field label="Für das Jahr"><NumberInput digits={0} value={form.profitYear} onChange={(profitYear) => profitYear && setForm({ ...form, profitYear })} /></Field>
          <Field label="Beschluss vom"><DateInput value={form.resolvedOn} onChange={(resolvedOn) => resolvedOn && setForm({ ...form, resolvedOn })} /></Field>
          <Field label="Auszahlung am"><DateInput value={form.paidOn} onChange={(paidOn) => paidOn && setForm({ ...form, paidOn })} /></Field>
        </Fields>
        <div className="grid gap-3">
          {holders.map((h, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1.2fr_1fr_1fr_60px_60px_84px_34px] items-end">
              <Field label="Person"><TextInput value={h.name} onChange={(name) => set(i, { name })} /></Field>
              <Field label="Straße"><TextInput value={h.street} onChange={(street) => set(i, { street })} /></Field>
              <Field label="PLZ und Ort"><TextInput value={h.city} onChange={(city) => set(i, { city })} /></Field>
              <Field label="Anteil"><NumberInput value={h.numerator} onChange={(n) => set(i, { numerator: n ?? 0 })} /></Field>
              <Field label="von"><NumberInput value={h.denominator} onChange={(n) => set(i, { denominator: n ?? 0 })} /></Field>
              <Checkbox checked={h.church} onChange={(church) => set(i, { church })} label="Kirche" />
              <Button look="quiet" icon={X} aria-label="Person entfernen" disabled={holders.length === 1} onClick={() => setHolders(holders.filter((_, n) => n !== i))} />
            </div>
          ))}
          <div><Button size="sm" icon={Plus} onClick={() => setHolders([...holders, nobody])}>Person</Button></div>
        </div>
        {preview && ready && (
          <div className="rounded-md bg-sunken px-4 py-3">
            <p>Kapitalertragsteuer mit Zuschlägen <strong>{formatEuro(preview.holders.reduce((n, h) => n + h.capitalTax + h.soli + h.churchTax, 0))}</strong>, fällig am {formatDate(preview.due)}. Auszahlung {formatEuro(preview.holders.reduce((n, h) => n + h.paidOut, 0))}.</p>
            {preview.fromContribution > 0 && <p className="text-muted">{formatEuro(preview.fromContribution)} kommen aus dem Einlagekonto und bleiben steuerfrei.</p>}
          </div>
        )}
        {preview && ready && <BookToo proposals={preview.proposals} checked={wanted} onChange={setWanted} />}
      </Form>
    </Dialog>
  )
}
