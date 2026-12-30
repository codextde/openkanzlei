import { useState } from 'react'
import { MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Details, Facts, Menu, Money, Sheet, Spinner, Table } from '../../kit/index.ts'
import { AssetsFrame, reportUrl, useMainBook } from './parts.tsx'
import { Reserves } from './Reserves.tsx'
import { DeductionDialog, DissolveDialog, GrantDialog, UseDialog } from './SupportDialogs.tsx'

export type Deductions = Out<'assets', 'deductions'>
export type DeductionRow = Deductions['list'][number]

export default function Support() {
  const client = useClient()
  const main = useMainBook()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [openId, setOpenId] = useState<number | null>(null)
  const [dialog, setDialog] = useState<'deduction' | 'grant' | null>(null)
  const { data } = api.assets.deductions.use({ clientId: client.id, fiscalYearId: year.id })
  const grants = api.assets.grants.use({ clientId: client.id }).data
  const removeGrant = api.assets.removeGrant.useMutation({ success: 'Zuschuss gelöscht' })
  if (!data || !grants) return <AssetsFrame><Spinner /></AssetsFrame>
  const open = data.list.find((d) => d.id === openId)
  const overdue = data.list.filter((d) => d.overdue)
  const dropGrant = async (g: (typeof grants)[number]) => {
    if (await confirm({ title: 'Zuschuss löschen?', text: g.booked ? 'Die Buchung des Zuschusses wird mit gelöscht.' : undefined, action: 'Löschen', danger: true })) removeGrant.mutate({ clientId: client.id, id: g.id })
  }
  return (
    <AssetsFrame actions={mayWrite && <><Button onClick={() => setDialog('grant')}>Zuschuss erfassen</Button><Button look="primary" icon={Plus} onClick={() => setDialog('deduction')}>Abzugsbetrag bilden</Button></>}>
      {overdue.length > 0 && <Callout tone="warn" title={overdue.length === 1 ? `${overdue[0]!.name}: Die Frist ist abgelaufen` : `Bei ${overdue.length} Beträgen ist die Frist abgelaufen`}>Was nach drei Jahren nicht verwendet ist, wird im Jahr der Bildung rückgängig gemacht (§ 7g Abs. 3 EStG). Bitte öffnen und auflösen.</Callout>}
      <Card flush title="Investitionsabzugsbeträge nach § 7g EStG" actions={data.openSum > 0 && <span className="text-muted">Offen <Money cents={data.openSum} euro /> von höchstens 200.000 €</span>}>
        <Table<DeductionRow> rows={data.list} rowKey={(d) => d.id} onRow={(d) => setOpenId(d.id)} current={openId} empty={<p className="px-4 py-5 text-muted">Bis zur Hälfte einer geplanten Anschaffung lässt sich schon heute vom Gewinn abziehen, wenn der Gewinn höchstens 200.000 € beträgt.</p>} columns={[
          { key: 'yearName', label: 'Jahr', width: 90, wide: true },
          { key: 'name', label: 'Geplante Anschaffung', render: (d) => <span className="font-medium">{d.name}</span> },
          { key: 'planned', label: 'Geplante Kosten', type: 'money', wide: true },
          { key: 'amount', label: 'Abgezogen', type: 'money', wide: true, total: true },
          { key: 'open', label: 'Noch offen', type: 'money', total: true, render: (d) => <Money cents={d.open} blankZero /> },
          { key: 'until', label: 'Verwenden bis', render: (d) => (d.open ? <Badge tone={d.overdue ? 'bad' : d.to <= year.end ? 'warn' : 'plain'}>{formatDate(d.to)}</Badge> : <span className="text-muted">erledigt</span>) },
        ]} />
      </Card>
      <Reserves />
      <Card flush title={`Korrekturen außerhalb der ${main === 'hgb' ? 'Bilanz' : 'Gewinnermittlung'} ${year.name}`} actions={data.off.length > 0 && <Button size="sm" href={reportUrl(client.id, 'abzug', year.id, main)}>PDF</Button>}>
        <Table rows={data.off} rowKey={(o) => `${o.law}${o.label}${o.amount}`} empty={<p className="px-4 py-5 text-muted">In {year.name} gibt es keine Abzüge oder Hinzurechnungen.</p>} columns={[
          { key: 'label', label: 'Korrektur', sortable: false },
          { key: 'law', label: 'Vorschrift', wide: true, sortable: false, className: 'text-muted' },
          { key: 'amount', label: 'Wirkung auf den Gewinn', type: 'money', sortable: false, total: <Money cents={sum(data.off.map((o) => o.amount))} signed />, render: (o) => <Money cents={o.amount} signed /> },
        ]} />
      </Card>
      <Card flush title="Zuschüsse zu Anlagen">
        <Table rows={grants} rowKey={(g) => g.id} empty={<p className="px-4 py-5 text-muted">Fördermittel für eine Anschaffung mindern die Kosten oder werden als Sonderposten über die Nutzungsdauer aufgelöst.</p>} columns={[
          { key: 'date', label: 'Datum', type: 'date', width: 100, wide: true },
          { key: 'asset', label: 'Anlage', render: (g) => <div className="py-1.5"><div className="font-medium">{g.number} {g.asset}</div><div className="text-sm text-muted">{g.giver}</div></div> },
          { key: 'method', label: 'Behandlung', wide: true, value: (g) => (g.method === 'reduce' ? 'mindert die Kosten' : 'Sonderposten') },
          { key: 'amount', label: 'Zuschuss', type: 'money', total: true },
          { key: 'dissolved', label: 'Aufgelöst', type: 'money', wide: true, render: (g) => (g.method === 'special' ? <Money cents={g.dissolved} /> : null) },
          { key: 'rest', label: 'Sonderposten', type: 'money', wide: true, value: (g) => (g.method === 'special' ? g.amount - g.dissolved : null), total: true },
          { key: 'do', label: '', width: 44, sortable: false, render: (g) => mayWrite && <Menu trigger={(p) => <Button {...p} size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" />} items={[{ label: 'Löschen', icon: Trash2, danger: true, onSelect: () => void dropGrant(g) }]} /> },
        ]} />
      </Card>
      {open && <DeductionSheet deduction={open} all={data} onClose={() => setOpenId(null)} />}
      {dialog === 'deduction' && <DeductionDialog profit={data.profit} onClose={() => setDialog(null)} />}
      {dialog === 'grant' && <GrantDialog onClose={() => setDialog(null)} />}
    </AssetsFrame>
  )
}

function DeductionSheet({ deduction: d, all, onClose }: { deduction: DeductionRow; all: Deductions; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [dialog, setDialog] = useState<'use' | 'dissolve' | null>(null)
  const undo = api.assets.removeDeductionUse.useMutation({ success: 'Zurückgenommen' })
  const remove = api.assets.removeDeduction.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  return (
    <Sheet open onClose={onClose} title={d.name} hint={`Investitionsabzugsbetrag ${d.yearName}`}
      footer={mayWrite && (
        <>
          {d.uses.length === 0 && <Button look="danger" onClick={async () => (await confirm({ title: 'Abzugsbetrag löschen?', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: d.id })}>Löschen</Button>}
          <span className="flex-1" />
          {d.open > 0 && <Button onClick={() => setDialog('dissolve')}>Auflösen</Button>}
          {d.open > 0 && <Button look="primary" onClick={() => setDialog('use')}>Für Anlage verwenden</Button>}
        </>
      )}>
      <div className="grid grid-cols-1 gap-5">
        <Facts items={[
          ['Geplante Kosten', <Money key="p" cents={d.planned} euro />], ['Abgezogen', <Money key="a" cents={d.amount} euro />], ['Noch offen', <Money key="o" cents={d.open} euro />], ['Verwenden bis', formatDate(d.to)],
          ['Gewinn vor Abzug', d.profit === null ? null : <Money key="g" cents={d.profit} euro />], ['Notiz', d.note],
        ]} />
        {d.uses.length > 0 && (
          <ul className="grid border-t border-line">
            {d.uses.map((u) => (
              <li key={u.id} className="flex items-start gap-3 py-2.5 border-b border-line">
                <div className="flex-1 min-w-0">
                  <div className="font-medium">{u.kind === 'use' ? `Verwendet für ${u.asset ?? 'eine gelöschte Anlage'}` : 'Aufgelöst'}</div>
                  <div className="text-sm text-muted">{u.kind === 'use' ? `Hinzurechnung ${u.yearName}${u.reduction ? `, Kosten gekürzt um ${formatEuro(u.reduction)}` : ', ohne Kürzung der Kosten'}` : `Wirkt zurück auf ${u.yearName}`}{u.note && ` · ${u.note}`}</div>
                </div>
                <Money cents={u.amount} euro />
                {mayWrite && <Button size="sm" look="quiet" onClick={() => undo.mutate({ clientId: client.id, id: u.id })}>Zurücknehmen</Button>}
              </li>
            ))}
          </ul>
        )}
        <Details label="Was passiert wann">
          <p className="text-muted">Im Jahr der Anschaffung kommen bis zu 50 % der Kosten wieder zum Gewinn dazu. Im selben Zug dürfen die Anschaffungskosten steuerlich um denselben Betrag sinken. Danach mindern die Kürzung und eine Sonderabschreibung bis 40 % den Gewinn. Die Anlage muss bis zum Ende des folgenden Jahres fast nur betrieblich genutzt werden.</p>
        </Details>
      </div>
      {dialog === 'use' && <UseDialog deduction={d} assets={all.assets} onClose={() => setDialog(null)} />}
      {dialog === 'dissolve' && <DissolveDialog deduction={d} onClose={() => setDialog(null)} />}
    </Sheet>
  )
}
