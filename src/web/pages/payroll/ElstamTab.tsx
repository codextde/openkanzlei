import { useState } from 'react'
import { Link } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Money, Table } from '../../kit/index.ts'
import { plural } from './parts.tsx'

const classes = ['', 'I', 'II', 'III', 'IV', 'V', 'VI']

export function ElstamTab() {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.elstam.use({ clientId: client.id })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const confirm = api.payroll.confirmElstam.useMutation({ success: 'Vergleich vermerkt', onSuccess: () => setSelected(new Set()) })
  const old = data?.filter((e) => e.old) ?? []
  return (
    <>
      <Callout tone="plain" title="Vergleichen mit der Liste aus Mein ELSTER">
        Dieses Programm ruft die Steuermerkmale (ELStAM) nicht selbst ab. Melden Sie Mitarbeiter in Mein ELSTER an, holen Sie dort jeden Monat die Änderungsliste und vergleichen Sie. Stimmt eine Zeile, haken Sie sie ab. Abweichungen ändern Sie beim Mitarbeiter mit dem Tag, ab dem sie gelten.
      </Callout>
      <Card flush title={data && (old.length ? `${plural(old.length, 'Mitarbeiter ist', 'Mitarbeiter sind')} für diesen Monat noch zu vergleichen` : 'Für diesen Monat verglichen')} actions={mayWrite && <Button size="sm" look="primary" busy={confirm.isPending} disabled={selected.size === 0} onClick={() => confirm.mutate({ clientId: client.id, ids: [...selected] as number[], date: today() })}>Stimmt mit ELStAM</Button>}>
        <Table rows={data} rowKey={(e) => e.id} selection={mayWrite ? { selected, onChange: setSelected } : undefined} empty={<Empty title="Niemand wird nach ELStAM besteuert" />} columns={[
          { key: 'name', label: 'Mitarbeiter', render: (e) => <><Link href={`/mitarbeiter?person=${e.id}`} className="text-accent hover:underline">{e.name}</Link><div className="text-sm text-muted">{[e.taxIdNumber ?? 'ohne Steuer-ID', formatDate(e.birthDate)].filter(Boolean).join(', ')}</div></> },
          { key: 'taxClass', label: 'Klasse', width: 90, render: (e) => <>{classes[e.taxClass ?? 0] || 'fehlt'}{e.factor && ` / ${e.factor.toLocaleString('de-DE')}`}{!e.mainJob && <div className="text-sm text-muted">Nebenjob</div>}</> },
          { key: 'childAllowance', label: 'Kinder', type: 'number', width: 80 }, { key: 'church', label: 'Kirche', width: 175, wide: true, render: (e) => e.church ?? 'keine' },
          { key: 'allowance', label: 'Freibetrag', type: 'money', width: 110, wide: true, render: (e) => (e.allowance ? <Money cents={e.allowance} /> : '') }, { key: 'addition', label: 'Hinzurechnung', type: 'money', width: 120, wide: true, render: (e) => (e.addition ? <Money cents={e.addition} /> : '') },
          { key: 'checked', label: 'Verglichen', width: 130, render: (e) => <Badge tone={e.old ? 'warn' : 'good'}>{e.checked ? formatDate(e.checked) : 'noch nie'}</Badge> },
        ]} />
      </Card>
    </>
  )
}
