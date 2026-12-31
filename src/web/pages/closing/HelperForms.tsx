import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { entityOf, phrase } from '~/core/closing/entity.ts'
import { sum } from '~/core/money.ts'
import { api } from '../../api.ts'
import { Button, Card, Checkbox, DateInput, Field, Form, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import { useYear } from './parts.tsx'

type Key = 'inventory' | 'deferredTax' | 'appropriation' | 'privateUse' | 'currency' | 'ownGoods' | 'accountInterest' | 'cashLimit'
export function useSave(key: Key) {
  const { key: year } = useYear()
  const save = api.closing.saveHelper.useMutation({ success: 'Gespeichert und neu berechnet' })
  return { busy: save.isPending, save: (input: object) => save.mutate({ ...year, key, input: input as Record<string, unknown> }) }
}

interface Count {
  kind: string
  value: number
  note: string
}
export function InventoryForm({ input }: { input: { counts: Count[] } }) {
  const { key, may } = useYear()
  const { data: kinds } = api.closing.stockKinds.use(key)
  const { save, busy } = useSave('inventory')
  const [counts, setCounts] = useState<Record<string, { value: number | null; note: string }>>(() => Object.fromEntries(input.counts.map((c) => [c.kind, { value: c.value, note: c.note }])))
  return (
    <Card title="Bestand laut Inventur">
      <Form onSubmit={() => save({ counts: Object.entries(counts).flatMap(([kind, c]) => (c.value === null ? [] : [{ kind, value: c.value, note: c.note }])) })} className="grid gap-2">
        {Object.entries(kinds ?? {}).map(([kind, label]) => {
          const c = counts[kind] ?? { value: null, note: '' }
          const set = (change: Partial<typeof c>) => setCounts({ ...counts, [kind]: { ...c, ...change } })
          return (
            <div key={kind} className="grid gap-2 sm:grid-cols-[220px_140px_1fr] items-center">
              <span>{label}</span><MoneyInput aria-label={`Wert ${label}`} disabled={!may} value={c.value} onChange={(value) => set({ value })} /><TextInput aria-label={`Hinweis ${label}`} disabled={!may} placeholder="Zähldatum, Bewertung, Abwertung" maxLength={200} value={c.note} onChange={(note) => set({ note })} />
            </div>
          )
        })}
        {may && <div><Button type="submit" busy={busy}>Bestand übernehmen</Button></div>}
      </Form>
    </Card>
  )
}

interface DeferredInput {
  reversal: number | null
  lossCorporate: number
  lossTrade: number
  showAsset: boolean
  voluntary: boolean
}
export function DeferredTaxForm({ input }: { input: DeferredInput }) {
  const { may, year } = useYear()
  const { save, busy } = useSave('deferredTax')
  const [form, setForm] = useState(input)
  return (
    <Card title="Angaben">
      <Form onSubmit={() => save(form)} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Umkehr der Unterschiede im Jahr"><NumberInput digits={0} disabled={!may} placeholder={String(Number(year.end.slice(0, 4)) + 1)} value={form.reversal} onChange={(reversal) => setForm({ ...form, reversal })} /></Field>
          <Field label="Nutzbarer Verlust Körperschaftsteuer"><MoneyInput disabled={!may} value={form.lossCorporate || null} onChange={(v) => setForm({ ...form, lossCorporate: v ?? 0 })} /></Field>
          <Field label="Nutzbarer Verlust Gewerbesteuer"><MoneyInput disabled={!may} value={form.lossTrade || null} onChange={(v) => setForm({ ...form, lossTrade: v ?? 0 })} /></Field>
        </div>
        <Checkbox disabled={!may} checked={form.voluntary} onChange={(voluntary) => setForm({ ...form, voluntary })} label="Auch als kleine Gesellschaft ansetzen" />
        <Checkbox disabled={!may} checked={form.showAsset} onChange={(showAsset) => setForm({ ...form, showAsset })} label="Aktivüberhang ausweisen (Wahlrecht, mit Ausschüttungssperre § 268 Abs. 8 HGB)" />
        {may && <div><Button type="submit" busy={busy}>Neu berechnen</Button></div>}
      </Form>
    </Card>
  )
}

type Share = 'whole' | 'excess'
export function CashLimitForm({ input }: { input: { share: Share } }) {
  const { may } = useYear()
  const { save } = useSave('cashLimit')
  return (
    <Card title="Was nicht abziehbar ist">
      <div className="grid gap-2">
        <Select aria-label="Was nicht abziehbar ist" className="max-w-96" disabled={!may} value={input.share} onChange={(share) => save({ share })} options={[{ value: 'whole', label: 'Alles, was bar bezahlt wurde' }, { value: 'excess', label: 'Nur der Teil über 10.000 €' }]} />
        <p className="text-sm text-muted">Das Gesetz sagt nicht ausdrücklich, ob der ganze Betrag oder nur der Teil über der Grenze gemeint ist. Die Begründung (BT-Drs. 21/9139, S. 127 f.) spricht für den ganzen Betrag. Die Vorsteuer bleibt abziehbar, § 15 Abs. 1a UStG nennt diesen Fall nicht.</p>
      </div>
    </Card>
  )
}

interface AppropriationInput {
  legalReserve: boolean
  toLegal: number
  toReserve: number
  distributions: { date: string; amount: number; kind: 'previous' | 'advance' }[]
}
export function AppropriationForm({ input }: { input: AppropriationInput }) {
  const { may, year, client } = useYear()
  const { save, busy } = useSave('appropriation')
  const [form, setForm] = useState(input)
  const set = (index: number, change: Partial<AppropriationInput['distributions'][number]>) => setForm({ ...form, distributions: form.distributions.map((d, i) => (i === index ? { ...d, ...change } : d)) })
  const reserve = client.legalForm === 'ug' || client.legalForm === 'ag'
  const e = entityOf(client)
  // Profit before the year is over: only GmbH and UG may pay it out (§ 59 AktG, § 19 GenG).
  const kinds = [{ value: 'previous' as const, label: 'Für das Vorjahr' }, ...(e.form === 'gmbh' || e.form === 'ug' ? [{ value: 'advance' as const, label: 'Vorab für dieses Jahr' }] : [])]
  return (
    <Card title="Beschlüsse">
      <Form onSubmit={() => save({ ...form, distributions: form.distributions.filter((d) => d.amount > 0) })} className="grid gap-3">
        {reserve && <Checkbox disabled={!may} checked={form.legalReserve} onChange={(legalReserve) => setForm({ ...form, legalReserve })} label={client.legalForm === 'ug' ? 'Gesetzliche Rücklage bilden, ein Viertel des Überschusses (§ 5a Abs. 3 GmbHG)' : 'Gesetzliche Rücklage bilden (§ 150 AktG)'} />}
        {e.form === 'eg' && <Field label="In die gesetzliche Rücklage laut Satzung" className="max-w-72"><MoneyInput disabled={!may} value={form.toLegal || null} onChange={(v) => setForm({ ...form, toLegal: v ?? 0 })} /></Field>}
        <Field label={phrase(e, 'In andere {reserves}')} className="max-w-56"><MoneyInput disabled={!may} value={form.toReserve || null} onChange={(v) => setForm({ ...form, toReserve: v ?? 0 })} /></Field>
        {form.distributions.map((d, i) => (
          <div key={i} className="grid gap-2 grid-cols-[1fr_1fr_auto] sm:grid-cols-[1.4fr_130px_150px_auto] items-end">
            <Field label="Ausschüttung" className="max-sm:col-span-3"><Select disabled={!may} value={d.kind} onChange={(kind) => set(i, { kind })} options={kinds} /></Field>
            <Field label="Beschluss"><DateInput disabled={!may} reference={year.end} value={d.date} onChange={(date) => set(i, { date: date ?? year.end })} /></Field>
            <Field label="Betrag"><MoneyInput disabled={!may} value={d.amount || null} onChange={(v) => set(i, { amount: v ?? 0 })} /></Field>
            {may && <Button icon={X} look="quiet" aria-label="Ausschüttung entfernen" onClick={() => setForm({ ...form, distributions: form.distributions.filter((_, n) => n !== i) })} />}
          </div>
        ))}
        {may && (
          <div className="flex flex-wrap gap-2">
            {e.owners && <Button icon={Plus} onClick={() => setForm({ ...form, distributions: [...form.distributions, { date: year.end, amount: 0, kind: 'previous' }] })}>Ausschüttung</Button>}
            <Button type="submit" busy={busy}>Neu berechnen</Button>
          </div>
        )}
        {sum(form.distributions.map((d) => d.amount)) > 0 && <p className="text-sm text-muted">Bescheinigungen und die Anmeldung der Kapitalertragsteuer entstehen unter Steuern.</p>}
      </Form>
    </Card>
  )
}
