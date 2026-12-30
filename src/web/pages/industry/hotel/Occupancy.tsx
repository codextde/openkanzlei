import { useState } from 'react'
import { formatMonth } from '~/core/dates.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Button, Card, Chart, Dialog, Field, Fields, Form, Money, MoneyInput, NumberInput, Segmented, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../../kit/index.ts'
import { percent } from '../../costing/shared.tsx'
import { MonthName, type Settings, Tools, useHotel } from './shared.tsx'

type Row = Out<'industry', 'hotelMonths'>['rows'][number]
const add = (rows: Row[], f: (r: Row) => number | null) => rows.reduce((n, r) => n + (f(r) ?? 0), 0)
const number = (n: number | null, digits = 0) => (n === null ? '–' : n.toLocaleString('de-DE', { maximumFractionDigits: digits }))

export default function Occupancy() {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data: hotel, lodging } = useHotel()
  const { data } = api.industry.hotelMonths.use({ clientId: client.id, fiscalYearId: year.id })
  const [month, setMonth] = useState<string | null>(null)
  if (!data || !hotel) return <Spinner />
  const rows = data.rows
  const known = rows.filter((r) => (lodging ? r.sold !== null : r.covers !== null))
  const edit = rows.find((r) => r.month === month)
  const sold = add(known, (r) => r.sold)
  const available = add(known, (r) => r.available)
  const covers = add(known, (r) => r.covers)
  const seatDays = hotel.settings.seats * add(known, (r) => r.days)
  return (
    <>
      <Toolbar><p className="text-muted">{mayWrite ? 'Ein Klick auf den Monat öffnet die Eingabe.' : ''}</p><Spacer /><Tools report="kennzahlen" /></Toolbar>
      {known.length > 0 && (
        <Stats>
          {lodging ? (
            <>
              <Stat label="Belegung" value={percent(available ? (sold * 100) / available : null)} delta={`${number(sold)} von ${number(available)} Zimmernächten`} />
              <Stat label="Erlös je verkaufter Nacht" value={<Money cents={sold ? Math.round(add(known, (r) => r.lodging) / sold) : null} euro />} delta="ADR, netto" />
              <Stat label="Erlös je verfügbarer Nacht" value={<Money cents={available ? Math.round(add(known, (r) => r.lodging) / available) : null} euro />} delta="RevPAR, netto" />
            </>
          ) : (
            <>
              <Stat label="Gäste" value={number(covers)} delta={`${known.length} Monate erfasst`} />
              <Stat label="Umsatz je Gast" value={<Money cents={covers ? Math.round(add(known, (r) => r.food) / covers) : null} euro />} delta="Speisen und Getränke, netto" />
              <Stat label="Gäste je Platz und Tag" value={seatDays ? number(covers / seatDays, 2) : '–'} delta={`${hotel.settings.seats} Plätze`} />
            </>
          )}
        </Stats>
      )}
      {known.length > 1 && <Card title={lodging ? 'Belegung in Prozent' : 'Gäste je Monat'}><Chart labels={known.map((r) => formatMonth(r.month).slice(0, 3))} series={[{ label: lodging ? 'Belegung' : 'Gäste', values: known.map((r) => (lodging ? r.occupancy : r.covers)) }]} format={(n) => (lodging ? percent(n) : number(n))} height={180} /></Card>}
      <Card flush>
        <Table<Row>
          rows={rows} rowKey={(r) => r.month} onRow={mayWrite ? (r) => setMonth(r.month) : undefined}
          columns={[
            { key: 'month', label: 'Monat', sortable: false, render: (r) => <MonthName month={r.month} /> },
            ...(lodging
              ? [
                  { key: 'sold', label: 'Verkauft', type: 'number' as const, sortable: false, render: (r: Row) => number(r.sold) },
                  { key: 'available', label: 'Verfügbar', type: 'number' as const, wide: true, sortable: false, render: (r: Row) => number(r.available) },
                  { key: 'occupancy', label: 'Belegung', type: 'number' as const, sortable: false, render: (r: Row) => (r.sold === null ? '–' : percent(r.occupancy)) },
                  { key: 'rate', label: 'Je verkaufter Nacht', type: 'money' as const, wide: true, sortable: false },
                  { key: 'perRoom', label: 'Je verfügbarer Nacht', type: 'money' as const, wide: true, sortable: false, render: (r: Row) => (r.sold === null ? '–' : <Money cents={r.perRoom} />) },
                  ...(hotel.settings.cityTax.mode === 'none' ? [] : [
                    { key: 'cityTax', label: hotel.settings.cityTax.name, type: 'money' as const, sortable: false, render: (r: Row) => <Money cents={r.cityTax} blankZero /> },
                    { key: 'state', label: '', sortable: false, className: 'text-right', render: (r: Row) => (r.cityTaxEntry ? <Badge tone="good">Gebucht</Badge> : r.cityTax > 0 && <Badge tone="warn">Offen</Badge>) },
                  ]),
                ]
              : [
                  { key: 'days', label: 'Offene Tage', type: 'number' as const, sortable: false, render: (r: Row) => (r.covers === null ? '–' : r.days) },
                  { key: 'covers', label: 'Gäste', type: 'number' as const, sortable: false, render: (r: Row) => number(r.covers) },
                  { key: 'perCover', label: 'Umsatz je Gast', type: 'money' as const, sortable: false },
                  { key: 'turns', label: 'Gäste je Platz und Tag', type: 'number' as const, wide: true, sortable: false, render: (r: Row) => number(r.turns, 2) },
                ]),
          ]}
        />
      </Card>
      {edit && <MonthDialog key={edit.month} row={edit} hotel={hotel} onClose={() => setMonth(null)} />}
    </>
  )
}

function MonthDialog({ row, hotel, onClose }: { row: Row; hotel: Settings; onClose: () => void }) {
  const client = useClient()
  const { mode, name } = hotel.settings.cityTax
  const lodging = hotel.settings.scope === 'hotel'
  const [v, setV] = useState({ rooms: row.rooms, days: row.days, sold: row.sold, guests: row.guests, covers: row.covers, taxedNights: row.taxedNights, cityTax: row.cityTaxTyped })
  const [from, setFrom] = useState<'revenue' | 'money'>('revenue')
  const save = api.industry.hotelSaveMonth.useMutation({ success: 'Gespeichert' })
  const book = api.industry.hotelBookCityTax.useMutation({ success: `${name} gebucht`, onSuccess: onClose })
  const set = (change: Partial<typeof v>) => setV({ ...v, ...change })
  const field = (key: 'rooms' | 'days' | 'sold' | 'guests' | 'covers' | 'taxedNights', label: string, hint?: string) => <Field label={label} hint={hint}><NumberInput digits={0} value={v[key]} onChange={(n) => set({ [key]: key === 'rooms' || key === 'days' ? (n ?? 0) : n })} /></Field>
  const input = { clientId: client.id, month: row.month, ...v }
  const bookNow = async () => {
    try {
      await save.mutateAsync(input)
    } catch {
      return // The toast has said why.
    }
    book.mutate({ clientId: client.id, month: row.month, from: mode === 'house' ? 'revenue' : from })
  }
  const due = v.cityTax ?? (v.taxedNights ?? 0) * hotel.settings.cityTax.perNight
  return (
    <Dialog open title={formatMonth(row.month)} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="hotel-month" busy={save.isPending && !book.isPending}>Speichern</Button></>}>
      <Form id="hotel-month" className="grid gap-5" onSubmit={() => save.mutate(input, { onSuccess: onClose })}>
        <Fields>
          {lodging && field('sold', 'Verkaufte Zimmernächte')}
          {lodging && field('rooms', 'Zimmer im Verkauf')}
          {field('days', 'Offene Tage')}
          {lodging && field('guests', 'Übernachtungen', 'Personen mal Nächte')}
          {hotel.settings.seats > 0 && field('covers', 'Gäste am Tisch')}
        </Fields>
        {lodging && mode !== 'none' && (
          <section className="grid gap-3 border-t border-line pt-4">
            <h3 className="font-semibold">{name}</h3>
            {row.cityTaxEntry ? <p className="text-muted"><Money cents={row.cityTax} euro /> gebucht.</p> : (
              <>
                <Fields>
                  {field('taxedNights', 'Abgabepflichtige Übernachtungen')}
                  <Field label="Betrag laut Meldung" hint="Leer: Übernachtungen mal Satz"><MoneyInput value={v.cityTax} onChange={(cityTax) => set({ cityTax })} /></Field>
                </Fields>
                <p className="text-muted">{mode === 'guest' ? 'Der Gast schuldet die Abgabe. Sie ist ein durchlaufender Posten ohne Umsatzsteuer.' : 'Das Haus schuldet die Abgabe. Sie bleibt Teil des Zimmerpreises und wird als Aufwand gebucht.'}</p>
                {due > 0 && (
                  <div className="flex flex-wrap items-center gap-3">
                    {mode === 'guest' && <Segmented label="Woher" value={from} onChange={setFrom} items={[{ value: 'revenue', label: 'Steckt in den Erlösen' }, { value: 'money', label: 'Kam gesondert in die Kasse' }]} />}
                    <Button busy={book.isPending} onClick={() => void bookNow()}><Money cents={due} euro /> buchen</Button>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </Form>
    </Dialog>
  )
}
