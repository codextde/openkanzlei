import { BookOpen, HandCoins, Plus, Store } from 'lucide-react'
import { useState } from 'react'
import { type BusinessState, businessStates } from '~/core/industry/church/business.ts'
import { formatEuro } from '~/core/money.ts'
import { lastOldYear, vatOutcomes, type VatOutcome, type VatRule, vatRules } from '~/core/public/activities.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Empty, Field, Select, Spinner, Switch, Table, TextArea, TextInput } from '../../kit/index.ts'
import { BooksSheet } from './BusinessBooks.tsx'
import { BusinessTax } from './BusinessTax.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

export type View = Out<'public', 'activities'>
export type Row = View['rows'][number]
type Draft = Pick<Row, 'name' | 'products' | 'accounts' | 'sovereign' | 'assets' | 'lease' | 'competition' | 'vatRule' | 'note'> & { id?: number; booksId?: number | null }
const blank: Draft = { name: '', products: [], accounts: [], sovereign: false, assets: false, lease: false, competition: false, vatRule: '', note: null }
const tones: Record<BusinessState, 'plain' | 'accent' | 'warn'> = { sovereign: 'plain', assets: 'plain', small: 'plain', business: 'accent' }
const vatTones: Record<VatOutcome, 'plain' | 'accent' | 'warn'> = { free: 'plain', check: 'warn', exempt: 'plain', taxed: 'accent' }

/** The municipality as a taxpayer: which of its activities are a business (§ 4 KStG) and which carry VAT (§ 2b UStG). */
export function Activities(scope: TownScope) {
  const { clientId, year } = scope
  const { data } = api.public.activities.use({ clientId, year })
  const [editing, setEditing] = useState<Draft | null>(null)
  const [books, setBooks] = useState<number | null>(null)
  const [tax, setTax] = useState<number | null>(null)
  const mayWrite = useCan('rewe:write')
  const mayCommit = useCan('rewe:commit')
  const setOld = api.public.setOldVat.useMutation({ success: 'Gespeichert' })
  if (!data) return <Spinner />
  const add = mayWrite && <Button size="sm" look="primary" icon={Plus} onClick={() => setEditing(blank)}>Tätigkeit anlegen</Button>
  const [shown, taxed] = [books, tax].map((id) => data.rows.find((r) => r.id === id))
  return (
    <>
      <Callout>Die Gemeinde zahlt Körperschaftsteuer nur für ihre Betriebe gewerblicher Art, für jeden mit eigenem Gewinn (§ 1 Abs. 1 Nr. 6 und § 4 KStG). Eine E-Bilanz gibt es nur für diese Betriebe. Was zur Umsatzsteuer gehört, entscheidet § 2b UStG.</Callout>
      <Card title={`Tätigkeiten ${year}`} flush actions={data.rows.length > 0 && add}>
        <Table<Row>
          rows={data.rows} rowKey={(r) => r.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={Store} title="Noch keine Tätigkeiten" action={add}>Zum Beispiel Freibad, Wasserwerk, Parkhaus oder Photovoltaik. Jede wird für sich beurteilt.</Empty>}
          columns={[
            { key: 'name', label: 'Tätigkeit', render: (r) => <span className="block py-1">{r.name}{r.note && <span className="block text-sm text-muted">{r.note}</span>}</span> },
            { key: 'turnover', label: 'Umsatz', type: 'money' }, { key: 'before', label: String(year - 1), type: 'money', wide: true }, { key: 'profit', label: 'Gewinn', type: 'money', wide: true, value: (r) => (r.state === 'business' || r.booksId ? r.profit : null) },
            { key: 'state', label: 'Körperschaftsteuer', sortable: false, render: (r) => <Badge tone={tones[r.state]}>{businessStates[r.state]}</Badge> }, { key: 'vat', label: 'Umsatzsteuer', sortable: false, wide: true, render: (r) => <Badge tone={vatTones[r.vat]}>{vatOutcomes[r.vat]}</Badge> },
            { key: 'books', label: '', sortable: false, width: 230, render: (r) => (r.state === 'business' || r.booksId) && <span className="flex flex-wrap gap-1 py-1">{!r.taxes && !r.books && <span className="text-sm text-muted">Ein Betrieb ohne Zugriff</span>}{(!r.booksId || r.books) && <Button size="sm" icon={BookOpen} onClick={(e) => { e.stopPropagation(); setBooks(r.id) }}>Bücher</Button>}{r.taxes && <Button size="sm" icon={HandCoins} onClick={(e) => { e.stopPropagation(); setTax(r.id) }}>Steuern</Button>}</span> },
          ]}
        />
      </Card>
      {data.open.length > 0 && (
        <Card title="Noch nicht beurteilte Erträge" flush>
          <Table<View['open'][number]>
            rows={data.open} rowKey={(r) => `${r.product}|${r.account}`} height={360} onRow={mayWrite ? (r) => setEditing({ ...blank, name: r.productName, products: [r.product], accounts: [r.account] }) : undefined}
            columns={[{ key: 'product', label: 'Produkt', render: (r) => <span className="block py-1">{r.product} {r.productName}<span className="block text-sm text-muted">{r.account} {r.name}</span></span> }, { key: 'amount', label: `Gebucht ${year}`, type: 'money', total: true }]}
          />
        </Card>
      )}
      {year <= lastOldYear && <Card><Switch checked={data.oldVat} disabled={!mayCommit || setOld.isPending} onChange={(on) => setOld.mutate({ clientId, on })} label="Die Erklärung nach § 27 Abs. 22 UStG gilt noch" hint={`Dann sind bis Ende ${lastOldYear} nur die Betriebe gewerblicher Art umsatzsteuerpflichtig. Ab ${lastOldYear + 1} gilt § 2b UStG für alle (§ 27 Abs. 22a UStG).`} /></Card>}
      <p className="text-sm text-muted">Über {formatEuro(data.limits.regular)} Umsatz spricht in der Regel alles für einen Betrieb gewerblicher Art (R 4.1 Abs. 5 KStR). Bis {formatEuro(data.limits.competition)} Umsatz im Jahr aus gleichartigen Tätigkeiten stört eine Tätigkeit der öffentlichen Gewalt den Wettbewerb nicht (§ 2b Abs. 2 Nr. 1 UStG). Die Umsätze sind die gebuchten Erträge. Voranmeldung und Vorsteuer stehen unter „Umsatzsteuer“.</p>
      {editing && <ActivityDialog scope={scope} view={data} draft={editing} onClose={() => setEditing(null)} />}
      {taxed && <BusinessTax scope={scope} row={taxed} onClose={() => setTax(null)} />}
      {shown && <BooksSheet scope={scope} view={data} row={shown} onClose={() => setBooks(null)} />}
    </>
  )
}

function ActivityDialog({ scope: { clientId, info }, view, draft, onClose }: { scope: TownScope; view: View; draft: Draft; onClose: () => void }) {
  const [form, setForm] = useState(draft)
  const set = (change: Partial<Draft>) => setForm({ ...form, ...change })
  const save = api.public.saveActivity.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.public.removeActivity.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const toggle = (list: string[], nr: string) => (list.includes(nr) ? list.filter((x) => x !== nr) : [...list, nr])
  const free = info.products.filter((p) => !form.products.includes(p.nr))
  // Accounts with income on these products; what is chosen already stays visible without bookings.
  const accounts = new Map(view.income.filter((r) => form.products.includes(r.product)).map((r) => [r.account, { name: r.name, amount: 0 }]))
  for (const r of view.income) if (form.products.includes(r.product)) accounts.get(r.account)!.amount += r.amount
  for (const nr of form.accounts) if (!accounts.has(nr)) accounts.set(nr, { name: '', amount: 0 })
  const { id, name, products, sovereign, assets, lease, competition, vatRule, note } = form
  return (
    <FormDialog title={draft.id ? draft.name : 'Tätigkeit anlegen'} action="Speichern" busy={save.isPending} disabled={name.trim().length < 2 || !products.length} onClose={onClose} onSubmit={() => save.mutate({ clientId, id, name, products, accounts: form.accounts, sovereign, assets, lease, competition, vatRule, note: note || null })}>
      <Field label="Bezeichnung"><TextInput value={name} onChange={(v) => set({ name: v })} /></Field>
      <Field label="Produkte" hint="Aufwand und Ertrag dieser Produkte ergeben den Gewinn. Ein Betrieb braucht deshalb eigene Produkte.">
        <div className="flex flex-col gap-1">
          {products.map((nr) => <Checkbox key={nr} checked onChange={() => set({ products: toggle(products, nr) })} label={`${nr} ${info.products.find((p) => p.nr === nr)?.name ?? ''}`} />)}
          <Select<string> value={null} empty={products.length ? 'Weiteres Produkt' : 'Produkt wählen'} onChange={(nr) => nr && set({ products: [...products, nr] })} options={free.map((p) => ({ value: p.nr, label: `${p.nr} ${p.name}` }))} />
        </div>
      </Field>
      {accounts.size > 0 && <Field label="Diese Erträge sind der Umsatz"><div className="flex flex-col gap-1">{[...accounts].map(([nr, a]) => <Checkbox key={nr} checked={form.accounts.includes(nr)} onChange={() => set({ accounts: toggle(form.accounts, nr) })} label={`${nr} ${a.name}${a.amount ? `, ${formatEuro(a.amount)}` : ''}`} />)}</div></Field>}
      <div className="grid gap-0.5">
        <Checkbox checked={sovereign} onChange={(v) => set({ sovereign: v })} label="Dient überwiegend der öffentlichen Gewalt" />
        <Checkbox checked={assets} onChange={(v) => set({ assets: v })} label="Nur Verwaltung eigenen Vermögens, zum Beispiel Vermietung" />
        <Checkbox checked={lease} onChange={(v) => set({ lease: v })} label="Verpachtung eines ganzen Betriebs" />
        <Checkbox checked={competition} onChange={(v) => set({ competition: v })} label="Steht unmittelbar im Wettbewerb mit Unternehmen" />
      </div>
      <Field label="Besonderheit bei der Umsatzsteuer"><Select<VatRule> value={vatRule} onChange={(v) => set({ vatRule: v })} options={vatRules} /></Field>
      <Field label="Begründung" hint="Warum Sie so entschieden haben, zum Beispiel für eine Betriebsprüfung"><TextArea rows={2} value={note} onChange={(v) => set({ note: v })} /></Field>
      {draft.id && !draft.booksId && <div><Button look="danger" size="sm" busy={remove.isPending} onClick={async () => { if (await confirm({ title: `${draft.name} löschen?`, text: 'Die Buchungen der Gemeinde bleiben.', action: 'Löschen', danger: true })) remove.mutate({ clientId, id: draft.id! }) }}>Löschen</Button></div>}
    </FormDialog>
  )
}
