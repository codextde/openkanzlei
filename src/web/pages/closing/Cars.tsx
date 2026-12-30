import { Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { Button, Card, DateInput, Dialog, Field, Form, Money, MoneyInput, NumberInput, Segmented, Select, Table, TextInput } from '../../kit/index.ts'
import { useSave } from './HelperForms.tsx'
import { useYear } from './parts.tsx'

interface Car {
  name: string
  acquired: string
  listPrice: number
  drive: 'normal' | 'electric' | 'hybrid'
  months: number
  commuteKm: number
  commuteDays: number | null
  method: 'percent' | 'logbook'
  kmTotal: number
  kmPrivate: number
  kmCommute: number
  costs: number
  depreciation?: number
  costsWithVat: number
}
const drives = { normal: 'Verbrenner', electric: 'Elektro, ohne Kohlendioxid', hybrid: 'Plug-in-Hybrid, begünstigt' }

export function Cars({ input }: { input: { cars: Car[] } }) {
  const { may, year } = useYear()
  const [current, setCurrent] = useState<number | null>(null)
  const { save, busy } = useSave('privateUse')
  const blank: Car = { name: '', acquired: year.start, listPrice: 0, drive: 'normal', months: 12, commuteKm: 0, commuteDays: null, method: 'percent', kmTotal: 0, kmPrivate: 0, kmCommute: 0, costs: 0, costsWithVat: 0 }
  const put = (car: Car | null) => {
    const cars = current === input.cars.length ? [...input.cars, car!] : input.cars.flatMap((c, i) => (i === current ? (car ? [car] : []) : [c]))
    save({ cars })
    setCurrent(null)
  }
  return (
    <>
      <Card title="Fahrzeuge" flush actions={may && <Button size="sm" icon={Plus} onClick={() => setCurrent(input.cars.length)}>Fahrzeug</Button>}>
        <Table rows={input.cars.map((c, index) => ({ ...c, index }))} rowKey={(c) => c.index} onRow={may ? (c) => setCurrent(c.index) : undefined} empty={<p className="px-4 pb-4 text-muted">Kein Fahrzeug, das privat gefahren wird.</p>} columns={[
          { key: 'name', label: 'Fahrzeug' }, { key: 'method', label: 'Methode', value: (c) => (c.method === 'percent' ? '1 %' : 'Fahrtenbuch') }, { key: 'listPrice', label: 'Listenpreis', type: 'money' }, { key: 'months', label: 'Monate', type: 'number', wide: true }, { key: 'commuteKm', label: 'km zum Betrieb', type: 'number', wide: true },
        ]} />
      </Card>
      {current !== null && <CarDialog car={input.cars[current] ?? blank} fresh={current === input.cars.length} busy={busy} onSave={put} onClose={() => setCurrent(null)} />}
    </>
  )
}

function CarDialog({ car, fresh, busy, onSave, onClose }: { car: Car; fresh: boolean; busy: boolean; onSave: (car: Car | null) => void; onClose: () => void }) {
  const [form, setForm] = useState(car)
  const set = (change: Partial<Car>) => setForm({ ...form, ...change })
  const number = (key: 'commuteKm' | 'kmTotal' | 'kmPrivate' | 'kmCommute' | 'months', label: string, digits = 0) => <Field label={label}><NumberInput digits={digits} value={form[key] || null} onChange={(v) => set({ [key]: v ?? 0 })} /></Field>
  return (
    <Dialog open onClose={onClose} title={fresh ? 'Fahrzeug hinzufügen' : car.name} hint={fresh ? undefined : `Angeschafft am ${formatDate(car.acquired)}`}
      footer={<>{!fresh && <Button look="danger" className="mr-auto" onClick={() => onSave(null)}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="car" busy={busy}>Übernehmen</Button></>}>
      <Form id="car" onSubmit={() => onSave(form)} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Fahrzeug"><TextInput value={form.name} onChange={(name) => set({ name })} placeholder="Kombi SHA-ML 12" /></Field>
          <Field label="Angeschafft"><DateInput value={form.acquired} onChange={(acquired) => acquired && set({ acquired })} /></Field>
          <Field label="Listenpreis brutto, mit Ausstattung"><MoneyInput value={form.listPrice || null} onChange={(v) => set({ listPrice: v ?? 0 })} /></Field>
          <Field label="Antrieb"><Select value={form.drive} onChange={(drive) => set({ drive })} options={drives} /></Field>
        </div>
        <div><Segmented label="Methode" value={form.method} onChange={(method) => set({ method })} items={[{ value: 'percent', label: '1 % vom Listenpreis' }, { value: 'logbook', label: 'Fahrtenbuch' }]} /></div>
        {form.method === 'percent' ? (
          <div className="grid gap-3 sm:grid-cols-3">{number('months', 'Monate im Jahr')}{number('commuteKm', 'Entfernung in km', 1)}<Field label="Fahrten im Monat" hint="zum Betrieb, leer: 0,03 %"><NumberInput digits={0} value={form.commuteDays} onChange={(commuteDays) => set({ commuteDays })} /></Field></div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">{number('kmTotal', 'Kilometer gesamt')}{number('kmPrivate', 'davon privat')}{number('kmCommute', 'davon zum Betrieb')}{number('commuteKm', 'Entfernung in km', 1)}</div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kosten des Fahrzeugs im Jahr, netto" hint={form.method === 'percent' ? 'Deckelt die 1-%-Methode. Mit Abschreibung.' : 'Mit Abschreibung.'}><MoneyInput value={form.costs || null} onChange={(v) => set({ costs: v ?? 0 })} /></Field>
          {form.drive !== 'normal' && <Field label="davon Abschreibung" hint="Sie zählt nur zu einem Viertel oder zur Hälfte."><MoneyInput value={form.depreciation || null} onChange={(v) => set({ depreciation: v ?? 0 })} /></Field>}
          <Field label="davon mit Vorsteuerabzug"><MoneyInput value={form.costsWithVat || null} onChange={(v) => set({ costsWithVat: v ?? 0 })} /></Field>
        </div>
        {form.listPrice > 0 && form.method === 'percent' && <p className="text-sm text-muted">1 % je Monat vom vollen Listenpreis: <Money cents={Math.floor(form.listPrice / 10_000) * 100} /></p>}
      </Form>
    </Dialog>
  )
}
