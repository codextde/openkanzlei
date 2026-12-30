import { useState } from 'react'
import { MoreHorizontal, Plus } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { FIRST_YEAR, KEY_YEAR } from '~/core/tax/property/tables.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, confirm, cx, DateInput, Dialog, Field, Fields, Form, Menu, MoneyInput, NumberInput, Segmented, Table, TextInput } from '../../kit/index.ts'
import { type Detail, useRights } from './shared.tsx'

type Notice = Out<'propertyTax', 'get'>['notices'][number]
const NAMES = { value: 'Wertbescheid', base: 'Messbescheid', tax: 'Grundsteuerbescheid' } as const

function Verdict({ n }: { n: Notice }) {
  if (n.own === null) return <span className="text-faint">Kein Vergleich möglich</span>
  if (n.agrees) return <Badge tone="good">Stimmt</Badge>
  return <span className="text-bad whitespace-nowrap">{formatEuro(Math.abs(n.difference!))} zu {n.difference! > 0 ? 'hoch' : 'niedrig'}</span>
}

/** Entered notices against the own calculation. */
export function Notices({ data }: { data: Detail }) {
  const client = useClient()
  const { mayWrite, mayFile } = useRights()
  const [edit, setEdit] = useState<Notice | 'new' | null>(null)
  const target = { clientId: client.id, propertyId: data.property.id }
  const close = api.propertyTax.closeNotice.useMutation()
  const remove = api.propertyTax.removeNotice.useMutation({ success: 'Bescheid gelöscht' })
  const drop = async (n: Notice) => (await confirm({ title: `${NAMES[n.kind]} ${n.year} löschen?`, text: 'Die Frist für den Rechtsbehelf wird abgeschlossen.', action: 'Löschen', danger: true })) && remove.mutate({ ...target, id: n.id })
  return (
    <Card flush title="Bescheide" actions={mayWrite && data.notices.length > 0 && <Button size="sm" icon={Plus} onClick={() => setEdit('new')}>Bescheid</Button>}>
      {data.notices.length === 0 ? (
        <div className="px-4 pb-4 grid gap-3 justify-items-start"><p className="text-muted">Tragen Sie die Beträge aus Wert-, Mess- und Grundsteuerbescheid ein. Das Programm zeigt, ob sie zur eigenen Berechnung passen, und überwacht die Frist.</p>{mayWrite && <Button size="sm" icon={Plus} onClick={() => setEdit('new')}>Bescheid</Button>}</div>
      ) : (
        <Table rows={data.notices} rowKey={(n) => n.id} columns={[
          { key: 'kind', label: 'Bescheid', render: (n) => <div className="py-1"><div>{NAMES[n.kind]} {n.year}</div><div className="text-sm text-muted">vom {formatDate(n.date)}</div><div className="md:hidden"><Verdict n={n} /></div></div> },
          { key: 'amount', label: 'Laut Bescheid', type: 'money' },
          { key: 'own', label: 'Berechnet', type: 'money', wide: true },
          { key: 'difference', label: 'Vergleich', wide: true, value: (n) => n.difference, render: (n) => <Verdict n={n} /> },
          { key: 'status', label: 'Stand', wide: true, sortable: false, render: (n) => (n.status === 'accepted' ? <span className="text-muted">Geprüft</span> : n.status === 'objection' ? <Badge tone="accent">Rechtsbehelf</Badge> : <span className={cx(n.objectionEnd < today() ? 'text-faint' : 'text-warn')}>{n.objectionEnd < today() ? 'Frist war' : 'Frist'} {formatDate(n.objectionEnd)}</span>) },
          { key: 'menu', label: '', width: 44, sortable: false, render: (n) => mayWrite && (
            <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
              mayFile && n.status === 'open' && { label: 'Geprüft, in Ordnung', onSelect: () => close.mutate({ ...target, id: n.id, status: 'accepted' }) },
              mayFile && n.status === 'open' && { label: 'Rechtsbehelf eingelegt', onSelect: () => close.mutate({ ...target, id: n.id, status: 'objection' }) },
              mayFile && n.status !== 'open' && { label: 'Wieder öffnen', onSelect: () => close.mutate({ ...target, id: n.id, status: 'open' }) },
              { label: 'Ändern', onSelect: () => setEdit(n) },
              { label: 'Löschen', danger: true, onSelect: () => void drop(n) },
            ]} />
          ) },
        ]} />
      )}
      {edit && <NoticeDialog data={data} row={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </Card>
  )
}

function NoticeDialog({ data, row, onClose }: { data: Detail; row: Notice | null; onClose: () => void }) {
  const client = useClient()
  const kinds = data.property.state === 'HE' && data.view.statement?.facts.kind !== 'farm' ? (['base', 'tax'] as const) : (['value', 'base', 'tax'] as const)
  const [kind, setKind] = useState<Notice['kind']>(row?.kind ?? kinds.find((k) => !data.notices.some((n) => n.kind === k)) ?? 'tax')
  const [year, setYear] = useState<number | null>(row?.year ?? (kind === 'value' ? KEY_YEAR : kind === 'base' ? FIRST_YEAR : data.view.year))
  const [date, setDate] = useState<string | null>(row?.date ?? null)
  const [amount, setAmount] = useState<number | null>(row?.amount ?? null)
  const [rate, setRate] = useState<number | null>(row?.rate ?? data.view.rate)
  const [note, setNote] = useState(row?.note ?? '')
  const save = api.propertyTax.saveNotice.useMutation({ success: 'Bescheid gespeichert', onSuccess: onClose })
  const pick = (k: Notice['kind']) => { setKind(k); setYear(k === 'value' ? KEY_YEAR : k === 'base' ? FIRST_YEAR : data.view.year) }
  const own = year !== null && year <= data.view.year ? (kind === 'value' ? data.view.assessment?.value : kind === 'base' ? data.view.assessment?.base : year === data.view.year ? data.view.tax : null) : null
  return (
    <Dialog open onClose={onClose} title={row ? 'Bescheid ändern' : 'Bescheid eintragen'} hint={data.property.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="notice" disabled={!date || amount === null || !year} busy={save.isPending}>Speichern</Button></>}>
      <Form id="notice" className="grid gap-5" onSubmit={() => date && amount !== null && year && save.mutate({ clientId: client.id, propertyId: data.property.id, id: row?.id, kind, year, date, amount, rate: kind === 'tax' ? rate : null, note: note || null })}>
        <div className="overflow-x-auto"><Segmented label="Art des Bescheids" value={kind} onChange={pick} items={kinds.map((k) => ({ value: k, label: NAMES[k] }))} /></div>
        <Fields columns={2}>
          <Field label={kind === 'value' ? 'Festgestellt auf den 1. Januar' : kind === 'base' ? 'Gilt ab 1. Januar' : 'Für das Jahr'}><NumberInput digits={0} value={year} onChange={setYear} /></Field>
          <Field label="Datum des Bescheids"><DateInput value={date} onChange={setDate} /></Field>
          <Field label={kind === 'value' ? 'Festgestellter Wert' : kind === 'base' ? 'Messbetrag' : 'Grundsteuer im Jahr'} hint={own != null ? `Eigene Berechnung: ${formatEuro(own)}` : undefined}><MoneyInput value={amount} onChange={setAmount} /></Field>
          {kind === 'tax' && <Field label="Hebesatz in %"><NumberInput digits={2} value={rate === null ? null : rate / 100} onChange={(n) => setRate(n === null ? null : Math.round(n * 100))} /></Field>}
          <Field label="Notiz" className="sm:col-span-2"><TextInput value={note} onChange={setNote} /></Field>
        </Fields>
        {kind === 'tax' && <p className="text-muted">Mit dem Speichern entstehen die Zahlungstermine des Jahres. Den richtigen Rechtsbehelf und seine Frist nennt die Belehrung im Bescheid; das Programm rechnet mit einem Monat.</p>}
      </Form>
    </Dialog>
  )
}
