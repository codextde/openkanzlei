import { FileSpreadsheet, FileText, ShieldCheck } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { conditions } from '~/core/industry/developer/plan.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Facts, Money, Stat, Stats, Table } from '../../../kit/index.ts'
import { file } from './shared.tsx'

type Row = Out<'industry', 'devTrust'>['rows'][number]
type Unit = Row['units'][number]

/** Money of the buyers against what § 3 MaBV allows. */
export default function Trust() {
  const client = useClient()
  const { data } = api.industry.devTrust.use({ clientId: client.id })
  const rows = data?.rows ?? []
  const total = (key: 'received' | 'allowed' | 'excess' | 'unused') => sum(rows.map((r) => r[key]))
  return (
    <>
      {rows.some((r) => r.units.length > 0) && (
        <Stats>
          <Stat label="Von Käufern erhalten" value={<Money cents={total('received')} euro />} />
          <Stat label="Erlaubt nach Bautenstand" value={<Money cents={total('allowed')} euro />} />
          <Stat label="Zu viel erhalten" value={<Money cents={total('excess')} euro />} tone={total('excess') > 0 ? 'bad' : 'plain'} />
        </Stats>
      )}
      {data?.audit && <Callout tone="warn" title={`Prüfungsbericht für ${data.audit.year}`}>Ein Wirtschaftsprüfer oder eine Prüfungsgesellschaft prüft einmal im Jahr, ob Sie die MaBV einhalten. Der Bericht muss bis {formatDate(data.audit.until)} bei der Behörde sein (§ 16 Abs. 1 MaBV).</Callout>}
      {data && rows.every((r) => r.units.length === 0) && <Card><Empty icon={ShieldCheck} title="Noch kein Geld von Käufern">Sobald eine Einheit einen Käufer hat, sehen Sie hier, was er gezahlt hat und was er nach dem Bautenstand zahlen muss.</Empty></Card>}
      {rows.filter((r) => r.units.length > 0).map((r, i) => (
        <Card
          key={r.siteId} flush title={r.site}
          actions={i === 0 && <><Button icon={FileSpreadsheet} href={file(client.id, 'report/trust?format=xlsx')}>Excel</Button><Button icon={FileText} href={file(client.id, 'report/trust')}>PDF</Button></>}
        >
          {r.missing > 0 && <div className="px-4 pt-3"><Callout tone="bad" title={`${formatEuro(r.missing)} fehlen auf dem Sonderkonto`}>{r.escrow ? `Auf Konto ${r.escrow} liegen ${formatEuro(r.escrowBalance)}. ` : 'Es ist kein Sonderkonto eingetragen. '}Geld über den Raten gehört den Käufern und muss von Ihrem Vermögen getrennt bleiben (§ 6 MaBV).</Callout></div>}
          <Table<Unit>
            rows={r.units} rowKey={(u) => u.unitId}
            columns={[
              { key: 'unit', label: 'Einheit', render: (u) => <span className="block py-1.5"><span className="font-medium">{u.unit}</span><span className="block text-sm text-muted">{u.buyer}{u.open.length > 0 && `, es fehlt: ${u.open.map((k) => conditions[k].split(' ')[0]).join(', ')}`}</span></span> },
              { key: 'received', label: 'Erhalten', type: 'money', total: true },
              { key: 'allowed', label: 'Erlaubt', type: 'money', wide: true, total: true },
              { key: 'excess', label: 'Zu viel', type: 'money', total: true, render: (u) => <Money cents={u.excess} blankZero /> },
              { key: 'state', label: 'Stand', wide: true, sortable: false, render: (u) => (u.excess > 0 ? <Badge tone="bad">Prüfen</Badge> : u.guaranteed ? <Badge>Bürgschaft</Badge> : u.handedOver ? <Badge tone="good">Übergeben</Badge> : <Badge tone="good">In Ordnung</Badge>) },
            ]}
          />
          <div className="px-4 py-3 border-t border-line">
            <Facts items={[['Kosten des Bauvorhabens bisher', <Money cents={r.cost} />], ['Kundengeld, das noch nicht verbaut ist', <Money cents={r.unused} />], ['Sonderkonto', r.escrow && <span>{r.escrow}, <Money cents={r.escrowBalance} /></span>]]} />
            {r.unused > 0 && <p className="text-muted mt-2">Dieses Geld dürfen Sie nur für dieses Bauvorhaben verwenden (§ 4 MaBV).</p>}
          </div>
        </Card>
      ))}
    </>
  )
}
