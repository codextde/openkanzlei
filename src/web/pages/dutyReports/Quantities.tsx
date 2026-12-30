import { useState } from 'react'
import { FileDown, FileText, Plus } from 'lucide-react'
import { formatMonth, pad, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { packagingKinds, plasticKinds } from '~/core/tax/reliefs/quantities.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, Dialog, Empty, Field, Fields, Form, NumberInput, Select, Spacer, Spinner, Split, Stat, Stats, Table, TextInput, Toolbar } from '../../kit/index.ts'
import type { View } from './shared.tsx'

const kg = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 3 })} kg`
type Kind = 'packaging' | 'plastic'
interface Entry { id: number | null; month: string; material: string; kg: number | null; note: string }
export const Packaging = (props: View) => <Quantities {...props} kind="packaging" />
export const Plastic = (props: View) => <Quantities {...props} kind="plastic" />

function Quantities({ kind, year, mayWrite }: View & { kind: Kind }) {
  const client = useClient()
  const { data } = api.reliefs.quantities.use({ clientId: client.id, kind, year })
  const [entry, setEntry] = useState<Entry | null>(null)
  if (!data) return <Spinner />
  const plastic = kind === 'plastic'
  const names = Object.fromEntries(plastic ? plasticKinds.map(([id, name]) => [id, name]) : packagingKinds) as Record<string, string>
  const month = today().startsWith(String(year)) ? today().slice(0, 7) : `${year}-12`
  const last = data.rows.at(-1)
  const start = () => setEntry({ id: null, month, material: last?.material ?? Object.keys(names)[0]!, kg: null, note: '' })
  const add = mayWrite && <Button icon={Plus} look={data.rows.length ? 'plain' : 'primary'} onClick={start}>Menge</Button>
  const sheet = (type: 'pdf' | 'csv') => fileUrl(`reliefs/${client.id}/quantities/${kind}/${year}/sheet.${type}`)
  return (
    <>
      <Toolbar>{data.rows.length > 0 && add}<Spacer /><Button icon={FileDown} href={sheet('csv')} disabled={!data.rows.length}>CSV</Button><Button look="primary" icon={FileText} href={sheet('pdf')} disabled={!data.rows.length}>Jahresblatt</Button></Toolbar>
      {plastic ? (
        <Stats><Stat label={`Menge ${year}`} value={kg(data.plastic.kg)} /><Stat label="Voraussichtliche Abgabe" value={formatEuro(data.plastic.levy)} /><Stat label="Meldung im Portal DIVID" value={`15.05.${year + 1}`} delta={data.plastic.audit ? 'Mit Bestätigung eines Prüfers' : 'Ohne Prüfung'} /></Stats>
      ) : (
        <Stats><Stat label={`Menge ${year}`} value={kg(data.packaging.kg)} /><Stat label="Datenmeldung an LUCID" value={data.packaging.small ? `01.06.${year + 1}` : 'Wie beim System'} delta={data.packaging.small ? 'Unter 10 Tonnen, einmal im Jahr' : 'Im selben Rhythmus wie die Meldung an das duale System'} /><Stat label={'Vollständigkeits\u00aderklärung'} value={data.packaging.statement ? `15.05.${year + 1}` : 'Nicht nötig'} /></Stats>
      )}
      <Split side={(plastic ? data.plastic.rows : data.packaging.rows).length > 0 && (
        <Card flush title="Jahressummen">
          <Table<{ id: string; name: string; kg: number; levy?: number }> rows={plastic ? data.plastic.rows : data.packaging.rows} rowKey={(r) => r.id} columns={[{ key: 'name', label: plastic ? 'Art' : 'Material' }, { key: 'kg', label: 'Menge', type: 'number', render: (r) => kg(r.kg) }, ...(plastic ? [{ key: 'levy', label: 'Abgabe', type: 'money' as const, total: true }] : [])]} />
        </Card>
      )}>
        <Card flush title="Mengen nach Monaten">
          {data.rows.length === 0 ? <Empty title="Noch keine Mengen" action={add}>{plastic ? 'Tragen Sie ein, wie viel Kilogramm Einwegprodukte aus Kunststoff erstmals in Deutschland verkauft wurden.' : 'Tragen Sie die Verpackungen ein, die mit Ware gefüllt erstmals auf den deutschen Markt kamen. Am einfachsten aus Stückzahl mal Gewicht.'}</Empty> : (
            <Table rows={data.rows} rowKey={(r) => r.id} onRow={mayWrite ? (r) => setEntry(r) : undefined} columns={[
              { key: 'month', label: 'Monat', render: (r) => formatMonth(`${r.month}-01`) }, { key: 'material', label: plastic ? 'Art' : 'Material', value: (r) => names[r.material] }, { key: 'kg', label: 'Menge', type: 'number', render: (r) => kg(r.kg) }, { key: 'note', label: 'Notiz', wide: true, sortable: false },
            ]} />
          )}
        </Card>
      </Split>
      <Callout>{plastic ? 'Das Umweltbundesamt nimmt die Meldung nur im Portal DIVID entgegen, eine Datei zum Hochladen ist nicht veröffentlicht. Das Jahresblatt nennt die Zahlen zum Eintippen und den Nachweis für die Prüfung.' : 'LUCID und das duale System müssen dieselben Mengen bekommen. Das Jahresblatt nennt sie nach Materialart zum Eintippen.'}</Callout>
      {entry && <EntryDialog key={entry.id} start={entry} kind={kind} year={year} names={names} onClose={() => setEntry(null)} />}
    </>
  )
}

function EntryDialog({ start, kind, year, names, onClose }: { start: Entry; kind: Kind; year: number; names: Record<string, string>; onClose: () => void }) {
  const client = useClient()
  const [e, setE] = useState(start)
  const set = (change: Partial<Entry>) => setE({ ...e, ...change })
  const save = api.reliefs.saveQuantity.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.reliefs.removeQuantity.useMutation({ success: 'Entfernt', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Menge" footer={<>
      {e.id && <span className="mr-auto"><Button look="quiet" busy={remove.isPending} onClick={() => remove.mutate({ clientId: client.id, id: e.id! })}>Entfernen</Button></span>}
      <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="quantity" busy={save.isPending} disabled={!e.kg}>Speichern</Button>
    </>}>
      <Form id="quantity" className="grid gap-3.5" onSubmit={() => save.mutate({ clientId: client.id, id: e.id, kind, month: e.month, material: e.material, kg: e.kg!, note: e.note })}>
        <Field label={kind === 'plastic' ? 'Art' : 'Material'}><Select value={e.material} onChange={(material) => set({ material })} options={names} /></Field>
        <Fields>
          <Field label="Monat"><Select value={e.month} onChange={(m) => set({ month: m })} options={Array.from({ length: 12 }, (_, i) => ({ value: `${year}-${pad(i + 1)}`, label: formatMonth(`${year}-${pad(i + 1)}-01`) }))} /></Field>
          <Field label="Menge in kg"><NumberInput digits={3} value={e.kg} onChange={(n) => set({ kg: n })} autoFocus /></Field>
        </Fields>
        <Field label="Notiz" hint="Zum Beispiel Stückzahl und Gewicht je Stück"><TextInput value={e.note} onChange={(note) => set({ note })} /></Field>
      </Form>
    </Dialog>
  )
}
