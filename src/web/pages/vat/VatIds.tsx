import { Download, MoreHorizontal, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import type { VatIdState } from '~/server/modules/vat/vatidRun.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, type Column, downloadCsv, Empty, Field, Menu, SearchInput, Segmented, Select, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { Muted } from './parts.tsx'
import { answerText, VatIdSheet } from './VatIdSheet.tsx'

type Row = Out<'vat', 'vatIds'>['items'][number]
export const vatIdStates: Record<VatIdState, string> = { valid: 'bestätigt', simple: 'nur Nummer bestätigt', differs: 'Angaben weichen ab', invalid: 'ungültig', form: 'Aufbau falsch', none: 'nicht geprüft' }
const tones = { valid: 'good', simple: 'plain', differs: 'warn', invalid: 'bad', form: 'bad', none: 'plain' } as const
export const VatIdBadge = ({ row }: { row: Pick<Row, 'state' | 'waiting'> }) => (row.waiting ? <Badge tone="accent">wartet</Badge> : <Badge tone={tones[row.state]}>{vatIdStates[row.state]}</Badge>)

export const rhythms = { off: 'Nicht von selbst', month: 'Jeden Monat', quarter: 'Jedes Vierteljahr', year: 'Jedes Jahr' } as const
export const isProblem = (r: Pick<Row, 'state' | 'error' | 'waiting'>) => r.state === 'invalid' || r.state === 'form' || r.state === 'differs' || (r.error !== null && !r.waiting)
const fields: Record<string, string> = { name: 'Name', city: 'Ort', zip: 'PLZ', street: 'Straße' }

/** What to know about a number in one line. */
export function vatIdNote(r: Pick<Row, 'state' | 'error' | 'check' | 'name' | 'city'>): string {
  if (r.error) return r.error
  if (r.state === 'form') return 'So sieht keine Nummer dieses Landes aus. Bitte in den Adressen berichtigen.'
  if (r.state === 'invalid') return answerText(r.check!)
  if (r.state === 'differs') return `Anders gemeldet: ${Object.entries(r.check?.matches ?? {}).filter(([, v]) => v === 'B').map(([k]) => fields[k] ?? k).join(', ')}`
  if (r.state === 'simple') return r.name && r.city ? 'Name und Ort wurden nicht verglichen.' : 'Für den Abgleich fehlen Name oder Ort in den Adressen.'
  return ''
}
/** Looks again every few seconds while answers are on their way. */
export function usePolling(): [options: { refetchInterval?: number }, setBusy: (busy: boolean) => void] {
  const [busy, setBusy] = useState(false)
  return [{ refetchInterval: busy ? 5_000 : undefined }, setBusy]
}
export const Waiting = ({ count, night, onStop }: { count: number; night: boolean; onStop?: () => void }) => (
  <Callout title={count === 1 ? 'Eine Nummer wartet auf Antwort' : `${count} Nummern warten auf Antwort`} actions={onStop && <Button size="sm" onClick={onStop}>Anhalten</Button>}>
    {night ? 'Zwischen 23 und 5 Uhr sind beim BZSt Wartungsarbeiten möglich, deshalb ruht die Abfrage. Ab 5 Uhr geht es von selbst weiter.' : 'Es geht von selbst weiter, auch wenn Sie die Seite schließen. Fertige Antworten bleiben gespeichert.'}
  </Callout>
)
export const ServiceRules = () => <Muted>Das BZSt beantwortet eine Abfrage nach der anderen. OpenKanzlei stellt höchstens zehn je Minute und nur zwischen 5 und 23 Uhr, denn nachts sind dort Wartungsarbeiten möglich. Bleibt eine Antwort aus, folgt der nächste Versuch nach drei Stunden. Gesendet werden die eigene USt-IdNr., die Nummer, Name und Anschrift des Kunden.</Muted>

/** Every customer in another member state with the state of the number. */
export function VatIds() {
  const client = useClient()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const [options, setBusy] = usePolling()
  const { data } = api.vat.vatIds.use({ clientId: client.id }, options)
  useEffect(() => setBusy(Boolean(data?.waiting)), [data?.waiting, setBusy])
  const queue = api.vat.queueVatIds.useMutation({ success: (r) => (r.queued === 1 ? 'Eine Nummer wird geprüft.' : `${r.queued} Nummern werden nacheinander geprüft.`) })
  const stop = api.vat.stopVatIds.useMutation({ success: 'Angehalten.' })
  const plan = api.vat.setVatIdPlan.useMutation({ success: 'Gespeichert.' })
  const [show, setShow] = useState<'problems' | 'all'>('all')
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<string | true | null>(null)
  if (!data) return <Spinner />
  const bad = data.items.filter((r) => r.state === 'invalid' || r.state === 'form')
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = data.items.filter((r) => (show === 'all' || isProblem(r)) && words.every((w) => `${r.vatId} ${r.name ?? ''} ${r.city ?? ''}`.toLowerCase().includes(w)))
  const columns: Column<Row>[] = [
    { key: 'name', label: 'Kunde', width: 230, value: (r) => r.name, render: (r) => <span className="max-md:block max-md:py-1.5">{r.name ?? <span className="text-muted">Nur in Buchungen</span>}<span className="md:hidden block text-muted tabular-nums">{r.vatId}</span></span> },
    { key: 'vatId', label: 'USt-IdNr.', width: 150, wide: true, render: (r) => <span className="tabular-nums">{r.vatId}</span> },
    { key: 'state', label: 'Stand', width: 170, render: (r) => <VatIdBadge row={r} /> },
    { key: 'checked', label: 'Zuletzt geprüft', type: 'date', width: 120, wide: true, value: (r) => r.check?.at.slice(0, 10) ?? null, render: (r) => (r.check ? formatDate(r.check.at.slice(0, 10)) : null) },
    { key: 'note', label: 'Hinweis', wide: true, sortable: false, render: (r) => <span className="text-muted whitespace-normal">{vatIdNote(r)}</span> },
    { key: 'lastAt', label: 'Letzte Buchung', type: 'date', width: 120, wide: true },
  ]
  const csv = () => downloadCsv(`USt-IdNrn ${client.number} ${today()}.csv`, ['USt-IdNr.', 'Kunde', 'Ort', 'Stand', 'Geprüft am', 'Nummer der Anfrage', 'Hinweis'], rows.map((r) => [r.vatId, r.name, r.city, vatIdStates[r.state], r.check ? formatDate(r.check.at.slice(0, 10)) : null, r.check?.requestId, vatIdNote(r)]))
  const year = today().slice(0, 4)
  return (
    <>
      {!data.own && data.items.length > 0 && <Callout tone="warn" title="Die eigene USt-IdNr. fehlt" actions={<Button size="sm" href="/stammdaten">Stammdaten</Button>}>Das BZSt antwortet nur einem Unternehmen mit eigener deutscher USt-IdNr.</Callout>}
      {data.waiting > 0 && <Waiting count={data.waiting} night={data.night} onStop={mayWrite ? () => stop.mutate({ clientId: client.id }) : undefined} />}
      {bad.length > 0 && <Callout tone="bad" title={bad.length === 1 ? 'Eine Nummer ist nicht gültig' : `${bad.length} Nummern sind nicht gültig`} actions={<Button size="sm" href="/adressen">Zu den Adressen</Button>}>Ohne gültige Nummer ist eine Lieferung nicht steuerfrei (§ 6a Abs. 1 Satz 1 Nr. 4 UStG). Fragen Sie den Kunden vor der nächsten Rechnung.</Callout>}
      <Toolbar>
        <Segmented label="Auswahl" value={show} onChange={setShow} items={[{ value: 'all', label: 'Alle' }, { value: 'problems', label: 'Auffällig' }]} />
        <SearchInput value={search} onChange={setSearch} placeholder="Kunde oder Nummer" />
        <Spacer />
        <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[
          mayWrite && data.items.length > 0 && { label: 'Alle noch einmal prüfen', onSelect: () => queue.mutate({ clientId: client.id, which: 'all' }) },
          { label: 'Eine Nummer prüfen', onSelect: () => setOpen(true) },
          { label: `Nachweise ${year} als PDF`, href: fileUrl(`vat/${client.id}/vat-ids/${year}/pdf`) },
          { label: `Nachweise ${Number(year) - 1} als PDF`, href: fileUrl(`vat/${client.id}/vat-ids/${Number(year) - 1}/pdf`) },
          data.items.length > 0 && { label: 'Liste als CSV', icon: Download, onSelect: csv },
        ]} />
        {mayWrite && data.items.length > 0 && <Button look="primary" icon={ShieldCheck} busy={queue.isPending} disabled={!data.own} onClick={() => queue.mutate({ clientId: client.id, which: 'open' })}>Offene Nummern prüfen</Button>}
      </Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={(r) => r.vatId} columns={columns} onRow={(r) => setOpen(r.vatId)}
          empty={data.items.length ? <Empty title="Nichts Auffälliges">Alle Nummern, die zur Auswahl passen, sind in Ordnung.</Empty> : <Empty icon={ShieldCheck} title="Keine Kunden in anderen EU-Staaten" action={<Button href="/adressen">Zu den Adressen</Button>}>Tragen Sie bei einem Kunden die USt-IdNr. ein. Dann lässt sie sich hier beim BZSt bestätigen.</Empty>} />
      </Card>
      {data.german > 0 && <Muted>{data.german === 1 ? 'Eine deutsche Nummer ist' : `${data.german} deutsche Nummern sind`} nicht dabei: Das BZSt bestätigt nur Nummern anderer EU-Staaten (§ 18e UStG).</Muted>}
      {data.items.length > 0 && (
        <Card title="Regelmäßig prüfen">
          <div className="grid gap-3">
            <Field label="Bestätigung erneuern" className="max-w-80"><Select value={data.every} disabled={!mayWrite || plan.isPending} onChange={(every) => plan.mutate({ clientId: client.id, every })} options={[{ value: 'firm' as const, label: `Wie in der Kanzlei (${rhythms[data.firmEvery][0]!.toLowerCase()}${rhythms[data.firmEvery].slice(1)})` }, ...(Object.entries(rhythms) as [keyof typeof rhythms, string][]).map(([value, label]) => ({ value, label }))]} /></Field>
            <Muted>Geprüft werden Kunden mit einer Buchung in den letzten zwölf Monaten und neue Kunden. Wird eine Nummer ungültig, kommt eine Nachricht.</Muted>
            <ServiceRules />
          </div>
        </Card>
      )}
      {open && <VatIdSheet vatId={open === true ? null : open} onClose={() => setOpen(null)} />}
    </>
  )
}
