import { FileText, Plus } from 'lucide-react'
import { useState } from 'react'
import { addDays, formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { AccountInput, Button, Card, Dialog, Field, Form, Money, NumberInput, Select, Table } from '../../kit/index.ts'
import { useSave } from './HelperForms.tsx'
import { useYear } from './parts.tsx'

interface Terms {
  account: string
  debit: number
  credit: number
  count: '30/360' | 'act/365'
}
type Scale = Out<'closing', 'accountScales'>['list'][number]
const percent = (n: number) => `${n.toLocaleString('de-DE')} %`

/** Current accounts of partners and shareholders with the interest of every balance (Zinsstaffel). */
export function AccountInterest({ input }: { input: { accounts: Terms[] } }) {
  const { key, may } = useYear()
  const { data } = api.closing.accountScales.use(key)
  const { save, busy } = useSave('accountInterest')
  const [current, setCurrent] = useState<{ index: number; terms: Terms } | null>(null)
  if (!data) return null
  const add = (account = '') => setCurrent({ index: input.accounts.length, terms: { account, debit: 0, credit: 0, count: '30/360' } })
  const put = (terms: Terms | null) => {
    const accounts = [...input.accounts]
    accounts.splice(current!.index, 1, ...(terms ? [terms] : []))
    save({ accounts })
    setCurrent(null)
  }
  return (
    <>
      <Card title="Konten" flush actions={<>{data.list.length > 0 && <Button size="sm" icon={FileText} href={`/api/closing/${key.clientId}/${key.fiscalYearId}/zinsstaffel.pdf`}>Zinsstaffel</Button>}{may && <Button size="sm" icon={Plus} onClick={() => add()}>Konto</Button>}</>}>
        <Table rows={data.list} rowKey={(x) => x.account} onRow={may ? (x) => setCurrent({ index: input.accounts.findIndex((a) => a.account === x.account), terms: { account: x.account, ...x.rates } }) : undefined} empty={<p className="px-4 pb-4 text-muted">Noch kein Konto wird verzinst.</p>} columns={[
          { key: 'name', label: 'Konto', render: (x) => <><span className="text-muted">{x.account}</span> {x.name}</> }, { key: 'rate', label: 'Schuld, Guthaben', width: 140, wide: true, render: (x) => `${percent(x.rates.debit)}, ${percent(x.rates.credit)}` },
          { key: 'debit', label: 'Zinsen zu zahlen', type: 'money', width: 130, total: true }, { key: 'credit', label: 'gutzuschreiben', type: 'money', width: 126, total: true },
        ]} />
        {may && data.more.length > 0 && <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-t border-line"><span className="text-sm text-muted">Hinterlegt bei den Personen:</span>{data.more.map((m) => <Button key={m.account} size="sm" onClick={() => add(m.account)}>{m.account} {m.person}</Button>)}</div>}
      </Card>
      {data.list.map((x) => <Rows key={x.account} scale={x} />)}
      {current && <TermsDialog terms={current.terms} fresh={current.index === input.accounts.length} busy={busy} onSave={put} onClose={() => setCurrent(null)} />}
    </>
  )
}

const Rows = ({ scale }: { scale: Scale }) => (
  <Card title={`Zinsstaffel ${scale.account}`} flush>
    <Table rows={scale.rows} rowKey={(r) => r.from} columns={[
      { key: 'from', label: 'ab', width: 110, render: (r) => formatDate(addDays(r.from, 1)) }, { key: 'balance', label: 'Saldo', type: 'number', render: (r) => <><Money cents={Math.abs(r.balance)} /> {r.balance < 0 ? 'Haben' : 'Soll'}</> },
      { key: 'days', label: 'Tage', type: 'number', width: 80 }, { key: 'number', label: 'Zinszahl', type: 'number', width: 110, wide: true }, { key: 'interest', label: 'Zinsen', type: 'money', width: 110, total: true },
    ]} />
  </Card>
)

function TermsDialog({ terms, fresh, busy, onSave, onClose }: { terms: Terms; fresh: boolean; busy: boolean; onSave: (terms: Terms | null) => void; onClose: () => void }) {
  const [form, setForm] = useState(terms)
  const set = (change: Partial<Terms>) => setForm({ ...form, ...change })
  return (
    <Dialog open onClose={onClose} title={fresh ? 'Konto verzinsen' : `Konto ${terms.account}`}
      footer={<>{!fresh && <Button look="danger" className="mr-auto" onClick={() => onSave(null)}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="interest" busy={busy}>Übernehmen</Button></>}>
      <Form id="interest" onSubmit={() => onSave(form)} className="grid gap-3">
        <Field label="Konto"><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account })} /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Zinssatz auf Schulden in %" hint="Saldo im Soll"><NumberInput digits={3} value={form.debit || null} onChange={(v) => set({ debit: v ?? 0 })} /></Field>
          <Field label="Zinssatz auf Guthaben in %" hint="Saldo im Haben"><NumberInput digits={3} value={form.credit || null} onChange={(v) => set({ credit: v ?? 0 })} /></Field>
          <Field label="Zinstage"><Select value={form.count} onChange={(count) => set({ count })} options={{ '30/360': '30 Tage im Monat, 360 im Jahr', 'act/365': 'Genau, 365 im Jahr' }} /></Field>
        </div>
      </Form>
    </Dialog>
  )
}
