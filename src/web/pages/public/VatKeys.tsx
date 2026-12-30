import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { type KeyBasis, keyBases, leastUse, shareOf } from '~/core/public/vat.ts'
import { api } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Callout, Card, Empty, Field, Fields, NumberInput, Segmented, Select, Table, TextArea } from '../../kit/index.ts'
import { FormDialog, ProductInput, type TownScope } from './shared.tsx'
import type { ReadyVat } from './TownVat.tsx'

type Key = ReadyVat['keys'][number]
type LongUse = ReadyVat['assets'][number]
const percent = (n: number) => `${n.toLocaleString('de-DE')} %`

/** Input tax of a product that serves taxed and other purposes is deductible in part (§ 15 Abs. 4 UStG). */
export function VatKeys({ scope, data }: { scope: TownScope; data: ReadyVat }) {
  const { clientId, year } = scope
  const mayWrite = useCan('rewe:write')
  const [editing, setEditing] = useState<Key | 'new' | null>(null)
  const book = api.public.bookFinalKeys.useMutation({ success: (r) => (r.amount ? `${formatEuro(Math.abs(r.amount))} ${r.amount > 0 ? 'mehr' : 'weniger'} Vorsteuer gebucht` : 'Alles ist schon gebucht') })
  const open = data.keys.some((k) => k.correction)
  return (
    <>
      <Card title={`Abziehbare Vorsteuer ${year} je Produkt`} flush actions={mayWrite && <>{open && <Button size="sm" busy={book.isPending} onClick={() => book.mutate({ clientId, year })}>Berichtigung buchen</Button>}<Button size="sm" look="primary" onClick={() => setEditing('new')}>Schlüssel festlegen</Button></>}>
        <Table<Key>
          rows={data.keys} rowKey={(k) => k.product} onRow={mayWrite ? setEditing : undefined}
          columns={[
            { key: 'product', label: 'Produkt', render: (k) => <span className="block py-1">{k.product} {k.name}<span className="block text-sm text-muted">{k.basis ? keyBases[k.basis] : 'Noch kein Schlüssel'}{k.from !== null && k.from !== year && `, aus ${k.from}`}</span></span> },
            { key: 'share', label: 'Abziehbar', type: 'number', render: (k) => (k.final !== null ? <span>{percent(k.final)}<span className="block text-sm text-muted">vorläufig {percent(k.share ?? 0)}</span></span> : k.share === null ? '' : percent(k.share)) },
            { key: 'whole', label: 'Vorsteuer', type: 'money', wide: true, total: true }, { key: 'deducted', label: 'Abgezogen', type: 'money', total: true, value: (k) => k.deducted + k.corrected },
            { key: 'correction', label: 'Noch zu berichtigen', type: 'money', wide: true, total: true },
          ]}
          empty={<Empty title="Noch kein Schlüssel">Bevor eine Rechnung mit Vorsteuer angeordnet wird, braucht ihr Produkt einen Anteil: ganz, gar nicht oder nach Fläche, Zeit oder Personal.</Empty>}
        />
      </Card>
      {data.assets.length > 0 && <LongUses clientId={clientId} rows={data.assets} mayWrite={mayWrite} />}
      {editing && <KeyDialog scope={scope} row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function KeyDialog({ scope: { clientId, year, info }, row, onClose }: { scope: TownScope; row: Key | null; onClose: () => void }) {
  const [form, setForm] = useState({ product: row?.product ?? '', basis: row?.basis ?? ('area' as KeyBasis), share: row?.share ?? null, used: row?.used ?? null, total: row?.total ?? null, final: row?.final ?? null, note: row?.note ?? '' })
  const [counted, setCounted] = useState(!row || row.used !== null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveVatKey.useMutation({ success: (r) => `Gespeichert: ${percent(r.share)} abziehbar`, onSuccess: onClose })
  const split = form.basis !== 'full' && form.basis !== 'none'
  const found = counted ? (form.used !== null && form.total !== null ? shareOf(form.used, form.total) : null) : form.share
  return (
    <FormDialog title={row ? `${row.product} ${row.name}` : 'Schlüssel festlegen'} hint={`Gilt ab ${year}, bis Sie einen neuen festlegen`} action="Speichern" busy={save.isPending} disabled={!form.product || (split && found === null)} onClose={onClose}
      onSubmit={() => save.mutate({ clientId, year, product: form.product, basis: form.basis, share: counted ? null : form.share, used: split && counted ? form.used : null, total: split && counted ? form.total : null, final: form.final, note: form.note || null })}>
      {!row && <Field label="Produkt"><ProductInput info={info} value={form.product} onChange={(product) => set({ product })} /></Field>}
      <Field label="Wofür das Produkt genutzt wird, richtet sich nach"><Select<KeyBasis> value={form.basis} onChange={(basis) => set({ basis })} options={keyBases} /></Field>
      {split && <>
        <div><Segmented label="Angabe" value={counted ? 'counted' : 'share'} onChange={(v) => setCounted(v === 'counted')} items={[{ value: 'counted', label: 'Aus Werten rechnen' }, { value: 'share', label: 'Anteil eintragen' }]} /></div>
        {counted ? (
          <Fields>
            <Field label="Für steuerpflichtige Umsätze" hint="Zum Beispiel Quadratmeter oder Stunden"><NumberInput digits={2} min={0} value={form.used} onChange={(used) => set({ used })} /></Field>
            <Field label="Insgesamt"><NumberInput digits={2} min={0} value={form.total} onChange={(total) => set({ total })} /></Field>
          </Fields>
        ) : <Field label="Anteil in Prozent"><NumberInput digits={2} min={0} max={100} value={form.share} onChange={(share) => set({ share })} /></Field>}
        {found !== null && <p className="text-sm text-muted">Abziehbar sind {percent(found)} der Vorsteuer.{found < leastUse && ` Unter ${leastUse} % gehören Gegenstände nicht zum Unternehmen, ihre Vorsteuer ist gar nicht abziehbar (§ 15 Abs. 1 Satz 2 UStG).`}</p>}
        <Field label="Endgültiger Anteil in Prozent" hint={`Erst nach dem Ende von ${year}. Der Unterschied steht dann nur in der Jahreserklärung.`}><NumberInput digits={2} min={0} max={100} value={form.final} onChange={(final) => set({ final })} /></Field>
      </>}
      <Field label="Begründung" hint={form.basis === 'turnover' ? 'Pflicht: warum keine genauere Aufteilung möglich ist (§ 15 Abs. 4 Satz 3 UStG)' : 'Woher die Werte kommen, für eine Betriebsprüfung'}><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
    </FormDialog>
  )
}

function LongUses({ clientId, rows, mayWrite }: { clientId: number; rows: LongUse[]; mayWrite: boolean }) {
  const watch = api.public.watchAsset.useMutation({ success: 'Steht jetzt unter Umsatzsteuer, Vorsteuer aufteilen' })
  return (
    <Card title="Anschaffungen mit mehr als 1.000 € Vorsteuer" flush>
      <Table<LongUse>
        rows={rows} rowKey={(r) => r.id}
        columns={[
          { key: 'text', label: 'Anschaffung', render: (r) => <span className="block py-1">{r.text}<span className="block text-sm text-muted">{formatDate(r.date)}, Produkt {r.product}</span></span> },
          { key: 'whole', label: 'Vorsteuer', type: 'money', wide: true }, { key: 'deducted', label: 'Abgezogen', type: 'money', wide: true },
          { key: 'x', label: '', sortable: false, width: 250, render: (r) => mayWrite && <span className="flex flex-wrap gap-1 py-1"><Button size="sm" onClick={() => watch.mutate({ clientId, id: r.id, land: false })}>5 Jahre beobachten</Button><Button size="sm" onClick={() => watch.mutate({ clientId, id: r.id, land: true })}>Gebäude, 10 Jahre</Button></span> },
        ]}
      />
      <div className="p-4"><Callout>Ändert sich die Nutzung in dieser Zeit, wird die Vorsteuer berichtigt (§ 15a UStG).</Callout></div>
    </Card>
  )
}
