import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { type GoodsKind, goodsKinds, goodsMargin, isFlat, marginLimit, marginOf } from '~/core/vat/margin.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Button, Callout, DateInput, Dialog, Field, Fields, Form, MoneyInput, Select, Switch, TextInput } from '../../kit/index.ts'
import type { Item } from './Goods.tsx'

const sources: Record<Item['source'], string> = { private: 'Privatperson', exempt: 'Unternehmer, steuerfrei verkauft', small: 'Kleinunternehmer', dealer: 'Händler mit Differenzbesteuerung', import: 'Selbst eingeführt (Einfuhr)', taxed: 'Künstler oder Händler mit Umsatzsteuer' }

type How = 'money' | 'open' | 'none'
/** Where the money comes from or goes to: cash and bank, an open account, or booked elsewhere (null). Empty: still to be chosen. */
export function ContraFields({ value, onChange, side }: { value: string | null; onChange: (contra: string | null) => void; side: 'buy' | 'sell' }) {
  const client = useClient()
  const { data } = api.ledger.accounts.use({ clientId: client.id })
  const person = side === 'buy' ? 'supplier' : 'customer'
  const [how, setHow] = useState<How>(() => (value === null ? 'none' : data?.find((a) => a.nr === value)?.kind === person ? 'open' : 'money'))
  return (
    <>
      <Field label={side === 'buy' ? 'Bezahlt' : 'Bekommen'}>
        <Select value={how} onChange={(h) => (setHow(h), onChange(h === 'none' ? null : ''))} options={{ money: 'Bar oder über die Bank', open: side === 'buy' ? 'Noch offen beim Lieferanten' : 'Noch offen beim Kunden', none: 'Ist schon gebucht' }} />
      </Field>
      {how !== 'none' && <Field label={how === 'money' ? 'Kasse oder Bank' : side === 'buy' ? 'Lieferant' : 'Kunde'}><AccountInput only={how === 'money' ? 'money' : person} value={value} onChange={onChange} /></Field>}
    </>
  )
}

const Buttons = ({ form, label, busy, disabled, onClose }: { form: string; label: string; busy: boolean; disabled?: boolean; onClose: () => void }) => <><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form={form} busy={busy} disabled={disabled}>{label}</Button></>

export function ItemDialog({ item, total, onClose }: { item: Item | null; total: boolean; onClose: () => void }) {
  const client = useClient()
  const seesStock = useCan('auftrag:read')
  const articles = api.invoicing.articles.use(seesStock ? { clientId: client.id } : false)
  const accounts = api.ledger.accounts.use({ clientId: client.id })
  const [form, setForm] = useState(() => ({
    number: item?.number ?? '', name: item?.name ?? '', kind: item?.kind ?? ('used' as GoodsKind), source: item?.source ?? ('private' as Item['source']), lot: item?.lot ?? false, flat: item?.flat ?? false, boughtOn: item?.boughtOn ?? (today() as string | null), price: item?.price ?? (null as number | null),
    inputTax: item?.inputTax ?? 0, inputRate: item?.inputRate ?? null, seller: item?.seller ?? '', contra: item ? item.contra : ('' as string | null), doc1: item?.doc1 ?? '', articleId: item?.articleId ?? null, documentId: item?.documentId ?? null, note: item?.note ?? '',
  }))
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const save = api.margin.saveItem.useMutation({ success: item ? 'Geändert. Die Buchungen sind angepasst.' : 'Eingetragen.', onSuccess: onClose })
  const stocked = articles.data?.filter((a) => a.stock) ?? []
  const special = form.source === 'import' || form.source === 'taxed'
  const { boughtOn } = form
  if (!accounts.data) return null
  return (
    <Dialog open size="lg" onClose={onClose} title={item ? item.name : 'Ankauf eintragen'} hint={item?.number} footer={<Buttons form="margin-item" label="Speichern" busy={save.isPending} disabled={!form.name.trim() || !boughtOn || (form.price === null && !form.flat) || form.contra === ''} onClose={onClose} />}>
      <Form id="margin-item" className="grid gap-4" onSubmit={() => boughtOn && save.mutate({ clientId: client.id, id: item?.id, item: { ...form, boughtOn, price: form.price ?? 0, seller: form.seller || null, doc1: form.doc1 || null, note: form.note || null } })}>
        <Fields>
          <Field label="Gegenstand"><TextInput value={form.name} onChange={(name) => set({ name })} placeholder="VW Golf 1.5, Erstzulassung 03/2021" maxLength={200} autoFocus={!item} /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind, ...(kind === 'used' ? { source: special ? 'private' : form.source } : {}), ...(kind === 'art' ? {} : { flat: false, lot: form.lot && total }) })} options={Object.fromEntries(Object.entries(goodsKinds).map(([k, v]) => [k, v.label])) as Record<GoodsKind, string>} /></Field>
          <Field label="Gekauft am"><DateInput value={form.boughtOn} onChange={(boughtOn) => set({ boughtOn })} /></Field>
          <Field label="Einkaufspreis" hint={form.lot ? 'Für den ganzen Posten' : undefined}><MoneyInput value={form.price} min={0} onChange={(price) => set({ price })} /></Field>
          <Field label="Gekauft von"><Select value={form.source} onChange={(source) => set({ source })} options={(Object.keys(sources) as Item['source'][]).filter((s) => form.kind !== 'used' || (s !== 'import' && s !== 'taxed')).map((s) => ({ value: s, label: sources[s] }))} /></Field>
          <Field label="Name des Verkäufers"><TextInput value={form.seller} onChange={(seller) => set({ seller })} maxLength={200} /></Field>
          <ContraFields side="buy" value={form.contra} onChange={(contra) => set({ contra })} />
          <Field label="Beleg"><TextInput value={form.doc1} onChange={(doc1) => set({ doc1 })} placeholder="Nummer des Kaufvertrags" maxLength={36} /></Field>
          {stocked.length > 0 && !form.lot && <Field label="Im Lager als"><Select value={form.articleId} empty="Nicht im Lager" onChange={(articleId) => set({ articleId: articleId || null })} options={stocked.map((a) => ({ value: a.id, label: `${a.number} ${a.name}` }))} /></Field>}
          {special && <Field label={form.source === 'import' ? 'Einfuhrumsatzsteuer darin' : 'Umsatzsteuer darin'}><MoneyInput value={form.inputTax} min={0} onChange={(v) => set({ inputTax: v ?? 0 })} /></Field>}
          {special && <Field label="Steuersatz beim Einkauf"><Select value={form.inputRate} onChange={(inputRate) => set({ inputRate })} options={[{ value: 19, label: '19 %' }, { value: 7, label: '7 %' }]} /></Field>}
        </Fields>
        {(total || form.kind === 'art') && <Switch checked={form.lot} onChange={(lot) => set({ lot, articleId: null })} label="Posten für einen Gesamtpreis" hint={form.kind === 'art' ? 'Eine Sammlung, die Sie in Teilen verkaufen. Was ein Teil gekostet hat, ist dann unbekannt.' : 'Zum Beispiel ein Nachlass, den Sie in Teilen verkaufen. Jedes Teil muss unter der Grenze bleiben.'} />}
        {form.kind === 'art' && !form.lot && <Switch checked={form.flat} onChange={(flat) => set({ flat })} label="Einkaufspreis lässt sich nicht ermitteln" hint="Das kommt nur ausnahmsweise vor und muss sich belegen lassen. Haben Sie ihn nur nicht aufgeschrieben, schätzen Sie ihn (Abschnitt 25a.1 Abs. 11a UStAE)." />}
        {form.kind === 'art' && (form.lot || form.flat || form.price !== null) && isFlat({ ...form, price: form.price ?? 0 }, boughtOn ?? today()) && <p className="text-muted">Beim Verkauf sind 30 % des Verkaufspreises zu versteuern (§ 25a Abs. 3 Satz 2 UStG). Das schreibt das Gesetz bei Kunstgegenständen vor, wenn der Einkaufspreis unbekannt ist oder ohne Umsatzsteuer höchstens {formatEuro(marginLimit(boughtOn ?? today()))} beträgt.</p>}
        {special && <Callout title="Erklärung nötig">Die Differenzbesteuerung gilt hier nur, wenn Sie sie dem Finanzamt für mindestens zwei Jahre erklärt haben (§ 25a Abs. 2 UStG). Die Steuer aus dem Einkauf ziehen Sie dann nicht ab.</Callout>}
        <Field label="Bemerkung"><TextInput value={form.note} onChange={(note) => set({ note })} maxLength={500} /></Field>
      </Form>
    </Dialog>
  )
}

export function SellDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({ date: today() as string | null, price: null as number | null, rate: null as 19 | 7 | null, buyer: '', contra: '' as string | null, doc1: '' })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const save = api.margin.sell.useMutation({ success: 'Verkauf eingetragen und gebucht.', onSuccess: onClose })
  const accounts = api.ledger.accounts.use({ clientId: client.id })
  const { date, price } = form
  const flat = isFlat(item, date ?? today())
  const margin = price !== null && form.rate === null && (flat || !item.lot) ? marginOf(goodsMargin(price, item.price, flat)) : null
  if (!accounts.data) return null
  return (
    <Dialog open onClose={onClose} title={`${item.name} verkaufen`} hint={item.lot ? 'Ein Teil des Postens' : `Eingekauft für ${formatEuro(item.price)}`} footer={<Buttons form="margin-sale" label="Eintragen" busy={save.isPending} disabled={!date || !price || form.contra === ''} onClose={onClose} />}>
      <Form id="margin-sale" className="grid gap-4" onSubmit={() => date && price && save.mutate({ clientId: client.id, sale: { ...form, date, price, itemId: item.id, buyer: form.buyer || null, doc1: form.doc1 || null } })}>
        <Fields>
          <Field label="Verkauft am"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
          <Field label="Verkaufspreis"><MoneyInput value={form.price} min={1} onChange={(price) => set({ price })} /></Field>
          <ContraFields side="sell" value={form.contra} onChange={(contra) => set({ contra })} />
          <Field label="Käufer"><TextInput value={form.buyer} onChange={(buyer) => set({ buyer })} maxLength={200} /></Field>
          <Field label="Beleg"><TextInput value={form.doc1} onChange={(doc1) => set({ doc1 })} maxLength={36} /></Field>
          <Field label="Umsatzsteuer"><Select value={form.rate ?? 0} onChange={(rate) => set({ rate: rate === 0 ? null : (rate as 19 | 7) })} options={[{ value: 0, label: 'Aus der Differenz' }, { value: 19, label: '19 % aus dem vollen Preis' }, ...(item.kind === 'used' ? [] : [{ value: 7, label: '7 % aus dem vollen Preis' }])]} /></Field>
        </Fields>
        {margin && <p className="text-muted">{flat ? '30 % des Preises sind' : 'Differenz'} {formatEuro(margin.gross)}, darin {formatEuro(margin.tax)} Umsatzsteuer.{margin.gross === 0 && ' Bei einem Verlust fällt keine an.'}</p>}
        {form.rate !== null && <p className="text-muted">Verzicht für dieses Stück (§ 25a Abs. 8 UStG). Lohnt sich, wenn der Käufer Unternehmer ist und die Vorsteuer abziehen will. Dafür braucht er eine Rechnung.</p>}
      </Form>
    </Dialog>
  )
}

export function TakeBackDialog({ item, deal, onClose }: { item: Item; deal: Item['deals'][number]; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const save = api.margin.takeBack.useMutation({ success: 'Der Verkauf ist zurückgenommen, das Stück wieder da.', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Käufer gibt es zurück" hint={`${item.name}, ${formatEuro(deal.price)}`} footer={<Buttons form="margin-back" label="Zurücknehmen" busy={save.isPending} disabled={!date} onClose={onClose} />}>
      <Form id="margin-back" className="grid gap-4" onSubmit={() => date && save.mutate({ clientId: client.id, saleId: deal.saleId, date })}>
        <Field label="Zurück am" hint="Die Steuer geht in diesem Zeitraum zurück."><DateInput value={date} onChange={setDate} /></Field>
      </Form>
    </Dialog>
  )
}

export function GoneDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const client = useClient()
  const [on, setOn] = useState<string | null>(today())
  const [why, setWhy] = useState<'lost' | 'private'>('lost')
  const save = api.margin.setGone.useMutation({ success: 'Ausgebucht.', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Nicht mehr da" hint={item.name} footer={<Buttons form="margin-gone" label="Speichern" busy={save.isPending} disabled={!on} onClose={onClose} />}>
      <Form id="margin-gone" className="grid gap-4" onSubmit={() => on && save.mutate({ clientId: client.id, id: item.id, gone: { on, why } })}>
        <Field label="Grund"><Select value={why} onChange={setWhy} options={{ lost: 'Gestohlen, zerstört oder weggeworfen', private: 'Privat entnommen' }} /></Field>
        <Field label="Seit"><DateInput value={on} onChange={setOn} /></Field>
        {why === 'private' && <p className="text-muted">Aus einem Einkauf ohne Vorsteuer entsteht durch die Entnahme keine Umsatzsteuer (§ 3 Abs. 1b Satz 2 UStG). Den Wert für die Einkommensteuer buchen Sie im Journal.</p>}
      </Form>
    </Dialog>
  )
}

export function SettingsDialog({ year, total, settings, onClose }: { year: number; total: boolean; settings: Out<'margin', 'goods'>['settings']; onClose: () => void }) {
  const client = useClient()
  const method = api.margin.setMethod.useMutation({ success: 'Gespeichert. Die Steuer ist neu gerechnet.', onSuccess: onClose })
  const declare = api.margin.declare.useMutation({ success: 'Gespeichert.' })
  const kind = (key: 'art' | 'collector', label: string) => {
    const known = settings.declared[key]
    return <Switch key={key} checked={Boolean(known && known.from <= year && (known.until === null || known.until >= year))} disabled={declare.isPending} label={label} hint={known ? `Erklärt ab ${known.from}${known.until ? ` bis ${known.until}` : ''}` : 'Für selbst eingeführte oder mit Umsatzsteuer gekaufte Stücke'}
      onChange={(on) => declare.mutate({ clientId: client.id, kind: key, years: on ? { from: known?.from ?? year, until: null } : known && known.from < year - 1 ? { from: known.from, until: year - 1 } : null })} />
  }
  return (
    <Dialog open onClose={onClose} title="Einstellungen" hint={`Differenzbesteuerung ab ${year}`} footer={<Button onClick={onClose}>Schließen</Button>}>
      <div className="grid gap-5">
        <Switch checked={total} disabled={method.isPending} onChange={(on) => method.mutate({ clientId: client.id, year, total: on })} label={`Gesamtdifferenz für Einkaufspreise bis ${formatEuro(marginLimit(`${year}-12-31`))}`} hint="Versteuert wird je Zeitraum die Summe der Verkäufe abzüglich der Einkäufe. Teurere Stücke rechnen immer einzeln." />
        <p className="text-muted">Wechseln dürfen Sie nur zu Beginn eines Kalenderjahres (Abschnitt 25a.1 Abs. 14 UStAE). Mit der Gesamtdifferenz können Sie für ein Stück nicht auf die Differenzbesteuerung verzichten.</p>
        <div className="grid gap-3">
          <h3 className="font-medium">Erklärung an das Finanzamt (§ 25a Abs. 2 UStG)</h3>
          {kind('art', 'Kunstgegenstände')}{kind('collector', 'Sammlungsstücke und Antiquitäten')}
          <p className="text-muted">Die Erklärung gilt mindestens zwei Kalenderjahre. Abgeben müssen Sie sie selbst, spätestens mit der ersten Voranmeldung des Jahres.</p>
        </div>
      </div>
    </Dialog>
  )
}
