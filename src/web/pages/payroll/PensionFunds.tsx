import { useState } from 'react'
import { ArrowRight, Plus, Trash2 } from 'lucide-react'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, confirm, DateInput, Dialog, Empty, Facts, Field, Fields, Form, MoneyInput, NumberInput, Select, Sheet, Spinner, Table, TextInput } from '../../kit/index.ts'
import type { TariffData } from './TariffTables.tsx'

type Fund = Out<'payroll', 'pensionFunds'>[number]
type Draft = Omit<Fund, 'id' | 'title' | 'paid' | 'people'> & { id: string | null }
type Rate = Fund['rates'][number]
const rateNames = { levy: 'Umlage Arbeitgeber', levyOwn: 'Umlage Mitarbeiter', capital: 'Beitrag Arbeitgeber', capitalOwn: 'Beitrag Mitarbeiter', restructuring: 'Sanierungsgeld' } as const satisfies Partial<Record<keyof Rate, string>>
const rateKeys = Object.keys(rateNames) as (keyof typeof rateNames)[]
const percent = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 3 })} %`
const month = () => today().slice(0, 7)
const noRates = { levy: 0, levyOwn: 0, capital: 0, capitalOwn: 0, restructuring: 0 }
const inWords = (r: Partial<Rate> | undefined) => rateKeys.filter((k) => r?.[k]).map((k) => `${rateNames[k]} ${percent(r![k]!)}`).join(', ')
/** Name with the number, which tells two accounts of one fund apart. */
export const fundLabel = (f: { name: string; member: string }) => [f.name, f.member].filter(Boolean).join(', ')

/** The pension funds of the public service a client pays into. */
export function PensionFunds({ shipped }: { shipped: TariffData['funds'] }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.pensionFunds.use({ clientId: client.id })
  const [edit, setEdit] = useState<Draft | null>(null)
  const [move, setMove] = useState<Fund | null>(null)
  if (!data) return <Spinner />
  const ratesOf = (f: Fund) => (f.kind === 'own' ? f.rates : (shipped.find((x) => x.id === f.kind)?.rates ?? [])).findLast((r) => r.from <= month())
  const add = () => setEdit({ id: null, kind: 'vbl-west', name: '', member: '', iban: '', from: null, until: null, rates: [], flatMonth: 89_48 })
  return (
    <Card title="Zusatzversorgung" flush actions={mayWrite && <Button size="sm" icon={Plus} onClick={add}>Kasse hinzufügen</Button>}>
      <Table rows={data} rowKey={(f) => f.id} onRow={setEdit} empty={<Empty title="Keine Zusatzversorgung">Zahlt der Mandant in die VBL oder eine andere Zusatzversorgungskasse, fügen Sie sie hier hinzu. Mehrere Kassen oder Konten sind möglich.</Empty>} columns={[
        { key: 'title', label: 'Kasse', sortable: false, render: (f) => <span className="flex flex-col">{f.title}{(f.from || f.until) && <span className="text-sm text-muted">{[f.from && `ab ${formatDate(f.from)}`, f.until && `bis ${formatDate(f.until)}`].filter(Boolean).join(' ')}</span>}</span> },
        { key: 'member', label: 'Nummer', width: 130, sortable: false },
        { key: 'rates', label: 'Sätze heute', wide: true, sortable: false, render: (f) => inWords(ratesOf(f)) || <span className="text-warn">Sätze fehlen</span> },
        { key: 'people', label: 'Mitarbeiter', type: 'number', width: 100, sortable: false, value: (f) => f.people || null },
        { key: 'x', label: '', width: 44, sortable: false, render: (f) => mayWrite && data.length > 1 && f.people > 0 && <Button size="sm" look="quiet" icon={ArrowRight} aria-label={`Mitarbeiter von ${f.title} umstellen`} title="Mitarbeiter umstellen" onClick={(e) => (e.stopPropagation(), setMove(f))} /> },
      ]} />
      {data.length > 1 && <p className="px-4 py-3 text-sm text-muted">{`Beim Mitarbeiter wählen Sie die Kasse im Reiter „Vertrag“. Wer keine andere hat, ist bei „${fundLabel({ name: data[0]!.title, member: data[0]!.member })}“ versichert.`}</p>}
      {edit && <FundSheet key={edit.id} fund={edit} known={data.find((f) => f.id === edit.id)} shipped={shipped} off={!mayWrite} onClose={() => setEdit(null)} />}
      {move && <MoveDialog fund={move} others={data.filter((f) => f.id !== move.id)} onClose={() => setMove(null)} />}
    </Card>
  )
}

function FundSheet({ fund, known, shipped, off, onClose }: { fund: Draft; known: Fund | undefined; shipped: TariffData['funds']; off: boolean; onClose: () => void }) {
  const client = useClient()
  const [f, setF] = useState<Draft>({ id: fund.id, kind: fund.kind, name: fund.name, member: fund.member, iban: fund.iban, from: fund.from, until: fund.until, rates: fund.rates, flatMonth: fund.flatMonth })
  const save = api.payroll.savePensionFund.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.payroll.removePensionFund.useMutation({ success: 'Kasse entfernt', onSuccess: onClose })
  const set = (patch: Partial<Draft>) => setF({ ...f, ...patch })
  const setRate = (i: number, patch: Partial<Rate>) => set({ rates: f.rates.map((r, n) => (n === i ? { ...r, ...patch } : r)) })
  const vbl = shipped.find((x) => x.id === f.kind)
  const drop = async () => (await confirm({ title: 'Kasse entfernen?', text: 'Sie ist bei keinem Mitarbeiter und in keiner Abrechnung verwendet.', action: 'Entfernen' })) && remove.mutate({ clientId: client.id, id: fund.id! })
  return (
    <Sheet open size="lg" onClose={onClose} title={known?.title ?? 'Neue Kasse'} hint="Zusatzversorgung des öffentlichen Dienstes" footer={off ? <Button onClick={onClose}>Schließen</Button> : <>
      {known && !known.paid && <Button className="mr-auto" look="quiet" icon={Trash2} busy={remove.isPending} onClick={drop}>Entfernen</Button>}
      <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="pension-fund" busy={save.isPending}>Speichern</Button>
    </>}>
      <Form id="pension-fund" className="flex flex-col gap-5" onSubmit={() => save.mutate({ clientId: client.id, fund: f })}>
        <Fields columns={2}>
          <Field label="Kasse" hint={known?.paid ? 'Damit sind Monate festgeschrieben. Eine andere Kasse fügen Sie dazu.' : undefined}><Select value={f.kind} disabled={off || known?.paid} onChange={(kind) => set({ kind, ...(kind === 'own' && !f.rates.length ? { rates: [{ from: month(), ...noRates }] } : {}) })} options={{ ...Object.fromEntries(shipped.map((x) => [x.id, x.name])), own: 'Andere Kasse (ZVK)' } as Record<Fund['kind'], string>} /></Field>
          {f.kind === 'own' && <Field label="Name der Kasse" hint="Bei zwei Abrechnungsverbänden bitte mit Verband"><TextInput value={f.name} maxLength={80} disabled={off} onChange={(name) => set({ name })} /></Field>}
          <Field label="Mitglieds- oder Kontonummer"><TextInput value={f.member} maxLength={40} disabled={off} onChange={(member) => set({ member })} /></Field>
          <Field label="IBAN der Kasse"><TextInput value={f.iban} maxLength={34} disabled={off} onChange={(iban) => set({ iban })} /></Field>
          <Field label="Gilt ab" hint="Leer: von Anfang an"><DateInput value={f.from} disabled={off} onChange={(from) => set({ from })} /></Field>
          <Field label="Gilt bis" hint="Letzter Tag, wenn der Mandant die Kasse verlässt"><DateInput value={f.until} disabled={off} onChange={(until) => set({ until })} /></Field>
          {f.kind === 'own' && <Field label="Pauschal versteuerte Umlage im Monat" hint="Höchstbetrag laut Satzung oder Tarif, üblich sind 89,48 €"><MoneyInput value={f.flatMonth} disabled={off} onChange={(v) => set({ flatMonth: v ?? 0 })} /></Field>}
        </Fields>
        {vbl && <Facts items={vbl.rates.map((r) => [`Ab ${formatMonth(r.from)}`, inWords(r)])} />}
        {vbl && <p className="text-sm text-muted">{`Umlage: steuerfrei bis 4 % der Beitragsbemessungsgrenze, dann bis ${formatEuro(vbl.flatMonth)} im Monat pauschal vom Arbeitgeber versteuert, der Rest mit dem Lohn. Quelle: ${vbl.sources.map((x) => x.name).join(', ')}.`}</p>}
        {f.kind === 'own' && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">Die Sätze stehen in der Satzung der Kasse, in Prozent des zusatzversorgungspflichtigen Entgelts. Umlagen sind nach § 3 Nr. 56 und § 40b EStG begünstigt, Beiträge nach § 3 Nr. 63 EStG, Sanierungsgeld ist kein Arbeitslohn.</p>
            {f.rates.map((r, i) => (
              <div key={i} className="grid grid-cols-2 sm:grid-cols-[104px_repeat(5,1fr)_auto] gap-2 items-end pb-3 border-b border-line sm:border-0 sm:pb-0">
                <Field label="Ab Monat"><TextInput value={r.from} placeholder="2026-01" maxLength={7} disabled={off} onChange={(from) => setRate(i, { from })} /></Field>
                {rateKeys.map((k) => <Field key={k} label={rateNames[k]}><NumberInput digits={3} min={0} max={100} value={r[k] || null} placeholder="0" disabled={off} onChange={(n) => setRate(i, { [k]: n ?? 0 })} /></Field>)}
                {!off && <Button look="quiet" icon={Trash2} aria-label="Sätze entfernen" onClick={() => set({ rates: f.rates.filter((_, n) => n !== i) })} />}
              </div>
            ))}
            {!off && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => set({ rates: [...f.rates, { ...(f.rates.at(-1) ?? noRates), from: '' }] })}>Neue Sätze ab einem Monat</Button></div>}
          </div>
        )}
      </Form>
    </Sheet>
  )
}

/** Everybody in one fund changes to another one. */
function MoveDialog({ fund, others, onClose }: { fund: Fund; others: Fund[]; onClose: () => void }) {
  const client = useClient()
  const [to, setTo] = useState(others[0]!.id)
  const [day, setDay] = useState<string | null>(`${Number(today().slice(0, 4)) + 1}-01-01`)
  const move = api.payroll.moveToFund.useMutation({ success: (r) => (r.people === 1 ? 'Ein Mitarbeiter umgestellt' : `${r.people} Mitarbeiter umgestellt`), onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Mitarbeiter umstellen" hint={`Alle, die an diesem Tag bei „${fundLabel({ name: fund.title, member: fund.member })}“ versichert sind`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="move-fund" busy={move.isPending} disabled={!day}>Umstellen</Button></>}>
      <Form id="move-fund" className="flex flex-col gap-4" onSubmit={() => day && move.mutate({ clientId: client.id, from: fund.id, to, day })}>
        <Field label="Neue Kasse"><Select value={to} onChange={setTo} options={others.map((f) => ({ value: f.id, label: fundLabel({ name: f.title, member: f.member }) }))} /></Field>
        <Field label="Ab" hint="Liegt der Tag in einem festgeschriebenen Monat, korrigiert ihn die nächste Abrechnung"><DateInput value={day} onChange={setDay} /></Field>
      </Form>
    </Dialog>
  )
}
