import { useState } from 'react'
import { Landmark, SlidersHorizontal } from 'lucide-react'
import { sphereIds, spheres } from '~/core/industry/nonprofit/spheres.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Button, Callout, Card, cx, Empty, Money, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import { LinesSheet } from './LinesSheet.tsx'
import { RulesDialog } from './RulesDialog.tsx'
import { targetName, Tools, TargetSelect } from './shared.tsx'

type Row = Out<'industry', 'npSpheres'>['accounts'][number]

/** Result per sphere, and which account belongs where. */
export default function Spheres() {
  const { clientId, fiscalYearId } = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.npSpheres.use({ clientId, fiscalYearId })
  const { data: rules } = api.industry.npRules.use({ clientId })
  const assign = api.industry.npAssignAccount.useMutation({ success: 'Zugeordnet' })
  const [account, setAccount] = useState<Pick<Row, 'account' | 'name'> | 'open' | null>(null)
  const [editing, setEditing] = useState(false)
  if (!data || !rules) return <Spinner />
  const { open } = data
  const target = (r: Row) =>
    r.targets.length > 1 || r.source === 'center' || r.source === 'entry' || !mayWrite
      ? <span className={cx(r.targets.includes(null) ? 'text-warn' : 'text-muted')}>{r.targets.map((t) => targetName(t, rules.keys)).join(', ')}</span>
      : <span className="block py-1" onClick={(e) => e.stopPropagation()}><TargetSelect label={`Bereich für ${r.name}`} value={r.targets[0] ?? null} keys={rules.keys} onChange={(to) => assign.mutate({ clientId, account: r.account, target: to })} /></span>
  return (
    <>
      <Toolbar>
        <Spacer />
        <Tools report="bereiche" />
        {mayWrite && <Button icon={SlidersHorizontal} onClick={() => setEditing(true)}>Schlüssel und Kostenstellen</Button>}
      </Toolbar>
      {open.count > 0 && (
        <Callout tone="warn" title={`${open.count === 1 ? 'Eine Buchung' : `${open.count} Buchungen`} ohne Bereich`} actions={<Button size="sm" onClick={() => setAccount('open')}>Zuordnen</Button>}>
          Einnahmen {formatEuro(open.income)}, Ausgaben {formatEuro(open.costs)}. Ordnen Sie das Konto zu oder einzelne Buchungen.
        </Callout>
      )}
      <Stats>
        {sphereIds.map((s) => (
          <Stat key={s} label={spheres[s].label} value={<Money cents={data.result[s]} signed />} delta={`${formatEuro(data.income[s])} ein, ${formatEuro(data.costs[s])} aus`} />
        ))}
      </Stats>
      <Card flush title="Konten und ihre Bereiche">
        <Table<Row>
          rows={data.accounts} rowKey={(r) => r.account} onRow={(r) => setAccount(r)}
          empty={<Empty icon={Landmark} title="Noch keine Einnahmen und Ausgaben">Sobald Buchungen da sind, sehen Sie hier das Ergebnis der vier Bereiche.</Empty>}
          columns={[
            { key: 'account', label: 'Konto', width: 74, wide: true },
            { key: 'name', label: 'Bezeichnung', render: (r) => <span className="block py-1">{r.name}<span className="md:hidden block">{target(r)}</span></span> },
            { key: 'targets', label: 'Bereich', sortable: false, width: 300, wide: true, render: target },
            { key: 'count', label: 'Buchungen', type: 'number', wide: true },
            { key: 'amount', label: 'Betrag', type: 'money', render: (r) => <Money cents={r.amount} signed />, total: true },
          ]}
        />
      </Card>
      {data.vat.length > 0 && (
        <Card flush title="Steuersätze nach Bereich">
          <Table
            rows={data.vat} rowKey={(v) => `${v.account}${v.sphere}`}
            columns={[
              { key: 'account', label: 'Konto', width: 74 }, { key: 'name', label: 'Bezeichnung', render: (v) => <span className="block py-1">{v.name}<span className={cx('block text-sm', v.tone === 'warn' ? 'text-warn' : 'text-muted')}>{v.text}</span></span> },
              { key: 'rate', label: 'Satz', type: 'number', render: (v) => `${v.rate} %` }, { key: 'amount', label: 'Netto', type: 'money', wide: true },
            ]}
          />
        </Card>
      )}
      <p className="text-sm text-muted">{data.cash ? 'Gezählt wird, was gezahlt ist.' : 'Gezählt wird nach dem Jahresabschluss.'} Beträge ohne Umsatzsteuer. Es gilt zuerst die Zuordnung der einzelnen Buchung, dann ihre Kostenstelle, dann das Konto. Die Bücher selbst ändern sich dadurch nicht, auch festgeschriebene Buchungen lassen sich zuordnen.</p>
      {account && <LinesSheet account={account === 'open' ? null : account} keys={rules.keys} onClose={() => setAccount(null)} />}
      {editing && <RulesDialog rules={rules} onClose={() => setEditing(false)} />}
    </>
  )
}
