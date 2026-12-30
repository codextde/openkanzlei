import { useState } from 'react'
import { FileText, House, Plus } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { labourTotals } from '~/core/industry/construction/labour.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Card, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, Select, Switch, Table, TextInput } from '../../../kit/index.ts'
import { file, PartnerInput } from './shared.tsx'

type Row = Out<'industry', 'buildLabour'>[number]

export default function Labour() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const { data } = api.industry.buildLabour.use({ clientId: client.id })
  const store = api.industry.buildFileLabour.useMutation({ success: 'Brief liegt unter Dokumente' })
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Schreiben</Button>
  return (
    <>
      <Card flush title="Bescheinigungen § 35a EStG" actions={add}>
        <Table<Row>
          rows={data} rowKey={(r) => r.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={House} title="Noch keine Bescheinigung" action={add}>Privatkunden bekommen 20 % der Arbeitskosten vom Finanzamt zurück, höchstens 1.200 € im Jahr. Dafür brauchen sie Arbeit und Material getrennt.</Empty>}
          columns={[
            { key: 'partner', label: 'Kunde', render: (r) => <span className="block py-1.5">{r.partner}<span className="block text-sm text-muted">{r.doc1}, {r.text}</span></span> },
            { key: 'paidOn', label: 'Bezahlt', type: 'date', wide: true },
            { key: 'eligible', label: 'Arbeitskosten mit Steuer', type: 'money' },
            { key: 'benefit', label: 'Spart der Kunde', type: 'money', wide: true, render: (r) => (r.benefit > 0 ? <Money cents={r.benefit} /> : <Badge tone="warn">Nicht begünstigt</Badge>) },
            { key: 'letter', label: '', sortable: false, render: (r) => <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}><Button size="sm" icon={FileText} href={file(client.id, `labour/${r.id}`)}>PDF</Button>{mayWrite && (r.documentId ? <Badge tone="good">Abgelegt</Badge> : <Button size="sm" look="quiet" onClick={() => store.mutate({ clientId: client.id, id: r.id })}>Ablegen</Button>)}</span> },
          ]}
        />
      </Card>
      <p className="text-muted">Zu den Arbeitskosten zählen auch Fahrt und Maschinen, jeweils mit Umsatzsteuer. Material zählt nicht (§ 35a Abs. 5 EStG).</p>
      {editing && <LabourForm row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function LabourForm({ row, onClose }: { row: Row | null; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState(() => ({
    partnerId: row?.partnerId ?? null, doc1: row?.doc1 ?? '', docDate: row?.docDate ?? (today() as string | null), paidOn: row?.paidOn ?? (today() as string | null), place: row?.place ?? '', text: row?.text ?? '',
    labour: row?.labour ?? (null as number | null), travel: row?.travel ?? (null as number | null), machine: row?.machine ?? (null as number | null), material: row?.material ?? (null as number | null), vatRate: row?.vatRate ?? 19, byTransfer: row ? Boolean(row.byTransfer) : true, funded: Boolean(row?.funded),
  }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.buildSaveLabour.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.industry.buildRemoveLabour.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const amounts = { labour: form.labour ?? 0, travel: form.travel ?? 0, machine: form.machine ?? 0, material: form.material ?? 0 }
  const t = labourTotals({ ...amounts, vatRate: form.vatRate, byTransfer: form.byTransfer && !form.funded, date: form.paidOn ?? today() })
  return (
    <Dialog open title={row ? `Bescheinigung zu ${row.doc1}` : 'Bescheinigung schreiben'} onClose={onClose} footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ clientId, id: row.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="labour" busy={save.isPending} disabled={!form.partnerId}>Speichern</Button></>}>
      <Form id="labour" onSubmit={() => form.partnerId && save.mutate({ clientId, id: row?.id, projectId: row?.projectId ?? null, ...form, partnerId: form.partnerId, ...amounts, docDate: form.docDate ?? today(), paidOn: form.paidOn ?? today(), place: form.place || null })}>
        <Fields>
          <Field label="Kunde"><PartnerInput kind="customer" value={form.partnerId} onChange={(partnerId) => set({ partnerId })} /></Field>
          <Field label="Rechnung"><TextInput value={form.doc1} onChange={(doc1) => set({ doc1 })} /></Field>
          <Field label="Rechnung vom"><DateInput value={form.docDate} onChange={(docDate) => set({ docDate })} /></Field>
          <Field label="Bezahlt am"><DateInput value={form.paidOn} onChange={(paidOn) => set({ paidOn })} /></Field>
          <Field label="Arbeiten"><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
          <Field label="Ort" hint="Leer: Anschrift des Kunden"><TextInput value={form.place} onChange={(place) => set({ place })} /></Field>
          <Field label="Arbeitslohn netto"><MoneyInput value={form.labour} onChange={(labour) => set({ labour })} /></Field>
          <Field label="Fahrt netto"><MoneyInput value={form.travel} onChange={(travel) => set({ travel })} /></Field>
          <Field label="Maschinen netto"><MoneyInput value={form.machine} onChange={(machine) => set({ machine })} /></Field>
          <Field label="Material netto"><MoneyInput value={form.material} onChange={(material) => set({ material })} /></Field>
          <Field label="Umsatzsteuer"><Select value={String(form.vatRate)} onChange={(v) => set({ vatRate: Number(v) })} options={{ 19: '19 %', 7: '7 %', 0: 'Ohne' }} /></Field>
        </Fields>
        <div className="grid gap-1 mt-4">
          <Switch checked={form.byTransfer} onChange={(byTransfer) => set({ byTransfer })} label="Überwiesen" hint="Bar bezahlte Rechnungen erkennt das Finanzamt nicht an" />
          <Switch checked={form.funded} onChange={(funded) => set({ funded })} label="Öffentlich gefördert" hint="Zum Beispiel ein Zuschuss der KfW. Dann gibt es keine Ermäßigung." />
        </div>
        <div className="mt-4"><Facts items={[['Rechnungsbetrag', <Money cents={t.total} />], ['Begünstigte Arbeitskosten', <strong><Money cents={t.eligible} /></strong>], ['Der Kunde spart bis zu', formatEuro(t.benefit)]]} /></div>
      </Form>
    </Dialog>
  )
}
