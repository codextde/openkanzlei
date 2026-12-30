import { FileText, Play, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Empty, Field, Money, Sheet, Table } from '../../kit/index.ts'
import { FormDialog, hasRole, Reference, type TownScope } from './shared.tsx'

type Run = Out<'public', 'levyRuns'>[number]
type Pending = Out<'public', 'pending'>[number]
export const noticeKinds = { annual: 'Jahresbescheid', change: 'Änderung', final: 'Gewerbesteuer' }

export function LevyRuns({ clientId, year, day, info }: TownScope) {
  const { data: runs } = api.public.levyRuns.use({ clientId })
  const { data: pending, error } = api.public.pending.use({ clientId, year, date: day })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [preparing, setPreparing] = useState<'annual' | 'change' | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const [date, setDate] = useState<string | null>(day)
  const mayWrite = useCan('steuern:write')
  const prepare = api.public.prepareLevies.useMutation({ success: 'Lauf vorbereitet', onSuccess: (r) => { setPreparing(null); setSelected(new Set()); setShown(r.id) } })
  const annual = pending?.filter((p) => p.kind === 'annual').length ?? 0
  return (
    <>
      <Callout title="Zwei Personen für jeden Lauf">Erst vorbereiten und prüfen, dann gibt eine zweite Person mit Anordnungsbefugnis frei. Mit der Freigabe entstehen Forderungen, Buchungen und Bescheide.</Callout>
      {error && <Callout tone="warn" title="Noch nicht berechenbar">{error.message}</Callout>}
      <Card title={`Noch nicht veranlagt für ${year}`} flush actions={mayWrite && <div className="flex gap-2">{selected.size > 0 && <Button size="sm" onClick={() => setPreparing('change')}>Bescheid für Auswahl</Button>}{annual > 0 && <Button size="sm" look="primary" icon={Play} onClick={() => setPreparing('annual')}>Jahreslauf vorbereiten</Button>}</div>}>
        <Table<Pending>
          rows={error ? [] : pending} rowKey={(p) => p.reference} selection={mayWrite ? { selected, onChange: setSelected } : undefined} height={420}
          columns={[{ key: 'name', label: 'Person' }, { key: 'reference', label: 'Kassenzeichen', wide: true, render: (p) => <Reference nr={p.reference} /> }, { key: 'kind', label: 'Art', value: (p) => noticeKinds[p.kind] }, { key: 'lines', label: 'Positionen', wide: true, sortable: false, render: (p) => <span className="text-sm text-muted">{p.lines.map((l) => l.label).join(', ')}</span> }, { key: 'total', label: 'Unterschied', type: 'money' }]}
          empty={<Empty icon={ReceiptText} title="Alles veranlagt">Sobald sich ein Messbetrag, ein Verbrauch, ein Satz oder ein Objekt ändert, erscheint der Unterschied hier.</Empty>}
        />
      </Card>
      <Card title="Läufe" flush>
        <Table<Run>
          rows={runs} rowKey={(r) => r.id} onRow={(r) => setShown(r.id)}
          columns={[{ key: 'id', label: 'Lauf', width: 70 }, { key: 'year', label: 'Jahr', width: 70 }, { key: 'kind', label: 'Art', value: (r) => (r.kind === 'annual' ? 'Jahreslauf' : 'Änderungen') }, { key: 'date', label: 'Datum', type: 'date', wide: true }, { key: 'count', label: 'Bescheide', type: 'number', wide: true }, { key: 'total', label: 'Summe', type: 'money' }, { key: 'status', label: 'Stand', render: (r) => (r.status === 'released' ? <Badge tone="good">Freigegeben</Badge> : <Badge tone="warn">Wartet auf Freigabe</Badge>) }]}
          empty={<Empty icon={Play} title="Noch kein Lauf">Der Jahreslauf erstellt alle Bescheide auf einmal.</Empty>}
        />
      </Card>
      {preparing && (
        <FormDialog size="sm" title={preparing === 'annual' ? `Jahreslauf ${year}` : `Bescheide für ${selected.size} Kassenzeichen`} action="Vorbereiten" busy={prepare.isPending} disabled={!date} onClose={() => setPreparing(null)} onSubmit={() => prepare.mutate({ clientId, kind: preparing, year, date: date!, ...(preparing === 'change' ? { references: [...selected].map(String) } : {}) })}>
          <Field label="Datum der Bescheide" hint="Als bekannt gegeben gilt ein Bescheid am vierten Tag nach der Aufgabe zur Post (§ 122 Abs. 2 AO). Danach richten sich Nachzahlungen und Zinsen."><DateInput value={date} onChange={setDate} /></Field>
        </FormDialog>
      )}
      {shown && <RunSheet clientId={clientId} id={shown} mayRelease={hasRole(info, 'order')} mayWrite={mayWrite} onClose={() => setShown(null)} />}
    </>
  )
}

function RunSheet({ clientId, id, mayRelease, mayWrite, onClose }: { clientId: number; id: number; mayRelease: boolean; mayWrite: boolean; onClose: () => void }) {
  const { data: run } = api.public.levyRun.use({ clientId, id })
  const release = api.public.releaseLevies.useMutation({ success: 'Lauf freigegeben und gebucht' })
  const remove = api.public.removeLevyRun.useMutation({ success: 'Lauf gelöscht', onSuccess: onClose })
  const draft = run?.status === 'draft'
  return (
    <Sheet
      open size="lg" title={`Lauf ${id}`} hint={run && `Jahr ${run.year}, ${formatDate(run.date)}, vorbereitet von ${run.createdName}${run.releasedName ? `, freigegeben von ${run.releasedName}` : ''}`} onClose={onClose}
      footer={draft ? <>{mayWrite && <Button look="danger" onClick={async () => { if (await confirm({ title: 'Lauf löschen?', text: 'Es ist noch nichts gebucht.', action: 'Löschen', danger: true })) remove.mutate({ clientId, id }) }}>Löschen</Button>}<Button look="primary" disabled={!mayRelease} busy={release.isPending} onClick={() => release.mutate({ clientId, id })}>Freigeben und buchen</Button></> : run && <Button look="primary" icon={FileText} href={`/api/public/${clientId}/levyrun/${id}`}>Alle Bescheide als PDF</Button>}
    >
      {draft && !mayRelease && <Callout>Freigeben kann eine Person mit Anordnungsbefugnis, die den Lauf nicht vorbereitet hat.</Callout>}
      <Table
        rows={run?.notices} rowKey={(n) => n.reference}
        columns={[{ key: 'name', label: 'Person', render: (n) => <span className="block py-1">{n.name}<span className="block text-sm text-muted"><Reference nr={n.reference} /></span></span> }, { key: 'lines', label: 'Berechnung', sortable: false, wide: true, render: (n) => <ul className="text-sm flex flex-col gap-0.5">{n.lines.map((l) => <li key={`${l.objectId}${l.levy}`}>{l.label}: {l.before ? `${formatEuro(l.before)} → ` : ''}{formatEuro(l.amount)}<span className="block text-muted">{l.detail}</span></li>)}</ul> }, { key: 'total', label: 'Festgesetzt', type: 'money', total: true, render: (n) => <Money cents={n.total} signed /> }]}
      />
    </Sheet>
  )
}
