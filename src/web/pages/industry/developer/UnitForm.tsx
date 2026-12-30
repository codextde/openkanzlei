import { useState } from 'react'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Button, DateInput, Details, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Switch, TextInput } from '../../../kit/index.ts'
import { PartnerInput } from '../construction/shared.tsx'
import type { SiteRow, UnitRow } from './shared.tsx'

const vat = [{ value: 'exempt' as const, label: 'Steuerfrei' }, { value: 'option' as const, label: 'Mit Option' }]

export function UnitForm({ site, unit: u, onClose }: { site: SiteRow; unit?: UnitRow; onClose: (id?: number) => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState(() => ({
    nr: u?.nr ?? '', name: u?.name ?? 'Wohnung', share: u?.share ?? (null as number | null), price: u?.price || (null as number | null), partnerId: u?.partnerId ?? null, consumer: u ? Boolean(u.consumer) : true, contractOn: u?.contractOn ?? null, notaryOn: u?.notaryOn ?? null, noticeOn: u?.noticeOn ?? null,
    releaseOn: u?.releaseOn ?? null, guaranteed: Boolean(u?.guaranteed), security: u?.security ?? ('kept' as const), planned: u?.planned ?? ('exempt' as const), sale: u?.sale ?? ('exempt' as const), handoverOn: u?.handoverOn ?? null, registeredOn: u?.registeredOn ?? null,
  }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.devSaveUnit.useMutation({ success: 'Einheit gespeichert', onSuccess: (r) => onClose(r.id) })
  return (
    <Dialog
      open size="lg" title={u ? `Einheit ${u.nr} ändern` : 'Einheit anlegen'} hint={`${site.nr} ${site.name}`} onClose={() => onClose()}
      footer={<><Button onClick={() => onClose()}>Abbrechen</Button><Button look="primary" type="submit" form="unit" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="unit" onSubmit={() => save.mutate({ clientId, id: u?.id, siteId: site.id, ...form, share: form.share ?? 0, price: form.price ?? 0 })}>
        <Fields>
          <Field label="Nummer"><TextInput value={form.nr} placeholder="Zum Beispiel 1.01" onChange={(nr) => set({ nr })} /></Field>
          <Field label="Bezeichnung"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Wohnfläche in m²" hint="Danach verteilen sich die Kosten des Bauvorhabens"><NumberInput value={form.share} onChange={(share) => set({ share })} /></Field>
          <Field label="Kaufpreis" hint="Noch nicht verkauft: der Preis, den Sie erwarten"><MoneyInput value={form.price} onChange={(price) => set({ price })} /></Field>
        </Fields>
        <h3 className="font-semibold mt-5 mb-3">Verkauf</h3>
        <Fields>
          <Field label="Käufer"><PartnerInput kind="customer" value={form.partnerId} onChange={(partnerId) => set({ partnerId })} /></Field>
          <Field label="Kaufvertrag beim Notar"><DateInput value={form.contractOn} onChange={(contractOn) => set({ contractOn })} /></Field>
          <Field label="Mitteilung des Notars" hint="Vertrag wirksam, Genehmigungen da"><DateInput value={form.notaryOn} onChange={(notaryOn) => set({ notaryOn })} /></Field>
          <Field label="Auflassungsvormerkung"><DateInput value={form.noticeOn} onChange={(noticeOn) => set({ noticeOn })} /></Field>
          <Field label="Freistellung durch die Bank"><DateInput value={form.releaseOn} onChange={(releaseOn) => set({ releaseOn })} /></Field>
        </Fields>
        <div className="grid gap-1 mt-4">
          <Switch checked={form.consumer} onChange={(consumer) => set({ consumer, ...(consumer ? { sale: 'exempt' as const } : {}) })} label="Käufer ist Verbraucher" hint="Er behält 5 % des Preises als Sicherheit (§ 650m Abs. 2 BGB)" />
          {form.consumer && <Switch checked={form.security === 'guarantee'} onChange={(on) => set({ security: on ? 'guarantee' : 'kept' })} label="Bürgschaft statt Einbehalt" hint="Sie geben eine Bürgschaft über 5 %, die erste Rate kommt ganz" />}
          <Switch checked={form.guaranteed} onChange={(guaranteed) => set({ guaranteed })} label="Bürgschaft für alle Zahlungen (§ 7 MaBV)" hint="Dann dürfen Raten auch vor dem Bautenstand kommen" />
        </div>
        <h3 className="font-semibold mt-5 mb-1">Umsatzsteuer</h3>
        <p className="text-muted mb-3">Der Verkauf ist steuerfrei (§ 4 Nr. 9 Buchst. a UStG). An ein Unternehmen können Sie im notariellen Vertrag darauf verzichten, dann schuldet der Käufer die Steuer (§ 13b UStG) und Ihr Vorsteuerabzug bleibt.</p>
        <Fields>
          <Field label="Beim Bau geplant"><Segmented label="Beim Bau geplant" value={form.planned} onChange={(planned) => set({ planned })} items={vat} /></Field>
          <Field label="So verkauft"><Segmented label="So verkauft" value={form.sale} onChange={(sale) => set({ sale, ...(sale === 'option' ? { consumer: false } : {}) })} items={vat} /></Field>
        </Fields>
        <Details label="Übergabe und Grundbuch" open={Boolean(u?.contractOn)}>
          <Fields>
            <Field label="Übergeben am" hint="Mit diesem Tag entstehen Umsatz und Gewinn"><DateInput value={form.handoverOn} onChange={(handoverOn) => set({ handoverOn })} /></Field>
            <Field label="Käufer im Grundbuch seit"><DateInput value={form.registeredOn} onChange={(registeredOn) => set({ registeredOn })} /></Field>
          </Fields>
        </Details>
      </Form>
    </Dialog>
  )
}
