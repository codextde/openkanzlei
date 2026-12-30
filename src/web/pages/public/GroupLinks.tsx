import { Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, Combobox, DateInput, Details, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Select, Spinner, Switch, Table, TextInput } from '../../kit/index.ts'
import { Footer, StockForm } from '../costing/GroupForms.tsx'
import { Checks, type GroupData } from '../costing/GroupView.tsx'
import { percent } from '../costing/shared.tsx'
import type { TownScope } from './shared.tsx'

type Links = NonNullable<Out<'public', 'groupLinks'>>
type Valuation = Links['valuations'][number]

/** What makes one set of books out of many: mutual accounts, adjustments, profits inside the group, and the rows. */
export function GroupLinks(scope: TownScope) {
  const { clientId, year } = scope
  const { data, error } = api.public.groupLinks.use({ clientId, year })
  const group = api.costing.group.use(data ? { id: data.groupId } : false)
  const accounts = api.public.groupAccounts.use(data ? { clientId, year } : false)
  if (error) return <Card><Empty title={error.message} /></Card>
  if (data === null) return <Card><Empty title="Noch nichts abzustimmen" action={<Button look="primary" href="/gesamtabschluss">Zu den Aufgabenträgern</Button>}>Sobald ein Aufgabenträger mit Büchern in der Kanzlei einbezogen ist, stehen hier die Beziehungen untereinander.</Empty></Card>
  if (!data || !group.data) return <Spinner />
  return (
    <>
      <Checks group={group.data} data={{ checks: accounts.data?.mutual ?? [] }} />
      {accounts.data?.mutual.some((m) => m.tax) && <p className="text-muted max-w-[95ch]">Bucht die Kommune eine Rechnung mit Umsatzsteuer, die sie nicht abziehen kann, ist ihr Aufwand höher als der Erlös des Aufgabenträgers. Dieser Unterschied bleibt als Aufwand stehen und muss nicht geklärt werden.</p>}
      <Valuations scope={scope} data={data} />
      <Stocks group={group.data} data={data} end={`${year}-12-31`} />
      <Mapping scope={scope} data={data} />
    </>
  )
}

function Valuations({ scope, data }: { scope: TownScope; data: Links }) {
  const mayWrite = useCan('abschluss:write')
  const [editing, setEditing] = useState<Valuation | 'new' | null>(null)
  const label = (key: string) => data.rows.find((r) => r.key === key)?.label ?? key
  return (
    <Card flush className="overflow-hidden" title="Anpassungen an die Regeln der Kommune" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>Anpassung</Button>}>
      <Table
        rows={data.valuations} rowKey={(v) => v.id} onRow={mayWrite ? setEditing : undefined}
        empty={<Empty title="Keine Anpassungen">Setzt ein Aufgabenträger Vermögen oder Schulden anders an als die Kommune, etwa mit steuerlichen Sonderabschreibungen, gleichen Sie das hier aus. Die Anpassung wirkt auch in den folgenden Jahren.</Empty>}
        columns={[
          { key: 'day', label: 'Ab', type: 'date' }, { key: 'text', label: 'Anpassung', render: (v) => <>{v.text}<span className="block text-sm text-muted">{v.name}</span></> }, { key: 'debit', label: 'Soll', wide: true, value: (v) => label(v.debit) }, { key: 'credit', label: 'Haben', wide: true, value: (v) => label(v.credit) },
          { key: 'years', label: 'Verteilt über', wide: true, value: (v) => (v.years ? `${v.years.toLocaleString('de-DE')} Jahre` : v.lasting ? 'Bleibt' : 'Nur dieses Jahr') }, { key: 'amount', label: 'Betrag', type: 'money' },
        ]}
      />
      {editing && <ValuationForm scope={scope} data={data} row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function ValuationForm({ scope: { clientId, year }, data, row, onClose }: { scope: TownScope; data: Links; row: Valuation | null; onClose: () => void }) {
  const [form, setForm] = useState({ bodyId: row?.bodyId ?? data.companies[1]?.id ?? data.companies[0]!.id, day: (row?.day ?? `${year}-01-01`) as string | null, text: row?.text ?? '', debit: row?.debit ?? '', credit: row?.credit ?? '', amount: (row?.amount ?? null) as number | null, lasting: Boolean(row?.lasting ?? true), years: row?.years ?? null, wear: row?.wear ?? '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveValuation.useMutation({ success: 'Anpassung gespeichert', onSuccess: onClose })
  const remove = api.public.removeValuation.useMutation({ success: 'Anpassung gelöscht', onSuccess: onClose })
  const sides = { a: 'Aktiva', p: 'Passiva', r: 'Ergebnisrechnung' }
  const options = data.rows.map((r) => ({ value: r.key, label: r.label, note: sides[r.side] }))
  const ready = Boolean(form.day && form.text.trim() && form.debit && form.credit && form.amount && (!form.years || form.wear))
  return (
    <Dialog open title={row ? 'Anpassung ändern' : 'Anpassung eintragen'} hint="Am Tag der ersten Einbeziehung gehört sie zum erworbenen Eigenkapital" onClose={onClose} footer={<Footer form="valuation" busy={save.isPending} ready={ready} onClose={onClose} onRemove={row ? () => remove.mutate({ clientId, id: row.id }) : undefined} />}>
      <Form id="valuation" className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId, id: row?.id, bodyId: form.bodyId, day: form.day!, text: form.text, debit: form.debit, credit: form.credit, amount: form.amount!, lasting: form.lasting, years: form.years, wear: form.years ? form.wear : null })}>
        <Fields>
          <Field label="In den Büchern von"><Select value={form.bodyId} onChange={(bodyId) => set({ bodyId })} options={data.companies.map((c) => ({ value: c.id, label: c.name }))} /></Field>
          <Field label="Wirkt ab"><DateInput value={form.day} onChange={(day) => set({ day })} /></Field>
        </Fields>
        <Field label="Was wird angepasst?"><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
        <Fields>
          <Field label="Soll"><Combobox value={form.debit} onChange={(debit) => set({ debit })} options={options} placeholder="Zeile wählen" /></Field>
          <Field label="Haben"><Combobox value={form.credit} onChange={(credit) => set({ credit })} options={options} placeholder="Zeile wählen" /></Field>
          <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Verteilt über Jahre" hint="Leer lassen, wenn der Betrag nicht abgeschrieben oder aufgelöst wird."><NumberInput value={form.years} onChange={(years) => set({ years })} /></Field>
          {Boolean(form.years) && <Field label="Jährlicher Betrag in Zeile"><Combobox value={form.wear} onChange={(wear) => set({ wear })} options={options.filter((o) => o.note === sides.r)} placeholder="Zum Beispiel Abschreibungen" /></Field>}
        </Fields>
        {!form.years && <Switch checked={form.lasting} onChange={(lasting) => set({ lasting })} label="Bleibt in den folgenden Jahren" hint="Ertrag und Aufwand daraus gehen im nächsten Jahr ins Eigenkapital." />}
      </Form>
    </Dialog>
  )
}

function Stocks({ group, data, end }: { group: GroupData; data: Links; end: string }) {
  const mayWrite = useCan('abschluss:write')
  const [stock, setStock] = useState<GroupData['stocks'][number] | 'new' | null>(null)
  const nameOf = (id: number) => group.companies.find((c) => c.id === id)?.name ?? ''
  const positions = Object.fromEntries(data.rows.filter((r) => /^aktiva\.(A\.II?|B\.I)\./.test(r.position)).map((r) => [r.position, r.label]))
  return (
    <Card flush className="overflow-hidden" title={`Bestände aus Lieferungen untereinander zum ${formatDate(end)}`} actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setStock('new')}>Bestand</Button>}>
      <Table
        rows={group.stocks.filter((s) => s.year === end)} rowKey={(s) => s.id} onRow={mayWrite ? setStock : undefined}
        empty={<Empty title="Keine Bestände eingetragen">Hat ein Aufgabenträger der Kommune etwas geliefert oder gebaut, das am Jahresende noch in ihrer Bilanz steht, steckt darin sein Gewinn (§ 304 HGB). Tragen Sie den Restwert für jedes Jahr ein, in dem er noch da ist.</Empty>}
        columns={[{ key: 'seller', label: 'Geliefert von', value: (s) => nameOf(s.sellerId) }, { key: 'buyer', label: 'Liegt bei', value: (s) => nameOf(s.buyerId) }, { key: 'position', label: 'Posten', wide: true, value: (s) => positions[s.position] ?? s.position }, { key: 'amount', label: 'Restwert', type: 'money' }, { key: 'margin', label: 'Gewinnanteil', type: 'number', wide: true, render: (s) => percent(s.margin, 2) }, { key: 'profit', label: 'Fällt weg', type: 'money', value: (s) => Math.round((s.amount * s.margin) / 100) }]}
      />
      {stock && <StockForm group={group} end={end} positions={positions} stock={stock === 'new' ? null : stock} onClose={() => setStock(null)} />}
    </Card>
  )
}

/** Which row of the municipality a position of a company goes to. */
function Mapping({ scope: { clientId }, data }: { scope: TownScope; data: Links }) {
  const mayWrite = useCan('abschluss:write')
  const [editing, setEditing] = useState<Links['map'][number] | null>(null)
  const [row, setRow] = useState('')
  const save = api.public.saveGroupRow.useMutation({ success: 'Zuordnung gespeichert', onSuccess: () => setEditing(null) })
  const label = (key: string) => data.rows.find((r) => r.key === key)?.label ?? 'Keine Zeile'
  const open = (m: Links['map'][number]) => (setRow(m.row), setEditing(m))
  const send = (key: string | null) => editing && save.mutate({ clientId, bodyId: editing.clientId, position: editing.id, row: key })
  const side = editing?.id.startsWith('aktiva') ? 'a' : editing?.id.startsWith('passiva') ? 'p' : 'r'
  return (
    <Details label="Zuordnung" open={data.map.some((m) => !m.row)}>
      <Card flush className="overflow-hidden" title="Posten der Aufgabenträger in den Zeilen der Kommune">
        <Table
          rows={data.map} rowKey={(m) => `${m.clientId}-${m.id}`} onRow={mayWrite ? open : undefined} empty={<Empty title="Noch keine Zahlen" />}
          columns={[{ key: 'name', label: 'Aufgabenträger', value: (m) => data.companies.find((c) => c.id === m.clientId)?.name ?? '' }, { key: 'label', label: 'Posten nach HGB' }, { key: 'row', label: 'Zeile der Kommune', render: (m) => <span className="inline-flex gap-2 items-center whitespace-normal">{m.row ? label(m.row) : <Badge tone="warn">Keine Zeile</Badge>}{m.own && <Badge>Geändert</Badge>}</span> }, { key: 'amount', label: 'Betrag', type: 'money', wide: true, value: (m) => (m.id.startsWith('aktiva') ? m.amount : -m.amount) }]}
        />
      </Card>
      {editing && (
        <Dialog open title={editing.label} hint={`${data.companies.find((c) => c.id === editing.clientId)?.name}, ${formatEuro(Math.abs(editing.amount))}`} onClose={() => setEditing(null)} footer={<Footer form="mapping" busy={save.isPending} ready={Boolean(row)} onClose={() => setEditing(null)} onRemove={editing.own ? () => send(null) : undefined} />}>
          <Form id="mapping" onSubmit={() => send(row)}><Field label="Zeile der Kommune"><Combobox value={row} onChange={setRow} options={data.rows.filter((r) => r.side === side).map((r) => ({ value: r.key, label: r.label }))} /></Field></Form>
        </Dialog>
      )}
    </Details>
  )
}
