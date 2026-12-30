import { useState } from 'react'
import { Church, Plus } from 'lucide-react'
import { type BusinessState, businessStates, vatStates } from '~/core/industry/church/business.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, Dialog, Empty, Field, Fields, Form, MoneyInput, Spinner, Stat, Stats, Table, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'

type Data = Out<'industry', 'churchActivities'>
type Row = Data['rows'][number]
type Draft = Pick<Row, 'name' | 'sovereign' | 'assets' | 'lease' | 'competition' | 'note' | 'turnover' | 'profit'> & { id?: number }
const tones: Record<BusinessState, 'plain' | 'warn' | 'good'> = { sovereign: 'plain', assets: 'plain', small: 'good', business: 'warn' }

export function Activities() {
  const { clientId, fiscalYearId } = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.churchActivities.use({ clientId, fiscalYearId })
  const [editing, setEditing] = useState<Draft | null>(null)
  if (!data) return <Spinner />
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing({ name: '', sovereign: false, assets: false, lease: false, competition: false, note: null, turnover: null, profit: null })}>Tätigkeit anlegen</Button>
  const business = data.rows.filter((r) => r.state === 'business')
  const taxes = business.reduce((n, r) => n + (r.tax ? r.tax.tax + r.tax.surcharge : 0), 0)
  return (
    <>
      <Callout>Körperschaften des öffentlichen Rechts zahlen Körperschaftsteuer nur für ihre Betriebe gewerblicher Art (§ 1 Abs. 1 Nr. 6, § 4 KStG). Für die Umsatzsteuer zählt § 2b UStG.</Callout>
      {data.rows.length > 0 && (
        <Stats>
          <Stat label="Tätigkeiten" value={data.rows.length} />
          <Stat label="Betriebe gewerblicher Art" value={business.length} />
          <Stat label={`Umsatz der Betriebe ${data.year}`} value={formatEuro(business.reduce((n, r) => n + (r.turnover ?? 0), 0))} />
          <Stat label="Voraussichtliche Steuer" value={formatEuro(taxes)} delta={`Je Betrieb ${formatEuro(data.allowance)} frei, dann ${data.corporateTax} % und Solidaritätszuschlag`} />
        </Stats>
      )}
      <Card flush title={`Tätigkeiten ${data.year}`} actions={data.rows.length > 0 && add}>
        <Table<Row>
          rows={data.rows} rowKey={(r) => r.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={Church} title="Noch keine Tätigkeiten" action={add}>Zum Beispiel Gemeindecafé, Pfarrfest, Verkauf am Schriftenstand oder Photovoltaik. Jede wird für sich eingeordnet.</Empty>}
          columns={[
            { key: 'name', label: 'Tätigkeit', render: (r) => <span className="block py-1">{r.name}{r.note && <span className="block text-sm text-muted">{r.note}</span>}</span> },
            { key: 'state', label: 'Einordnung', sortable: false, render: (r) => <Badge tone={tones[r.state]}>{businessStates[r.state]}</Badge> },
            { key: 'vat', label: 'Umsatzsteuer, § 2b UStG', wide: true, sortable: false, render: (r) => (r.turnover === null ? null : vatStates[r.vat]) },
            { key: 'before', label: String(data.year - 1), type: 'money', wide: true },
            { key: 'turnover', label: 'Umsatz', type: 'money' },
            { key: 'profit', label: 'Gewinn', type: 'money', wide: true },
          ]}
        />
      </Card>
      <p className="text-sm text-muted">Ein Umsatz über {formatEuro(data.limits.regular)} spricht in der Regel für einen Betrieb gewerblicher Art, über {formatEuro(data.limits.unit)} auch für eine eigene Einrichtung (R 4.1 KStR). Darunter kommt es auf den Wettbewerb an. Hoheitliche Tätigkeiten bis {formatEuro(data.limits.competition)} im Jahr machen nicht zum Unternehmer. Wer das alte Recht gewählt hat, wendet § 2b UStG erst auf Leistungen ab 2027 an (§ 27 Abs. 22a UStG).</p>
      {editing && <ActivityDialog draft={editing} year={data.year} onClose={() => setEditing(null)} />}
    </>
  )
}

function ActivityDialog({ draft, year, onClose }: { draft: Draft; year: number; onClose: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState(draft)
  const set = (change: Partial<Draft>) => setForm({ ...form, ...change })
  const save = api.industry.churchSaveActivity.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.industry.churchRemoveActivity.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  return (
    <Dialog
      open title={draft.id ? draft.name : 'Tätigkeit anlegen'} onClose={onClose}
      footer={<>{draft.id && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate({ clientId, id: draft.id! })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="church-activity" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="church-activity" onSubmit={() => save.mutate({ clientId, id: draft.id, year, name: form.name, sovereign: form.sovereign, assets: form.assets, lease: form.lease, competition: form.competition, note: form.note || null, turnover: form.turnover, profit: form.profit })}>
        <Fields>
          <Field label="Bezeichnung" className="sm:col-span-2"><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label={`Umsatz ${year}`} hint="Ohne Umsatzsteuer"><MoneyInput value={form.turnover} onChange={(turnover) => set({ turnover })} /></Field>
          <Field label={`Gewinn ${year}`} hint="Nur für einen Betrieb gewerblicher Art"><MoneyInput value={form.profit} onChange={(profit) => set({ profit })} /></Field>
        </Fields>
        <div className="mt-4 grid gap-0.5">
          <Checkbox checked={form.sovereign} onChange={(sovereign) => set({ sovereign })} label="Dient der Ausübung öffentlicher Gewalt, zum Beispiel ein Friedhof als Monopol" />
          <Checkbox checked={form.assets} onChange={(assets) => set({ assets })} label="Nur Verwaltung eigenen Vermögens, zum Beispiel Vermietung" />
          <Checkbox checked={form.lease} onChange={(lease) => set({ lease })} label="Verpachtung eines ganzen Betriebs" />
          <Checkbox checked={form.competition} onChange={(competition) => set({ competition })} label="Steht unmittelbar im Wettbewerb mit Unternehmen" />
        </div>
        <div className="mt-3"><Field label="Bemerkung"><TextInput value={form.note} onChange={(note) => set({ note })} /></Field></div>
      </Form>
    </Dialog>
  )
}
