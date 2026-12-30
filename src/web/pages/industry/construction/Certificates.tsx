import { useState } from 'react'
import { BadgeCheck, ExternalLink, Plus, Truck } from 'lucide-react'
import { addDays, addMonths, formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, Fields, Form, Select, Table, TextInput } from '../../../kit/index.ts'
import { PartnerInput } from './shared.tsx'

type Data = Out<'industry', 'buildCertificates'>
type Row = Data['rows'][number]
type Supplier = Data['suppliers'][number]
type Finding = Out<'industry', 'buildReverseCheck'>[number]
const states = { valid: ['good', 'Gültig'], ending: ['warn', 'Läuft ab'], expired: ['bad', 'Abgelaufen'], future: ['plain', 'Gilt noch nicht'] } as const
const kinds = { exemption: 'Freistellung von der Bauabzugsteuer (§ 48b EStG)', builder: 'Nachweis Bauleistungen USt 1 TG (§ 13b UStG)' }
const findings = {
  inputTax: 'Mit Vorsteuer gebucht. Sie sind Bauunternehmen und schulden die Steuer selbst. Bitte auf ein Konto für § 13b umbuchen.',
  outputTax: 'Mit Umsatzsteuer berechnet, obwohl der Kunde den Nachweis USt 1 TG vorgelegt hat.',
  proof: 'Ohne Steuer berechnet, aber für den Tag der Leistung fehlt der Nachweis USt 1 TG des Kunden.',
}

export default function Certificates() {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const [supplier, setSupplier] = useState<Supplier | 'new' | null>(null)
  const { data } = api.industry.buildCertificates.use({ clientId: client.id })
  const { data: found } = api.industry.buildReverseCheck.use({ clientId: client.id, fiscalYearId: year.id })
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Erfassen</Button>
  return (
    <>
      {data && !data.builder && <Callout title="Kein eigener Nachweis USt 1 TG">Ist der Betrieb selbst Bauunternehmen, erfassen Sie hier seinen Nachweis vom Finanzamt. Ohne ihn prüft das Programm Eingangsrechnungen nicht auf § 13b UStG.</Callout>}
      <Card flush title="Bescheinigungen" actions={add}>
        <Table<Row>
          rows={data?.rows} rowKey={(r) => r.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={BadgeCheck} title="Noch keine Bescheinigung" action={add}>Mit einer gültigen Freistellung zahlen Sie Nachunternehmer ohne Steuerabzug. Mit dem Nachweis USt 1 TG gehen Rechnungen ohne Umsatzsteuer raus.</Empty>}
          columns={[
            { key: 'partner', label: 'Für', value: (r) => r.partner ?? '', render: (r) => <span className="block py-1.5">{r.partner ?? client.name}<span className="block text-sm text-muted">{r.kind === 'exemption' ? 'Freistellung § 48b EStG' : 'Nachweis USt 1 TG'}{r.onlyFor && `, nur für ${r.onlyFor}`}</span></span> },
            { key: 'number', label: 'Nummer', wide: true },
            { key: 'checkedOn', label: 'Geprüft am', type: 'date', wide: true },
            { key: 'validTo', label: 'Gültig bis', type: 'date' },
            { key: 'state', label: 'Stand', render: (r) => <Badge tone={states[r.state][0]}>{states[r.state][1]}</Badge> },
          ]}
        />
      </Card>
      <Card flush title="Baubetriebe unter den Lieferanten" actions={mayWrite && <Button icon={Plus} onClick={() => setSupplier('new')}>Betrieb wählen</Button>}>
        <Table<Supplier>
          rows={data?.suppliers} rowKey={(s) => s.partnerId} onRow={mayWrite ? setSupplier : undefined}
          empty={<Empty icon={Truck} title="Noch kein Baubetrieb gewählt">Wählen Sie die Lieferanten, die für Sie bauen. Für sie prüft das Programm Steuerabzug und § 13b UStG.</Empty>}
          columns={[{ key: 'name', label: 'Betrieb' }, { key: 'office', label: 'Finanzamt', wide: true }, { key: 'exemption', label: 'Freistellung', render: (s) => (s.exemption ? <Badge tone={states[s.exemption.state][0]}>{s.exemption.state === 'expired' ? 'abgelaufen' : 'bis'} {formatDate(s.exemption.validTo)}</Badge> : <Badge tone="bad">Fehlt</Badge>) }]}
        />
      </Card>
      {found && found.length > 0 && (
        <Card flush title={`Umkehr der Steuerschuld ${year.name}`}>
          <Table<Finding>
            rows={found} rowKey={(f) => `${f.entryId} ${f.kind}`}
            columns={[
              { key: 'partner', label: 'Beleg', render: (f) => <span className="block py-1.5">{f.partner}<span className="block text-sm text-muted">{f.doc1}, {formatDate(f.date)}</span></span> },
              { key: 'kind', label: 'Was nicht passt', sortable: false, render: (f) => <span className="whitespace-normal">{findings[f.kind]}</span> },
              { key: 'net', label: 'Netto', type: 'money' },
            ]}
          />
        </Card>
      )}
      <p className="text-muted">Reparaturen und Wartung bis 500 € netto sind keine Bauleistung und fehlen deshalb in der Prüfung (UStAE 13b.2). <a className="text-accent inline-flex items-center gap-1" href="https://eibe.bff-online.de/eibe/" target="_blank" rel="noreferrer">Freistellung beim Bundeszentralamt prüfen <ExternalLink size={13} /></a></p>
      {editing && <CertificateForm row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {supplier && <SupplierForm row={supplier === 'new' ? null : supplier} onClose={() => setSupplier(null)} />}
    </>
  )
}

function CertificateForm({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(() => ({ kind: row?.kind ?? ('exemption' as Row['kind']), own: row ? row.partnerId === null : false, partnerId: row?.partnerId ?? null, number: row?.number ?? '', office: row?.office ?? '', validFrom: row?.validFrom ?? (today() as string | null), validTo: row?.validTo ?? (addDays(addMonths(today(), 36), -1) as string | null), onlyFor: row?.onlyFor ?? '', checkedOn: row?.checkedOn ?? null }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.buildSaveCertificate.useMutation({ success: 'Bescheinigung gespeichert', onSuccess: onClose })
  const remove = api.industry.buildRemoveCertificate.useMutation({ success: 'Bescheinigung gelöscht', onSuccess: onClose })
  const owner = form.own ? 'own' : form.kind === 'exemption' ? 'supplier' : 'customer'
  return (
    <Dialog open title={row ? 'Bescheinigung ändern' : 'Bescheinigung erfassen'} onClose={onClose} footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ clientId: client.id, id: row.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="certificate" busy={save.isPending} disabled={!form.own && !form.partnerId}>Speichern</Button></>}>
      <Form id="certificate" onSubmit={() => save.mutate({ clientId: client.id, id: row?.id, kind: form.kind, partnerId: form.own ? null : form.partnerId, number: form.number || null, office: form.office || null, validFrom: form.validFrom ?? today(), validTo: form.validTo ?? '', onlyFor: form.onlyFor || null, checkedOn: form.checkedOn })}>
        <div className="grid gap-3.5">
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind, partnerId: null })} options={kinds} /></Field>
          <Fields>
            <Field label="Ausgestellt für"><Select value={owner} onChange={(v) => set({ own: v === 'own', partnerId: null })} options={form.kind === 'exemption' ? { supplier: 'Einen Lieferanten', own: client.name } : { customer: 'Einen Kunden', own: client.name }} /></Field>
            {!form.own && <Field label={form.kind === 'exemption' ? 'Lieferant' : 'Kunde'}><PartnerInput kind={form.kind === 'exemption' ? 'supplier' : 'customer'} value={form.partnerId} onChange={(partnerId) => set({ partnerId })} /></Field>}
            <Field label="Gültig von"><DateInput value={form.validFrom} onChange={(validFrom) => set({ validFrom })} /></Field>
            <Field label="Gültig bis"><DateInput value={form.validTo} onChange={(validTo) => set({ validTo })} /></Field>
            <Field label="Sicherheitsnummer"><TextInput value={form.number} onChange={(number) => set({ number })} /></Field>
            <Field label="Finanzamt"><TextInput value={form.office} onChange={(office) => set({ office })} /></Field>
            {form.kind === 'exemption' && <Field label="Nur für einen Auftrag" hint="Leer: gilt für alle Aufträge"><TextInput value={form.onlyFor} onChange={(onlyFor) => set({ onlyFor })} /></Field>}
            <Field label="Echtheit geprüft am" hint="Abfrage beim Bundeszentralamt für Steuern"><DateInput value={form.checkedOn} onChange={(checkedOn) => set({ checkedOn })} /></Field>
          </Fields>
        </div>
      </Form>
    </Dialog>
  )
}

function SupplierForm({ row, onClose }: { row: Supplier | null; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState({ partnerId: row?.partnerId ?? null, office: row?.office ?? '', officeIban: row?.officeIban ?? '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.buildSaveSupplier.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const send = (builder: boolean) => form.partnerId && save.mutate({ clientId, partnerId: form.partnerId, builder, office: form.office || null, officeIban: form.officeIban || null })
  return (
    <Dialog open title={row ? row.name : 'Baubetrieb wählen'} onClose={onClose} footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => send(false)}>Aus der Liste nehmen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="supplier" busy={save.isPending} disabled={!form.partnerId}>Speichern</Button></>}>
      <Form id="supplier" onSubmit={() => send(true)}>
        <div className="grid gap-3.5">
          {!row && <Field label="Lieferant"><PartnerInput kind="supplier" value={form.partnerId} onChange={(partnerId) => set({ partnerId })} /></Field>}
          <Field label="Finanzamt des Betriebs" hint="Dorthin geht ein Steuerabzug, nicht an Ihr eigenes Finanzamt"><TextInput value={form.office} onChange={(office) => set({ office })} /></Field>
          <Field label="IBAN des Finanzamts"><TextInput value={form.officeIban} onChange={(officeIban) => set({ officeIban })} /></Field>
        </div>
      </Form>
    </Dialog>
  )
}
