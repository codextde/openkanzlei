import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Combobox, cx, Empty, Field, Form, Money, MoneyInput, Select, Spinner, Split, TextInput } from '../../kit/index.ts'

type Change = { path: string; value: number | null }

/** What would the tax be, if: change some amounts of a return without touching it. */
export function Variants() {
  const client = useClient()
  const { data: list } = api.taxes.returns.use({ clientId: client.id })
  const returns = (list?.rows ?? []).filter((r) => r.kind === 'est' || r.kind === 'kst')
  const [chosen, setChosen] = useState<number | null>(null)
  if (!list) return <Spinner />
  const id = chosen ?? returns[0]?.id
  const partnership = list.kinds.includes('fest') && !list.kinds.includes('est')
  if (!id) return <Card><Empty title={partnership ? 'Eine Personengesellschaft zahlt keine Einkommensteuer' : 'Noch keine Steuererklärung'} action={!partnership && <Button href="/steuern">Zu den Steuererklärungen</Button>}>{partnership ? 'Vergleichen lässt sich die Steuer bei den Beteiligten.' : 'Der Vergleich rechnet mit den Angaben einer Erklärung. Legen Sie zuerst eine an.'}</Empty></Card>
  return <Compare key={id} id={id} picker={<Field label="Ausgangspunkt" className="max-w-80"><Select value={id} onChange={setChosen} options={returns.map((r) => ({ value: r.id, label: r.title }))} /></Field>} />
}

function Compare({ id, picker }: { id: number; picker: ReactNode }) {
  const client = useClient()
  const mayWrite = useCan('steuern:write')
  const { data } = api.taxes.variants.use({ clientId: client.id, id })
  const [changes, setChanges] = useState<Change[]>([])
  const [current, setCurrent] = useState<{ id: number; name: string } | null>(null)
  const [name, setName] = useState('')
  const [settled, setSettled] = useState<Change[]>([])
  useEffect(() => {
    const timer = setTimeout(() => setSettled(changes), 350)
    return () => clearTimeout(timer)
  }, [changes])
  const { data: result } = api.taxes.compare.use({ clientId: client.id, id, changes: settled })
  const save = api.taxes.saveVariant.useMutation({ success: 'Variante gespeichert', onSuccess: (o) => setCurrent({ id: o.id, name }) })
  const remove = api.taxes.removeVariant.useMutation({ onSuccess: () => (setCurrent(null), setName(''), setChanges([])) })
  const options = useMemo(() => (data?.fields ?? []).filter((f) => !changes.some((c) => c.path === f.path)).map((f) => ({ value: f.path, label: `${f.label} (${f.where})`, note: f.value ? formatEuro(f.value) : undefined })), [data, changes])
  if (!data || !result) return <Spinner />
  const field = (path: string) => data.fields.find((f) => f.path === path)
  const load = (v: Out<'taxes', 'variants'>['saved'][number]) => (setChanges(v.changes.map((c) => ({ path: c.path, value: Number(c.value) }))), setCurrent(v), setName(v.name))
  const difference = result.then.total - result.now.total
  return (
    <Split side={
      <Card title="Gespeicherte Varianten">
        {data.saved.length === 0 && <p className="text-muted">Noch keine.</p>}
        <ul className="grid gap-1">
          {data.saved.map((v) => (
            <li key={v.id} className={cx('flex items-center gap-1 rounded-md pl-2.5', current?.id === v.id ? 'bg-accent-soft' : 'hover:bg-hover')}>
              <button type="button" className="flex-1 min-w-0 text-left py-1.5" onClick={() => load(v)}>
                <span className="block">{v.name}</span>
                <span className="block text-sm text-muted">{v.difference === null ? 'Passt nicht mehr zur Erklärung' : v.difference === 0 ? 'Gleiche Steuer' : `${formatEuro(Math.abs(v.difference))} ${v.difference > 0 ? 'mehr' : 'weniger'}`}</span>
              </button>
              {mayWrite && <Button size="sm" look="quiet" icon={X} aria-label="Variante löschen" onClick={() => remove.mutate({ clientId: client.id, id: v.id })} />}
            </li>
          ))}
        </ul>
      </Card>
    }>
      {picker}
      <Card title="Was sich ändert">
        <div className="grid gap-2">
          {changes.map((c, i) => (
            <div key={c.path} className="grid grid-cols-[minmax(0,1fr)_104px_140px_34px] items-center gap-3">
              <div className="min-w-0 leading-snug">{field(c.path)?.label ?? 'Eintrag gibt es nicht mehr'}<span className="block text-sm text-muted">{field(c.path)?.where}</span></div>
              <Money cents={field(c.path)?.value} className="text-right text-muted" />
              <MoneyInput aria-label="Neuer Betrag" autoFocus={c.value === null} value={c.value} onChange={(value) => setChanges(changes.map((x, n) => (n === i ? { ...x, value } : x)))} />
              <Button look="quiet" icon={X} aria-label="Nicht mehr ändern" onClick={() => setChanges(changes.filter((_, n) => n !== i))} />
            </div>
          ))}
          <Combobox key={changes.length} aria-label="Betrag ändern" placeholder="Betrag suchen, zum Beispiel Gewinn, Bruttoarbeitslohn, Spenden" value="" options={options} onChange={(path) => path && setChanges([...changes, { path, value: null }])} />
        </div>
      </Card>
      <Card flush title={difference === 0 ? 'Gleiche Steuer' : `${formatEuro(Math.abs(difference))} ${difference > 0 ? 'mehr' : 'weniger'} Steuer`}>
        <table className="grid-table">
          <thead><tr><th /><th className="text-right!">Bisher</th><th className="text-right!">Variante</th><th className="text-right! hidden sm:table-cell">Unterschied</th></tr></thead>
          <tbody>
            {(result.now.headline.length > result.then.headline.length ? result.now : result.then).headline.map(({ label }) => <Row key={label} label={label} now={amountOf(result.now, label)} then={amountOf(result.then, label)} />)}
          </tbody>
          <tfoot><Row label="Steuern zusammen" now={result.now.total} then={result.then.total} /></tfoot>
        </table>
        <p className="px-4 py-3 text-sm text-muted">Verglichen wird die Steuer selbst, ohne Vorauszahlungen und Lohnsteuer. Sozialabgaben sind nicht enthalten.</p>
      </Card>
      {mayWrite && (
        <Form className="flex flex-wrap items-end gap-2" onSubmit={() => save.mutate({ clientId: client.id, id, variant: current?.id, name, changes: changes.map((c) => ({ path: c.path, value: c.value ?? 0 })) })}>
          <Field label="Als Variante merken" className="w-72"><TextInput value={name} onChange={setName} placeholder="Zum Beispiel: Zweites Auto im Betrieb" /></Field>
          <Button type="submit" disabled={!name.trim() || !changes.length} busy={save.isPending}>{current ? 'Ändern' : 'Speichern'}</Button>
          {current && <Button look="quiet" onClick={() => (setCurrent(null), setName(''), setChanges([]))}>Neue Variante</Button>}
        </Form>
      )}
    </Split>
  )
}

const Row = ({ label, now, then }: { label: string; now: number; then: number }) => (
  <tr>
    <td>{label}</td>
    <td className="text-right"><Money cents={now} /></td>
    <td className="text-right"><Money cents={then} /></td>
    <td className="text-right hidden sm:table-cell">{then !== now && <Money cents={then - now} />}</td>
  </tr>
)

const amountOf = (burden: Out<'taxes', 'compare'>['now'], label: string) => burden.headline.find((h) => h.label === label)?.amount ?? 0
