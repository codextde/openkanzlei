import { Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { AccountInput, Button, Card, Checkbox, DateInput, Dialog, Field, Form, MoneyInput, NumberInput, Table, TextInput } from '../../kit/index.ts'
import { useSave } from './HelperForms.tsx'
import { Hint, useYear } from './parts.tsx'

type Data = Out<'closing', 'currencies'>
interface Own {
  account: string
  currency: string
  /** null: kept in euro after all. */
  foreign: number | null
  due: string | null
}
interface Input {
  rates: Record<string, number>
  accounts: Own[]
  lasting: Record<string, boolean>
}
const rate = (value: number) => value.toLocaleString('de-DE', { minimumFractionDigits: 4, maximumFractionDigits: 6 })

/** Money, claims and debts in another currency at the rate of the closing day (§ 256a HGB). */
export function Currencies({ input }: { input: Input }) {
  const { key, year, may } = useYear()
  const { data } = api.closing.currencies.use(key)
  const { save, busy } = useSave('currency')
  const [current, setCurrent] = useState<Own | null>(null)
  if (!data) return null
  const put = (old: Own, next: Own | null) => {
    save({ ...input, accounts: [...input.accounts.filter((a) => a.account !== old.account || a.currency !== old.currency), ...(next ? [next] : [])] })
    setCurrent(null)
  }
  return (
    <>
      {data.rates.length > 0 && <Rates key={JSON.stringify(data.rates)} rates={data.rates} busy={busy} onSave={(rates) => save({ ...input, rates })} />}
      <Card title="Posten in fremder Währung" flush actions={may && <Button size="sm" icon={Plus} onClick={() => setCurrent({ account: '', currency: 'USD', foreign: 0, due: null })}>Konto</Button>}>
        <Table rows={data.lines} rowKey={(l) => l.key} onRow={may ? (l) => l.key.startsWith('account:') && setCurrent(l) : undefined} empty={<p className="px-4 pb-4 text-muted">Am {formatDate(year.end)} ist nichts in fremder Währung offen.</p>} columns={[
          { key: 'name', label: 'Posten', render: (l) => <>{l.name} <span className="text-muted">{l.doc1 ?? l.account}{l.long && ', über ein Jahr'}</span></> },
          { key: 'foreign', label: 'Betrag', type: 'number', width: 140, render: (l) => `${formatCents(l.foreign)} ${l.currency}` },
          { key: 'cost', label: 'Bisher in Euro', type: 'money', width: 116, total: true }, { key: 'hgb', label: 'Handelsbilanz', type: 'money', width: 116, value: (l) => l.value?.hgb ?? null, total: true }, { key: 'tax', label: 'Steuerbilanz', type: 'money', width: 116, value: (l) => l.value?.tax ?? null, total: true, wide: true },
          { key: 'lasting', label: 'Verlust', width: 120, wide: true, render: (l) => l.value && l.value.closing < l.cost ? <span onClick={(e) => e.stopPropagation()}><Checkbox disabled={!may || busy} checked={l.lasting} onChange={(lasting) => save({ ...input, lasting: { ...input.lasting, [l.key]: lasting } })} label="steuerlich" /></span> : null },
        ]} />
      </Card>
      {data.lines.length > 0 && <Hint>Bis zu einer Restlaufzeit von einem Jahr zählt der Kurs am Stichtag in beide Richtungen, darüber nur ein Verlust. In der Steuerbilanz sind Gewinne nie und Verluste nur anzusetzen, wenn sie voraussichtlich bleiben (§ 6 Abs. 1 Nr. 2 und 3 EStG). Am ersten Tag des Folgejahres geht die Bewertung wieder zurück.</Hint>}
      {current && <AccountDialog item={current} known={input.accounts.some((a) => a.account === current.account && a.currency === current.currency)} found={current.account !== ''} busy={busy} onSave={(next) => put(current, next)} onClose={() => setCurrent(null)} />}
    </>
  )
}

function Rates({ rates, busy, onSave }: { rates: Data['rates']; busy: boolean; onSave: (rates: Record<string, number>) => void }) {
  const { key, year, may } = useYear()
  const load = api.closing.loadRates.useMutation({ success: 'Kurse geholt' })
  const [own, setOwn] = useState<Record<string, number | null>>(() => Object.fromEntries(rates.map((r) => [r.currency, r.source === 'own' ? r.rate : null])))
  return (
    <Card title={`Kurse am ${formatDate(year.end)}`} actions={may && <Button size="sm" busy={load.isPending} onClick={() => load.mutate(key)}>Kurse der EZB holen</Button>}>
      <Form onSubmit={() => onSave(Object.fromEntries(Object.entries(own).filter((e): e is [string, number] => Boolean(e[1]))))} className="flex flex-wrap items-start gap-3">
        {rates.map((r) => (
          <Field key={r.currency} label={`${r.currency} für 1 €`} hint={r.source === 'own' ? 'eigener Kurs' : r.source === 'ecb' ? `EZB, ${formatDate(r.date)}` : 'Kurs fehlt'} className="w-40">
            <NumberInput digits={6} disabled={!may} placeholder={r.source === 'ecb' ? rate(r.rate!) : '1,0000'} value={own[r.currency]} onChange={(v) => setOwn({ ...own, [r.currency]: v })} />
          </Field>
        ))}
        {may && <Button type="submit" busy={busy} className="mt-[22px]">Übernehmen</Button>}
      </Form>
    </Card>
  )
}

function AccountDialog({ item, known, found, busy, onSave, onClose }: { item: Own; known: boolean; found: boolean; busy: boolean; onSave: (item: Own | null) => void; onClose: () => void }) {
  const { year } = useYear()
  const [form, setForm] = useState<Own>({ account: item.account, currency: item.currency, foreign: item.foreign, due: item.due })
  const set = (change: Partial<Own>) => setForm({ ...form, ...change })
  return (
    <Dialog open onClose={onClose} title="Konto in fremder Währung" hint="Bankguthaben, Darlehen oder Forderung mit dem Stand laut Kontoauszug"
      footer={<>{known ? <Button look="quiet" className="mr-auto" onClick={() => onSave(null)}>Stand aus den Buchungen</Button> : found && <Button look="quiet" className="mr-auto" onClick={() => onSave({ ...form, foreign: null })}>Wird in Euro geführt</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="currency" busy={busy}>Übernehmen</Button></>}>
      <Form id="currency" onSubmit={() => onSave({ ...form, foreign: form.foreign ?? 0 })} className="grid gap-3">
        <Field label="Konto"><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account })} /></Field>
        <div className="grid gap-3 sm:grid-cols-[110px_1fr_1fr]">
          <Field label="Währung"><TextInput value={form.currency} maxLength={3} onChange={(currency) => set({ currency: currency.toUpperCase() })} /></Field>
          <Field label={`Stand am ${formatDate(year.end)}`} hint="Schulden mit Minus"><MoneyInput value={form.foreign || null} onChange={(v) => set({ foreign: v ?? 0 })} /></Field>
          <Field label="Fällig am" hint="leer: jederzeit"><DateInput reference={year.end} value={form.due} onChange={(due) => set({ due })} /></Field>
        </div>
      </Form>
    </Dialog>
  )
}
