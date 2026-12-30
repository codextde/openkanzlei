import { useState } from 'react'
import { BadgePercent } from 'lucide-react'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Money, Spacer, Spinner, Table, Toolbar } from '../../../kit/index.ts'
import { Tools } from './shared.tsx'

type Row = Out<'industry', 'hotelRates'>['rows'][number]
const reasons: Record<Row['reason'], string> = { food: 'Speisen im Haus: seit 2026 nur 7 %', early: 'Speisen im Haus: bis Ende 2025 noch 19 %', drinks: 'Getränke: immer 19 %' }

export default function Rates() {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.hotelRates.use({ clientId: client.id, fiscalYearId: year.id })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const fix = api.industry.hotelFixRates.useMutation({ success: (r) => `${r.fixed} ${r.fixed === 1 ? 'Buchung' : 'Buchungen'} berichtigt`, onSuccess: () => setSelected(new Set()) })
  if (!data) return <Spinner />
  const chosen = data.rows.filter((r) => selected.has(r.entryId))
  const run = async () => {
    const locked = chosen.filter((r) => r.locked).length
    const text = `Der Bruttobetrag bleibt gleich, die Umsatzsteuer ändert sich um ${formatEuro(sum(chosen.map((r) => r.difference)))}.${locked ? ` ${locked} festgeschriebene werden storniert und neu gebucht.` : ''} Steht auf der Rechnung an den Gast ein zu hoher Steuerbetrag, wird er geschuldet, bis die Rechnung berichtigt ist (§ 14c Abs. 1 UStG).`
    if (await confirm({ title: `${chosen.length === 1 ? 'Eine Buchung' : `${chosen.length} Buchungen`} berichtigen?`, text, action: 'Berichtigen' })) fix.mutate({ clientId: client.id, entryIds: chosen.map((r) => r.entryId) })
  }
  return (
    <>
      <Toolbar>
        <p className="text-muted max-w-[70ch]">Verglichen wird jeder Erlös mit dem Satz seines Tages: Speisen im Haus 19 % bis 31.12.2025 und 7 % ab 01.01.2026 (§ 12 Abs. 2 Nr. 15 UStG), Getränke 19 %.</p>
        <Spacer />
        {mayWrite && data.rows.length > 0 && <Button look="primary" disabled={chosen.length === 0} busy={fix.isPending} onClick={() => void run()}>{chosen.length ? `${chosen.length} berichtigen` : 'Berichtigen'}</Button>}
        <Tools report={data.rows.length ? 'steuersaetze' : undefined} />
      </Toolbar>
      {data.rows.length > 0 && data.difference !== 0 && <Callout tone={data.difference > 0 ? 'bad' : 'warn'}>{data.difference > 0 ? `In ${year.name} fehlen dadurch ${formatEuro(data.difference)} Umsatzsteuer.` : `In ${year.name} wurden dadurch ${formatEuro(-data.difference)} Umsatzsteuer zu viel angesetzt.`}</Callout>}
      <Card flush>
        <Table<Row>
          rows={data.rows} rowKey={(r) => r.entryId} selection={mayWrite ? { selected, onChange: setSelected } : undefined}
          empty={<Empty icon={BadgePercent} title="Alle Steuersätze passen">In {year.name} steht kein Erlös für Speisen oder Getränke mit dem falschen Satz.</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 100 },
            { key: 'text', label: 'Buchung', render: (r) => <span className="block py-1">{r.text || r.name}{r.locked && <span className="ml-2"><Badge>Festgeschrieben</Badge></span>}<span className="block text-sm text-muted">{reasons[r.reason]}</span></span> },
            { key: 'account', label: 'Konto', wide: true, render: (r) => `${r.account} → ${r.target}` },
            { key: 'gross', label: 'Brutto', type: 'money', wide: true },
            { key: 'rate', label: 'Satz', type: 'number', render: (r) => <span className="whitespace-nowrap">{r.rate} → {r.should} %</span> },
            { key: 'difference', label: 'Steuer', type: 'money', render: (r) => <Money cents={r.difference} />, total: data.rows.length > 1 },
          ]}
        />
      </Card>
    </>
  )
}
