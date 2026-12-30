import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Dialog, Field, Form, Table, TextInput } from '../../kit/index.ts'
import type { Overview } from './List.tsx'
import { PartyDialog } from './Parties.tsx'

type Row = Overview['suggestions'][number]

/** Paid above the limit without a certificate: the person decides whether it was building work. */
export function Suggestions({ rows, mayWrite }: { rows: Row[]; mayWrite: boolean }) {
  const client = useClient()
  const [adopt, setAdopt] = useState<Row | null>(null)
  const ignore = api.withholding.ignorePartner.useMutation({ success: 'Wird nicht mehr vorgeschlagen' })
  return (
    <Card title="Zu prüfen">
      <p className="text-muted mb-1">Diese Lieferanten haben laut Buchführung mehr als die Freigrenze erhalten, ohne dass eine Freistellungsbescheinigung vorliegt. War es eine Bauleistung, haftet Ihr Mandant für die nicht einbehaltene Steuer (§ 48a Abs. 3 EStG).</p>
      {rows.map((r) => (
        <div key={r.partnerId} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 mt-3">
          <div className="min-w-0 flex-1 basis-64">
            <div className="font-medium">{r.name}</div>
            <div className="text-sm text-muted">{formatEuro(r.total)}{r.reverse && ' mit Umsatzsteuer nach § 13b UStG'}, {r.payments.length === 1 ? 'eine Zahlung' : `${r.payments.length} Zahlungen`}{r.accounts.length > 0 && `, gebucht auf ${r.accounts.join(', ')}`}</div>
          </div>
          {mayWrite && <div className="flex gap-2"><Button size="sm" busy={ignore.isPending} onClick={() => ignore.mutate({ clientId: client.id, partnerId: r.partnerId })}>Keine Bauleistung</Button><Button size="sm" onClick={() => setAdopt(r)}>Übernehmen</Button></div>}
        </div>
      ))}
      {adopt && <AdoptDialog row={adopt} onClose={() => setAdopt(null)} />}
    </Card>
  )
}

/** Suppliers abroad who may be a recipient: the person decides what they were paid for. */
export function Abroad({ rows, mayWrite }: { rows: Overview['abroad']; mayWrite: boolean }) {
  const client = useClient()
  const [adopt, setAdopt] = useState<Overview['abroad'][number] | null>(null)
  const ignore = api.withholding.ignorePartner.useMutation({ success: 'Wird nicht mehr vorgeschlagen' })
  return (
    <Card title="Zu prüfen">
      <p className="text-muted mb-1">Diese Lieferanten im Ausland wurden laut Buchführung für Rechte, Auftritte oder als Aufsichtsrat bezahlt. Dafür kann ein Steuerabzug fällig sein (§ 50a Abs. 1 EStG).</p>
      {rows.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 mt-3">
          <div className="min-w-0 flex-1 basis-64">
            <div className="font-medium">{r.name}</div>
            <div className="text-sm text-muted">{formatEuro(r.total)}, {r.count === 1 ? 'eine Zahlung' : `${r.count} Zahlungen`}, gebucht auf {r.accounts.join(', ')}</div>
          </div>
          {mayWrite && <div className="flex gap-2"><Button size="sm" busy={ignore.isPending} onClick={() => ignore.mutate({ clientId: client.id, partnerId: r.id })}>Kein Steuerabzug</Button><Button size="sm" onClick={() => setAdopt(r)}>Empfänger anlegen</Button></div>}
        </div>
      ))}
      {adopt && <PartyDialog kind="foreign" party={null} supplier={adopt} onClose={() => setAdopt(null)} />}
    </Card>
  )
}

function AdoptDialog({ row, onClose }: { row: Row; onClose: () => void }) {
  const client = useClient()
  const [description, setDescription] = useState('')
  const [selected, setSelected] = useState(new Set<string | number>(row.payments.map((p) => p.entryId)))
  const save = api.withholding.adoptPayments.useMutation({ success: 'Zahlungen übernommen', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={`Zahlungen an ${row.name}`} hint="Sie sind voll ausgezahlt und gelten deshalb als nicht einbehalten. Liegt doch eine Bescheinigung vor, tragen Sie sie danach beim Unternehmen ein."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="adopt" disabled={!selected.size} busy={save.isPending}>Übernehmen</Button></>}>
      <Form id="adopt" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, partnerId: row.partnerId, entryIds: [...selected].map(Number), description })}>
        <Field label="Art der Bauleistung" hint="Das Finanzamt verlangt sie in der Anmeldung, zum Beispiel „Dachsanierung Werkhalle“."><TextInput value={description} onChange={setDescription} /></Field>
        <Table rows={row.payments} rowKey={(p) => p.entryId} selection={{ selected, onChange: setSelected }} columns={[{ key: 'date', label: 'Gezahlt', type: 'date', render: (p) => formatDate(p.date) }, { key: 'doc', label: 'Beleg' }, { key: 'amount', label: 'Betrag', type: 'money', total: true }]} />
      </Form>
    </Dialog>
  )
}
