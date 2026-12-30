import { Plus } from 'lucide-react'
import { useState } from 'react'
import { addMonths } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { AccountInput, Button, Card, Checkbox, confirm, DateInput, Dialog, Field, Form, MoneyInput, NumberInput, Select, Table, TextArea, TextInput } from '../../kit/index.ts'
import { Hint, useYear } from './parts.tsx'

type Data = Out<'closing', 'provisions'>
type Line = Data['list'][number]

/** Schedule of provisions: opening, used, released, added, interest both ways, closing. */
export function Provisions() {
  const { key, may } = useYear()
  const { data } = api.closing.provisions.use(key)
  const [current, setCurrent] = useState<Line | 'new' | null>(null)
  if (!data) return null
  const money = (name: 'opening' | 'used' | 'released' | 'added' | 'interest' | 'discount' | 'closing', label: string, wide = true) => ({ key: name, label, type: 'money' as const, total: true, wide, width: 94 })
  return (
    <>
      <Card title="Rückstellungsspiegel" flush actions={may && <Button size="sm" icon={Plus} onClick={() => setCurrent('new')}>Rückstellung</Button>}>
        <Table rows={data.list} rowKey={(l) => l.id} onRow={may ? (l) => setCurrent(l) : undefined} empty={<p className="px-4 pb-4 text-muted">Noch keine Rückstellung. Üblich sind Abschlusskosten, Urlaub und Aufbewahrung.</p>} columns={[
          { key: 'name', label: 'Bezeichnung' }, money('opening', 'Anfang'), money('used', 'Verbrauch'), money('released', 'Auflösung'), money('added', 'Zuführung'), money('interest', 'Aufzinsung'), ...(data.list.some((l) => l.discount) ? [money('discount', 'Abzinsung')] : []), money('closing', 'Ende', false),
        ]} />
      </Card>
      {current && <ProvisionDialog data={data} line={current === 'new' ? null : current} onClose={() => setCurrent(null)} />}
    </>
  )
}

const taxRules = { same: 'wie Handelsbilanz', discount: 'mit 5,5 % abgezinst', none: 'nicht erlaubt' }
function ProvisionDialog({ data, line, onClose }: { data: Data; line: Line | null; onClose: () => void }) {
  const { key, year } = useYear()
  const first = data.kinds[0]!
  const [item, setItem] = useState(line ? { name: line.name, kind: line.kind, account: line.account, expenseAccount: line.expenseAccount, yearly: line.yearly, taxRule: line.taxRule, note: line.note } : { name: first.label, kind: first.key, account: first.account, expenseAccount: first.expenseAccount, yearly: first.yearly, taxRule: first.taxRule, note: null as string | null })
  const [form, setForm] = useState(line?.input ?? { opening: 0, used: 0, usedBooked: false, need: 0, due: null as string | null, rate: null as number | null, note: null as string | null })
  const save = api.closing.saveProvision.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.closing.removeProvision.useMutation({ success: 'Entfernt', onSuccess: onClose })
  const choose = (kind: string) => {
    const k = data.kinds.find((x) => x.key === kind)!
    const own = data.kinds.some((x) => x.label === item.name) || !item.name
    setItem({ ...item, kind, account: k.account, expenseAccount: k.expenseAccount, yearly: k.yearly, taxRule: k.taxRule, name: own ? k.label : item.name })
  }
  const long = form.due !== null && form.due > addMonths(year.end, 12)
  return (
    <Dialog open onClose={onClose} size="lg" title={line ? line.name : 'Neue Rückstellung'}
      footer={<>{line && <Button look="danger" className="mr-auto" onClick={async () => { if (await confirm({ title: 'Rückstellung entfernen?', text: line.name, action: 'Entfernen', danger: true })) remove.mutate({ ...key, id: line.id }) }}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="provision" busy={save.isPending}>Speichern</Button></>}>
      <Form id="provision" onSubmit={() => save.mutate({ ...key, id: line?.id, item: { ...item, kind: item.kind as never }, year: { opening: form.opening, used: form.used, usedBooked: form.usedBooked, need: form.need, due: form.due, rate: form.rate, note: form.note } })} className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Art"><Select value={item.kind} onChange={choose} options={data.kinds.map((k) => ({ value: k.key, label: k.label }))} /></Field>
          <Field label="Bezeichnung"><TextInput value={item.name} onChange={(name) => setItem({ ...item, name })} /></Field>
          <Field label="Rückstellungskonto"><AccountInput only="ledger" value={item.account} onChange={(account) => setItem({ ...item, account })} /></Field>
          <Field label="Aufwandskonto"><AccountInput only="ledger" value={item.expenseAccount} onChange={(expenseAccount) => setItem({ ...item, expenseAccount })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Stand am Jahresanfang" hint={line && line.opening && !line.input.opening ? 'aus dem Vorjahr' : undefined}><MoneyInput value={form.opening || null} onChange={(v) => setForm({ ...form, opening: v ?? 0 })} /></Field>
          <Field label="Verbraucht im Jahr"><MoneyInput value={form.used || null} onChange={(v) => setForm({ ...form, used: v ?? 0 })} /></Field>
          <Field label="Benötigt am Jahresende" hint="Erfüllungsbetrag mit Preissteigerung"><MoneyInput value={form.need || null} onChange={(v) => setForm({ ...form, need: v ?? 0 })} /></Field>
        </div>
        <Checkbox checked={form.usedBooked} onChange={(usedBooked) => setForm({ ...form, usedBooked })} label="Der Verbrauch ist schon auf dem Rückstellungskonto gebucht" />
        <Checkbox checked={item.yearly} onChange={(yearly) => setItem({ ...item, yearly })} label="Jedes Jahr neu, der Rest des Vorjahres wird aufgelöst" />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Fällig am" hint="Über ein Jahr: wird abgezinst (§ 253 Abs. 2 HGB)"><DateInput reference={year.end} value={form.due} onChange={(due) => setForm({ ...form, due })} /></Field>
          {long && <Field label="Zinssatz in %" hint={line?.suggestedRate ? `Bundesbank: ${line.suggestedRate.toLocaleString('de-DE', { minimumFractionDigits: 2 })}` : 'Leer: Satz der Bundesbank'}><NumberInput digits={2} value={form.rate} onChange={(rate) => setForm({ ...form, rate })} /></Field>}
          <Field label="In der Steuerbilanz"><Select value={item.taxRule} onChange={(taxRule) => setItem({ ...item, taxRule })} options={taxRules} /></Field>
        </div>
        <Field label="Berechnung und Begründung"><TextArea rows={3} value={form.note} onChange={(note) => setForm({ ...form, note })} /></Field>
        {item.kind === 'archive' && <Hint>Steuerlich wird nicht abgezinst, weil die Aufbewahrung sofort beginnt (§ 6 Abs. 1 Nr. 3a Buchst. e EStG). Mehr als der Wert der Handelsbilanz ist aber nicht erlaubt (R 6.11 Abs. 3 EStR).</Hint>}
        {item.kind === 'onerous' && <Hint>Rückstellungen für drohende Verluste sind steuerlich verboten (§ 5 Abs. 4a EStG). Der Unterschied wird nur in der Handelsbilanz gebucht.</Hint>}
      </Form>
    </Dialog>
  )
}
