import { useState } from 'react'
import { formatMonth } from '~/core/dates.ts'
import { ownTrades } from '~/core/industry/hotel/meals.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Button, Card, Dialog, Facts, Field, Fields, Form, Money, MoneyInput, NumberInput, Spacer, Spinner, Table, Toolbar } from '../../../kit/index.ts'
import { MonthName, Tools, useHotel } from './shared.tsx'

type Row = Out<'industry', 'hotelMeals'>[number]
const ownTotal = (r: Row) => r.own.net7 + r.own.tax7 + r.own.net19 + r.own.tax19

export default function Meals() {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data: hotel } = useHotel()
  const { data } = api.industry.hotelMeals.use({ clientId: client.id, fiscalYearId: year.id })
  const [month, setMonth] = useState<string | null>(null)
  const book = api.industry.hotelBookMeals.useMutation({ success: 'Gebucht' })
  if (!data || !hotel) return <Spinner />
  const edit = data.find((r) => r.month === month)
  const { company } = hotel
  return (
    <>
      <Toolbar>
        <p className="text-muted max-w-[78ch]">Mahlzeiten für das Personal zählen mit dem amtlichen Sachbezugswert.{company ? '' : ` Der Eigenverbrauch der Inhaber folgt den Pauschbeträgen für „${ownTrades[hotel.settings.own]}“.`} Stehen die Mahlzeiten schon in der Lohnabrechnung, tragen Sie sie hier nicht noch einmal ein.</p>
        <Spacer /><Tools />
      </Toolbar>
      <Card flush>
        <Table<Row>
          rows={data} rowKey={(r) => r.month} onRow={mayWrite ? (r) => !r.booked.length && setMonth(r.month) : undefined}
          columns={[
            { key: 'month', label: 'Monat', sortable: false, render: (r) => <MonthName month={r.month} />, total: 'Summe' },
            { key: 'meals', label: 'Mahlzeiten Personal', type: 'number', wide: true, sortable: false, render: (r) => (r.breakfast + r.main || '–') },
            { key: 'benefit', label: 'Sachbezug', type: 'money', sortable: false, value: (r) => r.staff.benefit, render: (r) => <Money cents={r.staff.benefit} blankZero />, total: true },
            ...(company ? [] : [
              { key: 'people', label: 'Haushalt', wide: true, sortable: false, render: (r: Row) => (r.adults + r.children === 0 ? '–' : `${r.adults} ${r.adults === 1 ? 'Person' : 'Personen'}${r.children ? `, ${r.children} ${r.children === 1 ? 'Kind' : 'Kinder'}` : ''}`) },
              { key: 'own', label: <><span className="sm:hidden">Eigen</span><span className="hidden sm:inline">Eigenverbrauch</span></>, type: 'money' as const, sortable: false, value: ownTotal, render: (r: Row) => <Money cents={ownTotal(r)} blankZero />, total: true },
            ]),
            { key: 'state', label: '', sortable: false, className: 'text-right', render: (r) => (r.booked.length ? <Badge tone="good">Gebucht</Badge> : mayWrite && r.entered && r.staff.benefit + ownTotal(r) > 0 && <Button size="sm" busy={book.isPending && book.variables?.month === r.month} onClick={(e) => (e.stopPropagation(), book.mutate({ clientId: client.id, month: r.month }))}>Buchen</Button>) },
          ]}
        />
      </Card>
      {edit && <MealsDialog key={edit.month} row={edit} company={company} onClose={() => setMonth(null)} />}
    </>
  )
}

function MealsDialog({ row, company, onClose }: { row: Row; company: boolean; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState({ breakfast: row.breakfast, main: row.main, paid: row.paid, adults: row.adults, children: row.children })
  const save = api.industry.hotelSaveMeals.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const field = (key: 'breakfast' | 'main' | 'adults' | 'children', label: string, hint?: string) => <Field label={label} hint={hint}><NumberInput digits={0} value={v[key]} onChange={(n) => setV({ ...v, [key]: n ?? 0 })} /></Field>
  return (
    <Dialog open title={`Mahlzeiten ${formatMonth(row.month)}`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="hotel-meals" busy={save.isPending}>Speichern</Button></>}>
      <Form id="hotel-meals" className="grid gap-5" onSubmit={() => save.mutate({ clientId: client.id, month: row.month, ...v })}>
        <Fields columns={3}>
          {field('breakfast', 'Frühstücke Personal')}
          {field('main', 'Mittag- und Abendessen')}
          <Field label="Davon bezahlt" hint="Zuzahlung im Monat"><MoneyInput value={v.paid} onChange={(n) => setV({ ...v, paid: n ?? 0 })} /></Field>
        </Fields>
        {!company && <Fields>{field('adults', 'Personen ab 13 Jahren', 'Inhaber und Angehörige im Haushalt')}{field('children', 'Kinder von 3 bis 12 Jahren', 'Zählen zur Hälfte, jüngere gar nicht')}</Fields>}
        {row.entered && <Facts items={[['Sachbezug bisher', formatEuro(row.staff.benefit)], ...(company ? [] : [['Eigenverbrauch bisher', `${formatEuro(row.own.net7 + row.own.tax7)} zu 7 %, ${formatEuro(row.own.net19 + row.own.tax19)} zu 19 %`] as [string, string]])]} />}
      </Form>
    </Dialog>
  )
}
