import { useState } from 'react'
import { formatMonth } from '~/core/dates.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Button, Callout, Card, Dialog, Field, Fields, Form, Money, MoneyInput, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../../kit/index.ts'
import { percent } from '../../costing/shared.tsx'
import { SettingsButton, type Shop, useShop } from './shared.tsx'

type Month = Out<'industry', 'retailStocks'>[number]
type Group = Out<'industry', 'retailFigures'>['groups'][number]
const plain = (n: number | null, unit = '') => (n === null ? '–' : `${n.toLocaleString('de-DE')}${unit}`)

export default function Stock() {
  const client = useClient()
  const { year, to } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const shop = useShop()
  const ids = { clientId: client.id, fiscalYearId: year.id }
  const { data: months } = api.industry.retailStocks.use(ids)
  const { data: figures } = api.industry.retailFigures.use({ ...ids, to })
  const [month, setMonth] = useState<string | null>(null)
  if (!months || !figures || !shop) return <Spinner />
  const { total } = figures
  const groups = shop.settings.groups
  const edit = months.find((m) => m.month === month)
  const known = months.some((m) => Object.values(m.values).some((v) => v.value !== null))
  return (
    <>
      <Toolbar><p className="text-muted">{mayWrite ? 'Ein Klick auf den Monat öffnet die Eingabe.' : ''}</p><Spacer /><SettingsButton part="groups" /></Toolbar>
      {known ? (
        <Stats>
          <Stat label="Mittlerer Bestand" value={<Money cents={total.average} euro />} delta={total.share === null ? undefined : `${percent(total.share)} eines Jahresumsatzes`} />
          <Stat label="Umschlag" value={plain(total.turnover, '-mal')} delta="im Jahr" />
          <Stat label="Im Lager" value={plain(total.daysInStock, ' Tage')} delta="bis zum Verkauf" />
          {total.assetShare !== null && <Stat label="Lagerquote" value={percent(total.assetShare)} delta="der Bilanzsumme" />}
        </Stats>
      ) : <Callout>Tragen Sie den Bestand zum Monatsende ein, bewertet zu Einkaufspreisen. Daraus entstehen Umschlag, Lagerdauer und der genaue Wareneinsatz.</Callout>}
      {known && (
        <Card flush title="Nach Warengruppe">
          <Table<Group>
            rows={figures.groups} rowKey={(g) => g.id}
            columns={[
              { key: 'name', label: 'Warengruppe', sortable: false },
              { key: 'average', label: 'Mittlerer Bestand', type: 'money', wide: true, sortable: false },
              { key: 'used', label: 'Wareneinsatz', type: 'money', wide: true, sortable: false },
              { key: 'turnover', label: 'Umschlag im Jahr', type: 'number', sortable: false, render: (g) => plain(g.turnover) },
              { key: 'daysInStock', label: 'Tage im Lager', type: 'number', sortable: false, render: (g) => plain(g.daysInStock) },
            ]}
          />
        </Card>
      )}
      <Card flush title="Bestand am Monatsende">
        <Table<Month>
          rows={months} rowKey={(m) => m.month} onRow={mayWrite ? (m) => setMonth(m.month) : undefined}
          columns={[
            { key: 'month', label: 'Monat', sortable: false, render: (m) => <>{formatMonth(m.month)}{m === months[0] && <span className="hidden sm:inline text-muted"> (Anfangsbestand)</span>}</> },
            ...groups.map((g) => ({ key: g.id, label: g.name, type: 'money' as const, sortable: false, render: (m: Month) => <StockCell value={m.values[g.id]} /> })),
          ]}
        />
      </Card>
      {edit && <StockDialog key={edit.month} month={edit} groups={groups} onClose={() => setMonth(null)} />}
    </>
  )
}

const StockCell = ({ value }: { value: Month['values'][string] | undefined }) => {
  if (!value || value.value === null) return <span className="text-faint">–</span>
  return <><Money cents={value.value} />{value.from !== 'typed' && <span className="block text-xs text-faint">{value.from === 'articles' ? 'aus dem Lager' : 'aus der Buchführung'}</span>}</>
}

function StockDialog({ month, groups, onClose }: { month: Month; groups: Shop['settings']['groups']; onClose: () => void }) {
  const client = useClient()
  const [values, setValues] = useState<Record<string, number | null>>(() => Object.fromEntries(groups.map((g) => [g.id, month.values[g.id]?.from === 'typed' ? month.values[g.id]!.value : null])))
  const save = api.industry.retailSaveStock.useMutation({ success: 'Bestand gespeichert', onSuccess: onClose })
  return (
    <Dialog open title={`Bestand Ende ${formatMonth(month.month)}`} hint="Zu Einkaufspreisen, netto" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="retail-stock" busy={save.isPending}>Speichern</Button></>}>
      <Form id="retail-stock" onSubmit={() => save.mutate({ clientId: client.id, month: month.month, values: groups.map((g) => ({ group: g.id, value: values[g.id] ?? null })) })}>
        <Fields>
          {groups.map((g) => {
            const other = month.values[g.id]
            return <Field key={g.id} label={g.name} hint={other && other.value !== null && other.from !== 'typed' ? `Leer: ${other.from === 'articles' ? 'Wert der Lagerverwaltung' : 'Wert der Buchführung'}` : undefined}><MoneyInput value={values[g.id]} onChange={(value) => setValues({ ...values, [g.id]: value })} /></Field>
          })}
        </Fields>
      </Form>
    </Dialog>
  )
}
