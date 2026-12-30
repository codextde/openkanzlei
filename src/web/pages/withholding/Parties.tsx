import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { stateNames } from '~/core/tax/deductions/bzstCsv.ts'
import { eeaCountries, foreignForms } from '~/core/tax/deductions/foreign.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, Combobox, confirm, DateInput, Dialog, Field, Fields, Form, Menu, NumberInput, Select, Switch, Table, TextInput } from '../../kit/index.ts'
import { TaxFields } from '../admin/TaxFields.tsx'
import { CertificatesDialog } from './Certificates.tsx'
import type { Area, Overview, Party } from './List.tsx'
import { OrdersDialog } from './Orders.tsx'

const stateText = { valid: 'Gültig bis', ending: 'Läuft ab am', ended: 'Abgelaufen am', job: 'Nur für eine Bauleistung', none: '' } as const
export const CertificateBadge = ({ state }: { state: Party['certificate'] }) => (state.state === 'none' ? <span className="text-faint">Keine</span> : <Badge tone={state.tone}>{[stateText[state.state], formatDate(state.to)].filter(Boolean).join(' ')}</Badge>)

export function Parties({ rows, foreign, mayWrite }: { rows: Party[]; foreign: boolean; mayWrite: boolean }) {
  const client = useClient()
  const [edit, setEdit] = useState<Party | null>(null)
  const [certificates, setCertificates] = useState<number | null>(null)
  const [orders, setOrders] = useState<number | null>(null)
  const remove = api.withholding.removeParty.useMutation({ success: 'Empfänger gelöscht' })
  const drop = async (p: Party) => (await confirm({ title: `${p.name} löschen?`, text: 'Die eingetragenen Bescheinigungen verschwinden aus dem Verzeichnis, abgelegte Dateien bleiben in den Dokumenten.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: p.id })
  const open = rows.find((p) => p.id === certificates)
  const ordered = rows.find((p) => p.id === orders)
  return (
    <Card flush title={foreign ? 'Empfänger' : 'Bauunternehmen'}>
      <Table rows={rows} rowKey={(p) => p.id} columns={[
        { key: 'name', label: 'Name', render: (p) => <>{mayWrite ? <button type="button" className="font-medium text-accent cursor-pointer text-left" onClick={() => setEdit(p)}>{p.name}</button> : <span className="font-medium">{p.name}</span>}<span className="block text-sm text-muted">{[p.city, foreign && stateNames[p.country], !foreign && p.office && `Finanzamt ${p.office}`].filter(Boolean).join(', ')}</span></> },
        { key: 'certificate', label: 'Freistellung', sortable: false, render: (p) => <button type="button" className="cursor-pointer" title="Freistellungsbescheinigungen" onClick={() => setCertificates(p.id)}><CertificateBadge state={p.certificate} /></button> },
        { key: 'lastPaid', label: 'Letzte Zahlung', type: 'date', wide: true },
        { key: 'menu', label: '', width: 48, sortable: false, render: (p) => (
          <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[
            { label: 'Freistellungsbescheinigungen', onSelect: () => setCertificates(p.id) }, foreign && { label: 'Anordnungen des Finanzamts', onSelect: () => setOrders(p.id) }, mayWrite && { label: 'Ändern', onSelect: () => setEdit(p) }, mayWrite && !p.lastPaid && { label: 'Löschen', danger: true, onSelect: () => void drop(p) },
          ]} />
        ) },
      ]} />
      {edit && <PartyDialog kind={edit.kind} party={edit} onClose={() => setEdit(null)} />}
      {ordered && <OrdersDialog party={ordered} mayWrite={mayWrite} onClose={() => setOrders(null)} />}
      {open && <CertificatesDialog party={open} mayWrite={mayWrite} onClose={() => setCertificates(null)} />}
    </Card>
  )
}

const countries = Object.entries(stateNames).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'de'))
type Values = Omit<Parameters<typeof api.withholding.saveParty.call>[0], 'clientId' | 'id' | 'kind'>
const blank: Values = { partnerId: null, form: 'company', salutation: null, first: '', last: '', organisation: '', birthDate: null, street: '', zip: '', city: '', country: '', eea: false, foreignTin: '', bzstNumber: '', treatyRate: null, taxNumber: null, taxOffice: null, state: null, note: null }

export function PartyDialog({ kind, party, supplier, onClose }: { kind: Area; party: Party | null; /** Supplier the new recipient is made from. */ supplier?: Overview['abroad'][number]; onClose: () => void }) {
  const client = useClient()
  const foreign = kind === 'foreign'
  const [form, setForm] = useState<Values>(() => {
    if (supplier) return { ...blank, partnerId: supplier.id, organisation: supplier.name, street: supplier.street ?? '', zip: supplier.zip ?? '', city: supplier.city ?? '', country: supplier.country }
    if (!party) return { ...blank, country: foreign ? '' : 'DE', state: foreign ? null : client.state }
    const { partnerId, form, salutation, first, last, organisation, birthDate, street, zip, city, country, eea, foreignTin, bzstNumber, treatyRate, taxNumber, taxOffice, state, note } = party
    return { partnerId, form, salutation, first, last, organisation, birthDate, street, zip, city, country, eea: Boolean(eea), foreignTin, bzstNumber, treatyRate, taxNumber, taxOffice, state, note }
  })
  const set = (change: Partial<Values>) => setForm((f) => ({ ...f, ...change }))
  const suppliers = api.withholding.suppliers.use(foreign ? false : { clientId: client.id })
  const save = api.withholding.saveParty.useMutation({ success: 'Empfänger gespeichert', onSuccess: onClose })
  const person = form.form === 'person'
  const take = (id: string) => {
    const s = suppliers.data?.find((x) => x.id === Number(id))
    set(s ? { partnerId: s.id, organisation: s.name, street: s.street ?? '', zip: s.zip ?? '', city: s.city ?? '', country: s.country, taxNumber: s.taxNumber ?? form.taxNumber } : { partnerId: null })
  }
  return (
    <Dialog open size="lg" onClose={onClose} title={foreign ? 'Empfänger im Ausland' : 'Bauunternehmen'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="party" busy={save.isPending}>Speichern</Button></>}>
      <Form id="party" className="grid gap-4" onSubmit={() => save.mutate({ ...form, clientId: client.id, id: party?.id, kind })}>
        {!foreign && Boolean(suppliers.data?.length) && <Field label="Lieferant" hint="Übernimmt die Anschrift und findet die Zahlungen in der Buchführung."><Select value={form.partnerId === null ? '' : String(form.partnerId)} onChange={take} empty="Nicht zugeordnet" options={suppliers.data!.map((s) => ({ value: String(s.id), label: s.name }))} /></Field>}
        <Fields columns={3}>
          {foreign && <Field label="Rechtsform"><Select value={form.form} onChange={(v) => set({ form: v })} options={foreignForms} /></Field>}
          {foreign && person ? (
            <>
              <Field label="Vorname"><TextInput value={form.first} onChange={(first) => set({ first })} /></Field>
              <Field label="Nachname"><TextInput value={form.last} onChange={(last) => set({ last })} /></Field>
              <Field label="Anrede"><Select value={form.salutation ?? 'Ohne'} onChange={(salutation) => set({ salutation })} options={{ Frau: 'Frau', Herr: 'Herr', Ohne: 'Ohne Angabe' }} /></Field>
              <Field label="Geburtsdatum" hint="Verlangt das BZSt seit 2026 bei Rechten und Aufsichtsräten."><DateInput value={form.birthDate} onChange={(birthDate) => set({ birthDate })} /></Field>
            </>
          ) : <Field label={foreign ? 'Name der Gesellschaft oder Gruppe' : 'Name'} className={foreign ? 'lg:col-span-2' : 'lg:col-span-3'}><TextInput value={form.organisation} onChange={(organisation) => set({ organisation })} /></Field>}
        </Fields>
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1.5fr_1.5fr]">
          <Field label="Straße und Hausnummer"><TextInput value={form.street} onChange={(street) => set({ street })} /></Field>
          <Field label="PLZ"><TextInput value={form.zip} onChange={(zip) => set({ zip })} /></Field>
          <Field label="Ort"><TextInput value={form.city} onChange={(city) => set({ city })} /></Field>
          <Field label="Staat"><Combobox value={form.country} onChange={(country) => set({ country, eea: form.eea && eeaCountries.includes(country) })} options={foreign ? countries : [{ value: 'DE', label: 'Deutschland' }, ...countries]} placeholder="Name" /></Field>
        </div>
        {foreign ? (
          <>
            <Fields columns={2}>
              <Field label="Steuernummer im Ausland"><TextInput value={form.foreignTin} onChange={(foreignTin) => set({ foreignTin })} /></Field>
              <Field label="Steuernummer beim BZSt" hint="Zwölf Ziffern, steht auf der Freistellungsbescheinigung."><TextInput value={form.bzstNumber} onChange={(bzstNumber) => set({ bzstNumber })} /></Field>
            </Fields>
            <div>
              {eeaCountries.includes(form.country) && <Switch checked={form.eea} onChange={(eea) => set({ eea })} label={person ? 'Staatsangehörigkeit und Wohnsitz in der EU oder im EWR' : 'Sitz in der EU oder im EWR'} hint="Nur dann zählen nachgewiesene Betriebsausgaben (§ 50a Abs. 3 EStG)." />}
              <Switch checked={form.treatyRate !== null} onChange={(on) => set({ treatyRate: on ? 0 : null })} label="Freigrenze für Lizenzen nutzen" hint="Nur wenn ein Doppelbesteuerungsabkommen die deutsche Steuer begrenzt (§ 50c Abs. 2 Satz 1 Nr. 2 EStG). Die Anmeldung bleibt Pflicht." />
              {form.treatyRate !== null && <Field label="Steuersatz, der nach dem Abkommen bleibt (%)" className="max-w-72 mt-2"><NumberInput digits={2} value={form.treatyRate / 100} onChange={(rate) => set({ treatyRate: Math.round((rate ?? 0) * 100) })} /></Field>}
            </div>
          </>
        ) : <Fields columns={3}><TaxFields value={{ state: form.state ?? client.state, taxNumber: form.taxNumber, taxOffice: form.taxOffice }} onChange={set} /></Fields>}
      </Form>
    </Dialog>
  )
}
