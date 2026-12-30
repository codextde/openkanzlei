import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Details, Facts, Money, Sheet, Spinner, Table } from '../../kit/index.ts'
import { Entries, reportUrl } from './parts.tsx'
import { ExtendDialog, objectNames, ReleaseDialog, ReserveDialog, type Reserves as Data, TransferDialog } from './ReserveDialogs.tsx'

/** Reserves of § 6b EStG and R 6.6 EStR: sales that could go into one, what is open, and until when. */
export function Reserves() {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [openId, setOpenId] = useState<number | null>(null)
  const [dialog, setDialog] = useState<'new' | Data['candidates'][number] | null>(null)
  const { data } = api.assets.reserves.use({ clientId: client.id, fiscalYearId: year.id })
  if (!data) return null
  const overdue = data.list.filter((r) => r.overdue || r.due)
  const candidates = data.candidates.filter((c) => c.date >= year.start && c.date <= year.end)
  return (
    <>
      {overdue.length > 0 && <Callout tone="warn" title={overdue.length === 1 ? `${overdue[0]!.name}: Die Rücklage endet mit dem ${formatDate(overdue[0]!.end)}` : `${overdue.length} Rücklagen enden mit diesem Jahr`}>Was bis dahin nicht übertragen ist, muss gewinnerhöhend aufgelöst werden.</Callout>}
      <Card flush title="Rücklagen nach § 6b EStG und R 6.6 EStR" actions={
        <>
          {data.list.length > 0 && <Button size="sm" href={reportUrl(client.id, 'ruecklagen', year.id, 'tax')}>PDF</Button>}
          {mayWrite && <Button size="sm" onClick={() => setDialog('new')}>Rücklage bilden</Button>}
        </>
      }>
        <Table rows={data.list} rowKey={(r) => r.id} onRow={(r) => setOpenId(r.id)} current={openId} empty={<p className="px-4 py-5 text-muted">Ein Gewinn aus dem Verkauf von Grund und Boden, Gebäuden oder Anteilen lässt sich steuerlich auf eine neue Anlage übertragen, ebenso eine Entschädigung nach Brand oder Diebstahl. Bis dahin steht er in einer Rücklage.</p>} columns={[
          { key: 'date', label: 'Datum', type: 'date', width: 100, wide: true },
          { key: 'name', label: 'Rücklage', render: (r) => <div className="py-1.5"><div className="font-medium">{r.name}</div><div className="text-sm text-muted">{r.law}</div></div> },
          { key: 'amount', label: 'Gebildet', type: 'money', wide: true, total: true },
          { key: 'moved', label: 'Übertragen', type: 'money', wide: true, value: (r) => r.uses.filter((u) => u.kind === 'transfer').reduce((n, u) => n + u.amount, 0), total: true },
          { key: 'open', label: 'Noch offen', type: 'money', total: true, render: (r) => <Money cents={r.open} blankZero /> },
          { key: 'end', label: 'Frist', render: (r) => (r.open ? <Badge tone={r.overdue ? 'bad' : r.due ? 'warn' : 'plain'}>{formatDate(r.end)}</Badge> : <span className="text-muted">erledigt</span>) },
        ]} />
        {mayWrite && candidates.map((c) => (
          <div key={c.assetId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 border-t border-line">
            <span className="min-w-0">Abgang <span className="font-medium">{c.name}</span> am {formatDate(c.date)} mit einem Gewinn von <strong>{formatEuro(c.gain)}</strong></span>
            <Button size="sm" onClick={() => setDialog(c)}>In eine Rücklage stellen</Button>
          </div>
        ))}
      </Card>
      {openId && <ReserveSheet id={openId} years={data.list.find((r) => r.id === openId)} onClose={() => setOpenId(null)} />}
      {dialog && <ReserveDialog from={dialog === 'new' ? undefined : dialog} onClose={() => setDialog(null)} />}
    </>
  )
}

function ReserveSheet({ id, years, onClose }: { id: number; years?: Data['list'][number]; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [dialog, setDialog] = useState<'transfer' | 'release' | 'extend' | null>(null)
  const { data: r } = api.assets.reserve.use({ clientId: client.id, id }, { keepPrevious: false })
  const undo = api.assets.undoReserveUse.useMutation({ success: 'Zurückgenommen' })
  const remove = api.assets.removeReserve.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  if (!r) return <Sheet open title="Rücklage" onClose={onClose}><Spinner /></Sheet>
  const extendable = r.open > 0 && (r.mayExtend.building || r.mayExtend.delay)
  return (
    <Sheet open onClose={onClose} title={r.name} hint={`Rücklage nach ${r.law}`}
      footer={mayWrite && (
        <>
          {r.uses.length === 0 && <Button look="danger" onClick={async () => (await confirm({ title: 'Rücklage löschen?', text: r.entries.length ? 'Die Buchung wird mit gelöscht.' : undefined, action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id })}>Löschen</Button>}
          <span className="flex-1" />
          {r.open > 0 && <Button onClick={() => setDialog('release')}>Auflösen</Button>}
          {r.open > 0 && r.kind !== 'damage' && <Button look="primary" onClick={() => setDialog('transfer')}>Übertragen</Button>}
        </>
      )}>
      <div className="grid grid-cols-1 gap-5">
        <Facts items={[
          [r.kind === 'gain' || r.kind === 'shares' ? 'Verkauft' : 'Ausgeschieden', `${objectNames[r.sold]}, ${formatDate(r.date)}`],
          [r.kind === 'gain' || r.kind === 'shares' ? 'Verkaufspreis' : 'Entschädigung', r.price ? <Money key="p" cents={r.price} euro /> : null], ['Kosten', r.costs ? <Money key="c" cents={r.costs} euro /> : null], ['Buchwert', r.bookValue ? <Money key="b" cents={r.bookValue} euro /> : null],
          ['Rücklage', <Money key="a" cents={r.amount} euro />], ['Noch offen', <Money key="o" cents={r.open} euro />],
          ['Frist', r.open ? <span key="e">{formatDate(r.end)}{mayWrite && extendable && <button type="button" className="ml-3 text-accent" onClick={() => setDialog('extend')}>Längere Frist</button>}</span> : null],
          ['Anteile und bewegliche Anlagen bis', r.open ? formatDate(r.shareEnd) : null],
          [`Zuschlag bei Auflösung ${year.name}`, years?.surcharge ? <Money key="s" cents={years.surcharge} euro /> : null],
          ['Grund', r.reason], ['Notiz', r.note], ['Herkunft', r.carried ? 'aus früheren Jahren' : null],
        ]} />
        {r.uses.length > 0 && (
          <ul className="grid border-t border-line">
            {r.uses.map((u) => (
              <li key={u.id} className="py-2.5 border-b border-line">
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="font-medium">{u.kind === 'transfer' ? `Übertragen auf ${u.asset ?? 'eine gelöschte Anlage'}` : 'Aufgelöst'}</div>
                    <div className="text-sm text-muted">{formatDate(u.date)}{u.kind === 'transfer' && u.reduction !== u.amount && `, Kosten gemindert um ${formatEuro(u.reduction)}`}{u.surcharge > 0 && `, Gewinnzuschlag ${formatEuro(u.surcharge)}`}{u.note && ` · ${u.note}`}</div>
                  </div>
                  <Money cents={u.amount} euro />
                  {mayWrite && <Button size="sm" look="quiet" busy={undo.isPending} onClick={() => undo.mutate({ clientId: client.id, id: u.id })}>Zurücknehmen</Button>}
                </div>
                {u.entries.length > 0 && <Details label={u.entries.length === 1 ? 'Eine Buchung' : `${u.entries.length} Buchungen`}><Entries entries={u.entries} dense /></Details>}
              </li>
            ))}
          </ul>
        )}
        {r.entries.length > 0 && <Details label="Buchung der Rücklage"><Entries entries={r.entries} dense /></Details>}
      </div>
      {dialog === 'transfer' && <TransferDialog reserve={r} onClose={() => setDialog(null)} />}
      {dialog === 'release' && <ReleaseDialog reserve={r} onClose={() => setDialog(null)} />}
      {dialog === 'extend' && <ExtendDialog reserve={r} onClose={() => setDialog(null)} />}
    </Sheet>
  )
}
