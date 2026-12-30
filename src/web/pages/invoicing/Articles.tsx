import { useState } from 'react'
import { FileUp, ListPlus, Package, Plus, Trash2 } from 'lucide-react'
import { units, unitShort } from '~/core/einvoice/units.ts'
import type { ArticleInput } from '~/server/modules/invoicing/articles.ts'
import { api, type ApiError } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, Combobox, confirm, Details, Dialog, Empty, Field, Fields, Form, NumberInput, Page, SearchInput, Segmented, Select, Sheet, Switch, Table, TextArea, TextInput, toast, Toolbar } from '../../kit/index.ts'
import { ImportDialog } from './ImportDialog.tsx'
import { type Article, PriceInput } from './shared.tsx'

const blank: ArticleInput = { number: '', name: '', details: null, category: null, kind: 'product', unit: 'H87', price: 0, cost: null, rate: 19, account: null, costCenter: null, stock: false, minStock: null, supplierId: null, active: true, prices: [] }

export default function Articles() {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const [all, setAll] = useState(false)
  const list = api.invoicing.articles.use({ clientId: client.id, all })
  const settings = api.invoicing.settings.use({ clientId: client.id })
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<Article | 'new' | null>(null)
  const [dialog, setDialog] = useState<'import' | 'lists' | null>(null)
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = list.data?.filter((a) => words.every((w) => `${a.number} ${a.name} ${a.category} ${a.details}`.toLowerCase().includes(w)))
  const basis = settings.data?.grossPrices ? 'Preis brutto' : 'Preis netto'
  return (
    <Page title="Artikel und Leistungen" actions={mayWrite && <><Button icon={ListPlus} onClick={() => setDialog('lists')}>Preislisten</Button><Button icon={FileUp} onClick={() => setDialog('import')}>CSV einlesen</Button><Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Neuer Artikel</Button></>}>
      <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Nummer, Bezeichnung, Gruppe" /><Button size="sm" look="quiet" onClick={() => setAll(!all)}>{all ? 'Nur aktive' : 'Auch stillgelegte'}</Button></Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(a) => a.id} height="calc(100dvh - 210px)" onRow={mayWrite ? setOpen : undefined} empty={<Empty icon={Package} title={list.data?.length ? 'Nichts gefunden' : 'Noch kein Artikel'} action={mayWrite && !list.data?.length && <Button icon={Plus} onClick={() => setOpen('new')}>Neuer Artikel</Button>}>Was Sie öfter verkaufen, legen Sie hier einmal an. In der Rechnung reichen dann ein paar Buchstaben.</Empty>}
          columns={[
            { key: 'number', label: 'Nummer', width: 110 }, { key: 'name', label: 'Bezeichnung', render: (a) => <>{a.name}{!a.active && <span className="ml-2"><Badge>stillgelegt</Badge></span>}</> }, { key: 'category', label: 'Gruppe', wide: true, width: 150 }, { key: 'unit', label: 'Einheit', width: 90, wide: true, value: (a) => unitShort(a.unit) },
            { key: 'rate', label: 'USt', type: 'number', width: 80, wide: true, render: (a) => `${a.rate} %` }, { key: 'cost', label: 'Einkauf', type: 'money', width: 110, wide: true }, { key: 'price', label: basis, type: 'money', width: 120 },
          ]} />
      </Card>
      {open && <ArticleSheet article={open === 'new' ? null : open} basis={basis} categories={[...new Set((list.data ?? []).flatMap((a) => a.category ?? []))]} onClose={() => setOpen(null)} />}
      {dialog === 'import' && <ImportDialog kind="articles" onClose={() => setDialog(null)} />}
      {dialog === 'lists' && <PriceLists onClose={() => setDialog(null)} />}
    </Page>
  )
}

function ArticleSheet({ article, basis, categories, onClose }: { article: Article | null; basis: string; categories: string[]; onClose: () => void }) {
  const client = useClient()
  const lists = api.invoicing.priceLists.use({ clientId: client.id })
  const suppliers = api.invoicing.suppliers.use({ clientId: client.id })
  const accounts = api.invoicing.revenueAccounts.use({ clientId: client.id })
  const costs = api.invoicing.costCenters.use({ clientId: client.id })
  const [form, setForm] = useState<ArticleInput>(() => (article ? { ...blank, ...Object.fromEntries(Object.keys(blank).map((k) => [k, article[k as keyof Article]])), stock: Boolean(article.stock), active: Boolean(article.active) } : blank))
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.invoicing.saveArticle.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  const remove = api.invoicing.removeArticle.useMutation({ success: (r) => (r === 'archived' ? 'Stillgelegt, weil er in Dokumenten vorkommt' : 'Gelöscht'), onSuccess: onClose })
  const set = (change: Partial<ArticleInput>) => (setForm({ ...form, ...change }), setError(null))
  const setPrice = (index: number, change: Partial<ArticleInput['prices'][number]>) => set({ prices: form.prices.map((p, i) => (i === index ? { ...p, ...change } : p)) })
  return (
    <Sheet open onClose={onClose} title={article ? article.name : 'Neuer Artikel'} footer={<>
      {article && <Button look="danger" icon={Trash2} className="mr-auto" onClick={async () => { if (await confirm({ title: 'Artikel löschen?', text: 'Kommt er schon in Dokumenten vor, wird er nur stillgelegt.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: article.id }) }}>Löschen</Button>}
      <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="article" busy={save.isPending}>Speichern</Button></>}>
      <Form id="article" className="grid gap-5" onSubmit={() => (form.name.trim() ? save.mutate({ clientId: client.id, id: article?.id, article: form }) : toast('Die Bezeichnung fehlt.', 'bad'))}>
        <div><Segmented value={form.kind} onChange={(kind) => set({ kind, unit: article ? form.unit : kind === 'service' ? 'HUR' : 'H87' })} items={[{ value: 'product', label: 'Ware' }, { value: 'service', label: 'Dienstleistung' }]} /></div>
        <Field label="Bezeichnung"><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} /></Field>
        <Field label="Beschreibung" hint="Steht auf der Rechnung unter der Bezeichnung."><TextArea rows={2} value={form.details} onChange={(v) => set({ details: v || null })} /></Field>
        <Fields>
          <Field label="Nummer" error={error?.field === 'number' && error.message}><TextInput placeholder="wird vergeben" value={form.number} onChange={(number) => set({ number })} /></Field>
          <Field label="Gruppe"><Combobox free value={form.category} options={categories.map((c) => ({ value: c, label: c }))} onChange={(v) => set({ category: v || null })} /></Field>
          <Field label={basis}><PriceInput value={form.price} onChange={(v) => set({ price: v ?? 0 })} /></Field>
          <Field label="Einheit"><Select value={form.unit} options={Object.fromEntries(units.map((u) => [u.code, u.label]))} onChange={(unit) => set({ unit })} /></Field>
          <Field label="Umsatzsteuer"><Select value={form.rate} options={[{ value: 19, label: '19 %' }, { value: 7, label: '7 %' }, { value: 0, label: '0 % (Photovoltaik, § 12 Abs. 3)' }]} onChange={(rate) => set({ rate })} /></Field>
          <Field label="Einkaufspreis netto"><PriceInput value={form.cost} onChange={(cost) => set({ cost })} /></Field>
        </Fields>
        {form.kind === 'product' && (
          <div className="grid gap-3">
            <Switch label="Bestand führen" hint="Lieferscheine und Rechnungen buchen die Ware aus dem Lager." checked={form.stock} onChange={(stock) => set({ stock })} />
            {form.stock && <Fields>
              <Field label="Mindestbestand"><NumberInput digits={3} value={form.minStock} onChange={(v) => set({ minStock: v })} /></Field>
              <Field label="Lieferant"><Combobox value={suppliers.data?.find((s) => s.id === form.supplierId)?.name ?? ''} options={(suppliers.data ?? []).map((s) => ({ value: String(s.id), label: s.name }))} onChange={(v) => set({ supplierId: Number(v) || null })} /></Field>
            </Fields>}
          </div>
        )}
        <Details label="Staffelpreise und Preislisten" open={form.prices.length > 0}>
          <div className="grid gap-2">
            {form.prices.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_90px_110px_34px] gap-2 items-center">
                <Select aria-label="Preisliste" value={p.priceListId} options={[{ value: 0, label: 'Alle Kunden' }, ...(lists.data ?? []).map((l) => ({ value: l.id, label: l.name }))]} onChange={(v) => setPrice(i, { priceListId: Number(v) })} />
                <NumberInput aria-label="Ab Menge" digits={3} value={p.minQuantity} onChange={(v) => setPrice(i, { minQuantity: v || 1 })} />
                <PriceInput aria-label="Preis" value={p.price} onChange={(v) => setPrice(i, { price: v ?? 0 })} />
                <Button look="quiet" icon={Trash2} aria-label="Preis entfernen" onClick={() => set({ prices: form.prices.filter((_, k) => k !== i) })} />
              </div>
            ))}
            <div><Button size="sm" icon={Plus} onClick={() => set({ prices: [...form.prices, { priceListId: 0, minQuantity: 10, price: form.price }] })}>Preis ab Menge</Button></div>
          </div>
        </Details>
        <Details label="Buchhaltung" open={Boolean(form.account || form.costCenter)}>
          <Fields>
            <Field label="Erlöskonto" hint="Leer: das Standardkonto zum Steuersatz." error={error?.field === 'account' && error.message}><Combobox value={form.account} options={(accounts.data ?? []).map((a) => ({ value: a.nr, label: a.name }))} onChange={(v) => set({ account: v || null })} /></Field>
            <Field label="Kostenstelle"><Combobox free value={form.costCenter} options={(costs.data ?? []).map((c) => ({ value: c.nr, label: c.name }))} onChange={(v) => set({ costCenter: v || null })} /></Field>
          </Fields>
          <div className="mt-3"><Switch label="Aktiv" hint="Stillgelegte Artikel erscheinen nicht mehr in der Auswahl." checked={form.active} onChange={(active) => set({ active })} /></div>
        </Details>
      </Form>
    </Sheet>
  )
}

function PriceLists({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const lists = api.invoicing.priceLists.use({ clientId: client.id })
  const [name, setName] = useState('')
  const [discount, setDiscount] = useState<number | null>(null)
  const save = api.invoicing.savePriceList.useMutation({ success: 'Gespeichert', onSuccess: () => (setName(''), setDiscount(null)) })
  const remove = api.invoicing.removePriceList.useMutation({ success: 'Gelöscht' })
  return (
    <Dialog open title="Preislisten" hint="Ein Kunde bekommt seine Preisliste in den Kundendaten zugeordnet." onClose={onClose} footer={<Button onClick={onClose}>Schließen</Button>}>
      <div className="grid gap-4">
        <Table rows={lists.data} rowKey={(l) => l.id} empty={<p className="text-muted">Noch keine Preisliste.</p>} columns={[
          { key: 'name', label: 'Name' }, { key: 'discountPercent', label: 'Nachlass auf alle Artikel', type: 'number', render: (l) => `${l.discountPercent.toLocaleString('de-DE')} %` },
          { key: 'x', label: '', width: 44, sortable: false, render: (l) => <Button size="sm" look="quiet" icon={Trash2} aria-label={`${l.name} löschen`} onClick={async () => { if (await confirm({ title: `Preisliste ${l.name} löschen?`, text: 'Die Kunden bekommen dann wieder die Standardpreise.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: l.id }) }} /> },
        ]} />
        <Form onSubmit={() => name.trim() && save.mutate({ clientId: client.id, name, discountPercent: discount ?? 0 })} className="grid grid-cols-[1fr_120px_auto] gap-3 items-end">
          <Field label="Neue Preisliste"><TextInput value={name} onChange={setName} /></Field>
          <Field label="Nachlass in %"><NumberInput value={discount} onChange={setDiscount} /></Field>
          <Button type="submit" icon={Plus} busy={save.isPending}>Anlegen</Button>
        </Form>
        <p className="text-muted">Einzelne Preise der Liste tragen Sie beim Artikel ein; für alle anderen gilt der Nachlass.</p>
      </div>
    </Dialog>
  )
}
