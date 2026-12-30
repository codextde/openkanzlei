import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { defaultServices, yearlyBooks } from '~/core/practice/fee.ts'
import { type OfferLine, offerLine, offerTotals, type Rhythm, rhythms } from '~/core/practice/offer.ts'
import { billingKinds, type EngagementKind, engagementKinds, monthlyKinds } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { Button, Callout, DateInput, Dialog, Field, Fields, Form, Menu, MoneyInput, NumberInput, Select, Spinner, TextArea, TextInput } from '../../kit/index.ts'
import type { Offer } from './Offers.tsx'
import { plain, ServicesEditor } from './OrderTypes.tsx'
import { ClientInput } from './parts.tsx'

export function OfferEditor({ offer, onClose, onSaved }: { offer?: Offer; onClose: () => void; onSaved: (id: number) => void }) {
  const [clientId, setClientId] = useState(offer?.clientId ?? null)
  const defaults = api.practice.offerDefaults.use({ clientId })
  const types = api.practice.orderTypes.use()
  if (!defaults.data || !types.data) return <Dialog open size="xl" onClose={onClose} title="Angebot"><Spinner /></Dialog>
  return <Editor key={clientId ?? 0} offer={offer?.clientId === clientId ? offer : undefined} id={offer?.id} defaults={defaults.data} types={types.data.filter((t) => !t.archived)} clientId={clientId} onClient={setClientId} onClose={onClose} onSaved={onSaved} />
}

function Editor({ offer: o, id, defaults, types, clientId, onClient, onClose, onSaved }: { offer?: Offer; id?: number; defaults: Out<'practice', 'offerDefaults'>; types: Out<'practice', 'orderTypes'>; clientId: number | null; onClient: (id: number | null) => void; onClose: () => void; onSaved: (id: number) => void }) {
  const [form, setForm] = useState({ recipient: o?.recipient ?? defaults.recipient, email: o?.email ?? defaults.email ?? '', date: (o?.date ?? today()) as string | null, validUntil: (o?.validUntil ?? defaults.validUntil) as string | null, title: o?.title ?? 'Angebot über steuerliche Beratung', intro: o?.intro ?? defaults.intro, closing: o?.closing ?? defaults.closing })
  const [lines, setLines] = useState<OfferLine[]>(o?.lines ?? [])
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const to = (change: Partial<typeof form.recipient>) => set({ recipient: { ...form.recipient, ...change } })
  const change = (n: number, next: Partial<OfferLine>) => (setLines(lines.map((l, i) => (i === n ? { ...l, ...next } : l))), setError(null))
  const save = api.practice.saveOffer.useMutation({ success: 'Angebot gespeichert.', onSuccess: (x) => onSaved(x.id), onError: (e) => (setError(e), true) })
  const date = form.date ?? today()
  const totals = offerTotals(lines, date, defaults.vatRate)
  const add = (kind: EngagementKind) => {
    const services = defaultServices(kind, defaults.fees ?? { legalForm: 'gmbh', profitMethod: 'bilanz', vatMethod: 'soll', tradeTaxRate: 400 })
    setLines([...lines, { title: engagementKinds[kind], kind, billing: services.length ? 'stbvv' : 'hours', rhythm: monthlyKinds.includes(kind) && !services.some((s) => yearlyBooks.includes(s.service)) ? 'month' : kind === 'advice' || kind === 'other' ? 'once' : 'year', fee: null, hourlyRate: null, minutes: 0, services }])
  }
  const addType = (t: (typeof types)[number]) => setLines([...lines, { title: t.name, kind: t.kind, orderTypeId: t.id, billing: t.billing, rhythm: t.billing === 'monthly' ? 'month' : t.renews ? 'year' : 'once', fee: t.fee, hourlyRate: t.hourlyRate, minutes: t.budgetMinutes, services: t.services }])
  const submit = () => {
    if (!form.date || !form.validUntil) return setError({ message: 'Datum und Gültigkeit fehlen.' })
    save.mutate({ id, clientId, ...form, email: form.email || null, date: form.date, validUntil: form.validUntil, lines: lines.map((l) => ({ ...l, kind: l.kind as EngagementKind, services: plain(l.services) })) })
  }
  const field = (name: string) => error?.field === name && error.message
  return (
    <Dialog open size="xl" onClose={onClose} title={id ? 'Angebot bearbeiten' : 'Neues Angebot'} footer={<>
      <span className="mr-auto text-sm text-muted max-md:hidden">{[totals.yearly && `${formatEuro(totals.yearly)} im Jahr netto`, totals.once && `${formatEuro(totals.once)} einmalig`].filter(Boolean).join(', ')}</span>
      <Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="offer" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="offer" className="grid gap-5" onSubmit={submit}>
        {error && !['title', 'email', 'validUntil', 'name'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Fields columns={3}>
          <Field label="Empfänger" error={field('name')}><TextInput value={form.recipient.name} onChange={(name) => to({ name })} /></Field>
          <Field label="Mandant" hint="Leer lassen, solange es ein Interessent ist."><ClientInput value={clientId} onChange={onClient} none="Interessent" /></Field>
          <Field label="E-Mail" error={field('email')}><TextInput type="email" value={form.email} onChange={(email) => set({ email })} /></Field>
          <Field label="Straße"><TextInput value={form.recipient.street} onChange={(street) => to({ street })} /></Field>
          <Field label="Ort"><div className="grid grid-cols-[84px_1fr] gap-2"><TextInput aria-label="Postleitzahl" value={form.recipient.zip} onChange={(zip) => to({ zip })} /><TextInput aria-label="Ort" value={form.recipient.city} onChange={(city) => to({ city })} /></div></Field>
          <Field label="Betreff" error={field('title')}><TextInput value={form.title} onChange={(title) => set({ title })} /></Field>
          <Field label="Datum" hint="Bestimmt die Fassung der StBVV."><DateInput value={form.date} onChange={(d) => set({ date: d })} /></Field>
          <Field label="Gültig bis" error={field('validUntil')}><DateInput value={form.validUntil} onChange={(validUntil) => set({ validUntil })} /></Field>
        </Fields>
        <section>
          <div className="flex items-center justify-between gap-3 mb-1"><h3 className="font-semibold">Leistungen</h3>
            <Menu trigger={(p) => <Button size="sm" icon={Plus} {...p}>Leistung</Button>} items={[...(Object.keys(engagementKinds) as EngagementKind[]).map((k) => ({ label: engagementKinds[k], onSelect: () => add(k) })), ...types.map((t) => ({ label: t.name, onSelect: () => addType(t) }))]} />
          </div>
          {lines.length === 0 && <p className="text-muted">Fügen Sie die Leistungen hinzu, die Sie anbieten. Gebühren nach StBVV rechnet das Angebot selbst aus.</p>}
          {lines.map((l, n) => {
            const x = offerLine(l, date)
            return (
              <div key={n} className="grid gap-3 py-3 border-t border-line">
                <div className="grid gap-2 md:grid-cols-[minmax(0,1.6fr)_170px_130px_150px_110px_auto] items-end">
                  <Field label="Leistung"><TextInput value={l.title} onChange={(title) => change(n, { title })} /></Field>
                  <Field label="Abrechnung"><Select value={l.billing} onChange={(billing) => change(n, { billing, rhythm: billing === 'monthly' ? 'month' : l.rhythm })} options={billingKinds} /></Field>
                  <Field label="Wie oft"><Select value={l.rhythm} disabled={l.billing === 'monthly'} onChange={(rhythm) => change(n, { rhythm: rhythm as Rhythm })} options={rhythms} /></Field>
                  {l.billing === 'hours' ? <Field label="Stunden und Satz"><div className="grid grid-cols-[56px_1fr] gap-1.5"><NumberInput aria-label="Stunden" value={l.minutes / 60 || null} onChange={(h) => change(n, { minutes: Math.round((h ?? 0) * 60) })} /><MoneyInput aria-label="Stundensatz" value={l.hourlyRate} onChange={(hourlyRate) => change(n, { hourlyRate })} /></div></Field>
                    : l.billing === 'flat' || l.billing === 'monthly' ? <Field label="Pauschale netto"><MoneyInput value={l.fee} onChange={(fee) => change(n, { fee })} /></Field> : <span className="max-md:hidden" />}
                  <div className="text-right pb-1.5"><span className="font-medium whitespace-nowrap">{formatEuro(x.each)}</span></div>
                  <Button look="quiet" icon={Trash2} aria-label={`${l.title} entfernen`} onClick={() => setLines(lines.filter((_, i) => i !== n))} />
                </div>
                {l.billing === 'stbvv' && <div className="md:pl-4"><ServicesEditor services={l.services} onChange={(services) => change(n, { services })} />{x.warnings.length > 0 && <p className="text-sm text-warn mt-1.5">{x.warnings[0]}</p>}</div>}
              </div>
            )
          })}
        </section>
        <Fields><Field label="Einleitung"><TextArea rows={2} value={form.intro} onChange={(intro) => set({ intro })} /></Field><Field label="Schluss"><TextArea rows={2} value={form.closing} onChange={(closing) => set({ closing })} /></Field></Fields>
      </Form>
    </Dialog>
  )
}
