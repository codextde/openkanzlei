import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, DateInput, Field, Fields, Menu, MoneyInput, NumberInput, Select, Table, TextInput } from '../../kit/index.ts'
import { FormDialog, LiquidInput, PersonInput, type PersonValue, type TownScope } from './shared.tsx'

type Good = Out<'public', 'goods'>[number]
type Sale = Out<'public', 'sales'>[number]
const kinds: Record<Sale['kind'], string> = { onSite: 'Versteigerung vor Ort', online: 'Versteigerung im Internet', free: 'Verkauf aus freier Hand' }
function goodState(g: Good) {
  if (g.status === 'sold') return <Badge tone="good">Verkauft für {formatEuro(g.price!)}</Badge>
  if (g.status === 'released') return <Badge>Freigegeben {formatDate(g.endedOn!)}</Badge>
  if (!g.open) return <Badge tone="good">Gezahlt, bitte freigeben</Badge>
  return g.saleDay ? <Badge tone="accent">Termin {formatDate(g.saleDay)}</Badge> : <Badge tone="warn">Gepfändet</Badge>
}
/** Things the officer seized, and what becomes of them. */
export function Goods({ scope, may, reference }: { scope: TownScope; may: boolean; reference?: string }) {
  const { clientId, info } = scope
  const { data: goods } = api.public.goods.use({ clientId, reference })
  const { data: sales } = api.public.sales.use({ clientId, reference })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [asked, setAsked] = useState<'sell' | 'release' | { sale: Sale; step: 'finish' | 'cancel' } | null>(null)
  if (!goods?.length) return null
  const chosen = goods.filter((g) => selected.has(g.id))
  const one = chosen[0]?.reference
  const free = (g: Good) => g.status === 'seized' && !g.saleId
  const close = () => { setAsked(null); setSelected(new Set()) }
  const open = (id: number | null) => id && window.open(documentUrl(clientId, id), '_blank')
  return (
    <>
      <Card title="Gepfändete Sachen" flush actions={may && goods.some(free) && <><Button size="sm" disabled={!chosen.length} onClick={() => setAsked('release')}>Freigeben</Button>{info.further.sale && <Button size="sm" look="primary" disabled={!chosen.length} onClick={() => setAsked('sell')}>Verwerten</Button>}</>}>
        <Table<Good>
          rows={goods} rowKey={(g) => g.id} height={320} selection={may ? { selected, onChange: setSelected, disabled: (g) => !free(g) || (one !== undefined && g.reference !== one) } : undefined}
          columns={[
            { key: 'name', label: 'Sache', render: (g) => <span className="block py-1">{g.name}<span className="block text-sm text-muted">{g.person}, {g.taken ? 'mitgenommen' : 'mit Siegel vor Ort'}</span></span> },
            { key: 'seizedOn', label: 'Gepfändet am', type: 'date', wide: true }, { key: 'value', label: 'Gewöhnlicher Wert', type: 'money', wide: true }, { key: 'state', label: 'Stand', sortable: false, render: goodState },
          ]}
        />
      </Card>
      {sales && sales.length > 0 && (
        <Card title="Verwertung" flush>
          <Table<Sale>
            rows={sales} rowKey={(s) => s.id} height={320}
            columns={[
              { key: 'nr', label: 'Nr.', width: 60 }, { key: 'kind', label: 'Art', value: (s) => kinds[s.kind], render: (s) => <span className="block py-1">{kinds[s.kind]}<span className="block text-sm text-muted">{s.name}, {s.place}</span></span> },
              { key: 'day', label: 'Termin', type: 'date', wide: true }, { key: 'proceeds', label: 'Erlös', type: 'money', wide: true }, { key: 'surplus', label: 'Überschuss', type: 'money', wide: true },
              { key: 'state', label: 'Stand', sortable: false, render: (s) => s.status === 'done' ? <Badge tone="good">Abgerechnet</Badge> : s.status === 'cancelled' ? <Badge>Aufgehoben</Badge> : <Badge tone="accent">Geplant</Badge> },
              { key: 'x', label: '', sortable: false, width: 60, render: (s) => <Menu trigger={(props) => <Button size="sm" look="quiet" aria-label={`Verwertung ${s.nr} bearbeiten`} {...props}>…</Button>} items={[
                { label: 'Anordnung ansehen', onSelect: () => open(s.documentId) }, s.noticeId !== null && { label: 'Bekanntmachung ansehen', onSelect: () => open(s.noticeId) }, s.statementId !== null && { label: 'Abrechnung ansehen', onSelect: () => open(s.statementId) },
                may && s.status === 'planned' && { label: 'Erlös eintragen', onSelect: () => setAsked({ sale: s, step: 'finish' }) }, may && s.status === 'planned' && { label: 'Termin aufheben', onSelect: () => setAsked({ sale: s, step: 'cancel' }) },
              ]} /> },
            ]}
          />
        </Card>
      )}
      {asked === 'sell' && <SellDialog scope={scope} goods={chosen} onClose={close} />}
      {asked === 'release' && <ReleaseDialog scope={scope} goods={chosen} onClose={close} />}
      {asked && typeof asked === 'object' && (asked.step === 'finish' ? <FinishDialog scope={scope} sale={asked.sale} onClose={close} /> : <CancelDialog scope={scope} sale={asked.sale} onClose={close} />)}
    </>
  )
}

const platforms = { 'www.zoll-auktion.de': 'www.zoll-auktion.de', 'www.justiz-auktion.de': 'www.justiz-auktion.de' }
function SellDialog({ scope: { clientId, day }, goods, onClose }: { scope: TownScope; goods: Good[]; onClose: () => void }) {
  const from = goods.map((g) => g.from).sort().at(-1)!
  const [form, setForm] = useState({ kind: 'online' as Sale['kind'], day: (from > day ? from : day) as string | null, time: '10:00', place: '', platform: 'www.zoll-auktion.de' as keyof typeof platforms, reason: '', officer: '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const plan = api.public.planSale.useMutation({ success: (r) => `Anordnung ${r.nr} liegt bereit`, onSuccess: onClose })
  const early = form.day !== null && form.day < from
  const place = form.kind === 'online' ? form.platform : form.place
  const total = goods.reduce((n, g) => n + g.value, 0)
  return (
    <FormDialog title="Gepfändete Sachen verwerten" hint={`${goods.length} ${goods.length === 1 ? 'Sache' : 'Sachen'} von ${goods[0]!.person}, gewöhnlicher Wert ${formatEuro(total)}`} action="Anordnen" busy={plan.isPending} disabled={!form.day || place.trim().length < 3 || form.officer.trim().length < 3 || ((early || form.kind === 'free') && form.reason.trim().length < 10)} onClose={onClose}
      onSubmit={() => plan.mutate({ clientId, ids: goods.map((g) => g.id), kind: form.kind, date: day, day: form.day!, time: form.kind === 'free' ? null : form.time, place, reason: form.reason || null, officer: form.officer })}>
      <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind: kind ?? form.kind })} options={kinds} /></Field>
      <Fields><Field label="Am" hint={`Eine volle Woche nach der Pfändung, ab ${formatDate(from)}`}><DateInput min={day} value={form.day} onChange={(v) => set({ day: v })} /></Field>{form.kind !== 'free' && <Field label={form.kind === 'online' ? 'Beginn' : 'Uhrzeit'}><TextInput type="time" value={form.time} onChange={(time) => set({ time })} /></Field>}</Fields>
      {form.kind === 'online' ? <Field label="Plattform"><Select value={form.platform} onChange={(platform) => set({ platform: platform ?? form.platform })} options={platforms} /></Field> : <Field label="Ort"><TextInput value={form.place} onChange={(v) => set({ place: v })} /></Field>}
      <Field label="Wer führt sie durch"><TextInput value={form.officer} onChange={(officer) => set({ officer })} /></Field>
      {(early || form.kind === 'free') && <Field label="Begründung" hint={form.kind === 'free' ? 'Zum Beispiel: Antrag der Person, oder in der Versteigerung reichte kein Gebot' : 'Zustimmung der Person, drohender Wertverlust oder zu teure Aufbewahrung'}><TextInput value={form.reason} onChange={(reason) => set({ reason })} /></Field>}
      <Callout>{form.kind === 'free' ? 'Die schriftliche Anordnung liegt danach bei den Schreiben des Falls.' : 'Anordnung und Bekanntmachung liegen danach bei den Schreiben des Falls. Die Bekanntmachung nennt die Person nicht. Bitte hängen Sie sie aus oder veröffentlichen Sie sie.'}</Callout>
    </FormDialog>
  )
}

function FinishDialog({ scope: { clientId, day, info }, sale: s, onClose }: { scope: TownScope; sale: Sale; onClose: () => void }) {
  const [form, setForm] = useState({ date: day as string | null, prices: s.goods.map((g) => ({ id: g.id, price: null as number | null, buyer: '' })), hours: null as number | null, fee: undefined as number | null | undefined, expense: null as number | null, account: info.cash, other: { partnerId: null, person: null } as PersonValue, toOther: 'debtor' as 'debtor' | 'other' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const { data: numbers } = api.public.saleNumbers.use({ clientId, id: s.id, date: form.date ?? day, prices: form.prices.map((p) => p.price ?? 0), hours: form.hours ?? 0 })
  const finish = api.public.finishSale.useMutation({ success: (r) => r.surplus ? `Abgerechnet, ${formatEuro(r.surplus)} Überschuss stehen zur Auszahlung` : 'Abgerechnet', onSuccess: onClose })
  const fee = form.fee === undefined ? (numbers?.fee ?? null) : form.fee
  const total = form.prices.reduce((n, p) => n + (p.price ?? 0), 0)
  const surplus = numbers ? Math.max(0, total - numbers.owed - (fee ?? 0) - (form.expense ?? 0)) : 0
  const price = (id: number, change: Partial<(typeof form.prices)[number]>) => set({ prices: form.prices.map((p) => (p.id === id ? { ...p, ...change } : p)), fee: undefined })
  return (
    <FormDialog title={`Erlös der Verwertung ${s.nr}`} hint={`${s.name}, ${numbers ? `${formatEuro(numbers.owed)} offen` : ''}`} action="Abrechnen" busy={finish.isPending} disabled={!form.date || !numbers || form.prices.some((p) => p.price && p.buyer.trim().length < 2) || (surplus > 0 && form.toOther === 'other' && !form.other.partnerId)} onClose={onClose}
      onSubmit={() => finish.mutate({ clientId, id: s.id, date: form.date!, account: form.account, fee: fee ?? 0, expense: form.expense ?? 0, prices: form.prices, surplusTo: form.toOther === 'other' ? form.other.partnerId : null })}>
      <Fields><Field label="Verkauft am"><DateInput min={s.day} value={form.date} onChange={(date) => set({ date })} /></Field><Field label="Geld kommt auf"><LiquidInput info={info} value={form.account} onChange={(account) => set({ account })} /></Field></Fields>
      {s.goods.map((g, k) => <Fields key={g.id}><Field label={g.name} hint={`Leer: nicht verkauft. Gewöhnlicher Wert ${formatEuro(g.value)}`}><MoneyInput value={form.prices[k]!.price} onChange={(v) => price(g.id, { price: v })} /></Field><Field label="Käufer"><TextInput value={form.prices[k]!.buyer} onChange={(buyer) => price(g.id, { buyer })} /></Field></Fields>)}
      <Fields><Field label="Gebühr" hint={numbers?.feeLaw || undefined}><MoneyInput value={fee} onChange={(v) => set({ fee: v })} /></Field><Field label="Auslagen" hint="Transport, Lagerung, Plattform"><MoneyInput value={form.expense} onChange={(expense) => set({ expense })} /></Field>{numbers?.hours && <Field label="Dauer in Stunden" hint="Ab der vierten Stunde kostet es mehr"><NumberInput digits={2} min={0} max={24} value={form.hours} onChange={(hours) => set({ hours, fee: undefined })} /></Field>}</Fields>
      {surplus > 0 && <>
        <Field label={`Überschuss von ${formatEuro(surplus)} an`} hint="Waren die Sachen auch für andere gepfändet, geht er an diese Stelle oder an die Hinterlegungsstelle des Amtsgerichts."><Select value={form.toOther} onChange={(v) => set({ toOther: v ?? 'debtor' })} options={{ debtor: s.name, other: 'Eine andere Stelle' }} /></Field>
        {form.toOther === 'other' && <PersonInput label="Stelle" value={form.other} onChange={(other) => set({ other })} />}
      </>}
    </FormDialog>
  )
}

function CancelDialog({ scope: { clientId, day }, sale: s, onClose }: { scope: TownScope; sale: Sale; onClose: () => void }) {
  const { data: numbers } = api.public.saleNumbers.use({ clientId, id: s.id, date: day, prices: [] })
  const [reason, setReason] = useState('')
  const [own, setFee] = useState<number | null | undefined>(undefined)
  const cancel = api.public.cancelSale.useMutation({ success: 'Termin aufgehoben. Die Sachen bleiben gepfändet, bis Sie sie freigeben.', onSuccess: onClose })
  const fee = own === undefined ? (numbers?.averted ?? null) : own
  return (
    <FormDialog size="sm" title="Termin aufheben" hint={`${s.name}, ${formatDate(s.day)}`} action="Aufheben" busy={cancel.isPending} disabled={reason.trim().length < 3} onClose={onClose} onSubmit={() => cancel.mutate({ clientId, id: s.id, date: day, reason, fee: fee ?? 0 })}>
      <Field label="Grund"><TextInput value={reason} onChange={setReason} /></Field>
      <Field label="Gebühr" hint={numbers?.averted ? `Zahlt die Person kurz vorher, bleibt ein Teil der Gebühr (${numbers.feeLaw}). Haben Sie noch nichts vorbereitet, setzen Sie sie auf null.` : undefined}><MoneyInput value={fee} onChange={setFee} /></Field>
    </FormDialog>
  )
}

function ReleaseDialog({ scope: { clientId, day }, goods, onClose }: { scope: TownScope; goods: Good[]; onClose: () => void }) {
  const [reason, setReason] = useState(goods[0]!.open ? '' : 'Die Forderung ist gezahlt.')
  const release = api.public.releaseGoods.useMutation({ success: 'Freigegeben, das Schreiben liegt bereit', onSuccess: onClose })
  return (
    <FormDialog size="sm" title="Sachen freigeben" hint={goods.map((g) => g.name).join(', ')} action="Freigeben" busy={release.isPending} disabled={reason.trim().length < 3} onClose={onClose} onSubmit={() => release.mutate({ clientId, ids: goods.map((g) => g.id), date: day, reason })}>
      <Field label="Grund"><TextInput value={reason} onChange={setReason} /></Field>
    </FormDialog>
  )
}
