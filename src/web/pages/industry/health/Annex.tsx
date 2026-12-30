import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { annexColumns, type AnnexLine } from '~/core/industry/health/annex3.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Callout, Card, cx, Money, Segmented, Spinner, Switch, Table } from '../../../kit/index.ts'
import { Dense, sumRow, useRange, Whole } from '../../costing/shared.tsx'

type Part = 'assets' | 'state' | 'other'
const parts: Record<Part, string> = { assets: 'Anlagen', state: 'Förderung nach Landesrecht', other: 'Sonstige Fördergeber' }

/** Annexes 3a and 3b PBV. */
export function Annex() {
  const range = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.healthAnnex.use(range)
  const save = api.industry.healthSaveGivers.useMutation({ success: 'Gespeichert' })
  const [part, setPart] = useState<Part>('assets')
  const [group, setGroup] = useState<'cost' | 'depreciation'>('cost')
  if (!data) return <Spinner />
  const shown: Part[] = ['assets', ...(data.state.length ? ['state' as const] : []), ...(data.other.length ? ['other' as const] : [])]
  const now = shown.includes(part) ? part : 'assets'
  const others = data.givers.filter((g) => !g.state).map((g) => g.name)
  return (
    <>
      {data.reduced.length > 0 && <Callout tone="bad" title={`${formatEuro(sum(data.reduced.map((g) => g.amount)))} Zuschüsse mindern die Anschaffungskosten`}>In der Pflege steht die Anlage mit dem vollen Wert und der Zuschuss als Sonderposten (§ 5 Abs. 2 PBV). Bitte unter Anlagen, Zuschüsse, auf „Sonderposten“ umstellen.</Callout>}
      {data.givers.length > 0 && data.booked !== data.rest && range.to < today() && <Callout tone="warn" title={`Sonderposten weicht um ${formatEuro(Math.abs(data.booked - data.rest))} ab`}>In der Bilanz stehen {formatEuro(data.booked)}, von den Zuschüssen sind noch {formatEuro(data.rest)} übrig. Meist fehlt der Abschreibungslauf, der den Sonderposten auflöst.</Callout>}
      <div className="flex flex-wrap items-center gap-3">
        {shown.length > 1 && <Segmented label="Nachweis" value={now} onChange={setPart} items={shown.map((value) => ({ value, label: parts[value] }))} />}
        <Segmented label="Spalten" value={group} onChange={setGroup} items={[{ value: 'cost', label: 'Anschaffungswerte' }, { value: 'depreciation', label: 'Abschreibungen' }]} />
        <span className="text-sm text-muted">{now === 'assets' ? 'Anlage 3a PBV' : 'Anlage 3b PBV'}, zum {formatDate(range.to)}</span>
      </div>
      <Card flush className="overflow-hidden">
        <Dense>
          <Table<AnnexLine>
            rows={data[now]} rowKey={(l) => `${l.no}${l.label}`} rowClass={(l) => (l.look === 'sum' ? sumRow : undefined)}
            columns={[
              { key: 'label', label: 'In Euro', sortable: false, render: (l) => <span className={cx('flex gap-2 py-1', l.look === 'part' && 'text-muted pl-4')}><span className="shrink-0 min-w-7 text-muted">{l.no}</span><span>{l.label}</span></span> },
              ...annexColumns.filter((c) => c.group === group || c.group === 'value').map((c) => ({ key: c.key, label: c.label, type: 'number' as const, sortable: false, render: (l: AnnexLine) => <Whole cents={l[c.key]} /> })),
            ]}
          />
        </Dense>
      </Card>
      {data.givers.length > 0 && (
        <Card title="Fördergeber">
          <p className="text-muted mb-2">Förderungen nach Landesrecht und andere Zuschüsse stehen in getrennten Nachweisen.</p>
          {data.givers.map((g) => (
            <Switch key={g.name} disabled={!mayWrite || save.isPending} checked={g.state} label={<span>{g.name || 'Ohne Namen'} <span className="text-muted"><Money cents={g.amount} euro /></span></span>} hint={g.state ? 'Förderung nach Landesrecht' : 'Sonstiger Fördergeber'}
              onChange={(state) => save.mutate({ clientId: range.clientId, others: state ? others.filter((o) => o !== g.name) : [...others, g.name] })} />
          ))}
        </Card>
      )}
    </>
  )
}
