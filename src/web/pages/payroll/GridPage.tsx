import { useMemo, useRef, useState } from 'react'
import { ClipboardList, Copy, Lock, Pencil, Plus, Trash2, Upload, X } from 'lucide-react'
import { formatMonth, monthNames } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { dailyRates, units } from '~/core/payroll/wagetypes.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, CostInput, DateInput, Dialog, Empty, Field, Fields, Form, Kbd, MoneyInput, NumberInput, Page, Select, Spacer, Spinner, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { CasualJobs } from './CasualJobs.tsx'
import { MovementImport } from './MovementImport.tsx'
import { nextMonth, plural, useMonth, type WageType, WageTypeInput } from './parts.tsx'

type Grid = Out<'payroll', 'grid'>
type Movement = Grid['movements'][number]
const sources = { manual: '', import: 'Import', hr: 'Zeiten', travel: 'Reise', job: 'Einsatz' } as const

export default function GridPage() {
  const client = useClient()
  const month = useMonth()
  const period = usePeriod()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.grid.use({ clientId: client.id, month })
  const types = api.payroll.wageTypes.use({ clientId: client.id }).data
  const [added, setAdded] = useState<string[]>([])
  const [dialog, setDialog] = useState<'import' | { movement: Movement | null } | null>(null)
  const copy = api.payroll.copyMonth.useMutation({ success: (r) => `${plural(r.copied, 'Posten', 'Posten')} übernommen` })
  const byNr = useMemo(() => new Map(types?.map((t) => [t.nr, t])), [types])
  if (!data || !types) return <Page title="Bewegungsdaten"><Spinner /></Page>
  const columns = [...new Set([...data.used, ...(data.used.length + added.length < 3 ? ['1100', '2040'] : []), ...added])].flatMap((nr) => byNr.get(nr) ?? [])
  const before = monthNames[Number(nextMonth(month, -1).slice(5)) - 1]
  return (
    <Page title="Bewegungsdaten" hint={`${formatMonth(month)}: was in diesem Monat zum festen Lohn dazukommt`}
      actions={mayWrite && <>
        <Button icon={Upload} onClick={() => setDialog('import')}>Datei einlesen</Button>
        <Button icon={Copy} busy={copy.isPending} disabled={data.before === 0} onClick={() => copy.mutate({ clientId: client.id, month })}>{`Aus ${before} übernehmen`}</Button>
      </>}>
      {data.locked && <Callout tone="plain" title={<><Lock size={14} className="inline mr-1.5 -mt-0.5" />{formatMonth(month)} ist festgeschrieben</>} actions={period.months.includes(data.next) && <Button size="sm" onClick={() => period.set({ month: data.next })}>{`Zu ${formatMonth(data.next)}`}</Button>}>Was Sie hier ändern, zahlt die nächste Abrechnung als Korrektur nach.</Callout>}
      {data.people.length === 0 ? <Card><Empty icon={ClipboardList} title="Niemand beschäftigt">In diesem Monat gibt es keine Mitarbeiter, für die Sie etwas erfassen können.</Empty></Card> : (
        <>
          {mayWrite && (
            <Toolbar>
              <div className="w-72"><WageTypeInput value="" placeholder="Lohnart als Spalte hinzufügen" onChange={(nr) => nr && setAdded([...added, nr])} /></div>
              <Spacer />
              <span className="text-sm text-muted hidden md:inline"><Kbd>Enter</Kbd> nächste Zeile, <Kbd>Tab</Kbd> nächste Spalte</span>
            </Toolbar>
          )}
          <Matrix data={data} month={month} columns={columns} disabled={!mayWrite} onRemove={(nr) => setAdded(added.filter((a) => a !== nr))} removable={(nr) => added.includes(nr) && !data.used.includes(nr)} />
          <CasualJobs month={month} mayWrite={mayWrite} />
          <Card title="Einzelne Posten" flush actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setDialog({ movement: null })}>Posten mit Text oder Kostenstelle</Button>}>
            <Lines data={data} byNr={byNr} mayWrite={mayWrite} onEdit={(movement) => setDialog({ movement })} />
          </Card>
        </>
      )}
      {dialog === 'import' && <MovementImport month={month} onClose={() => setDialog(null)} />}
      {dialog && dialog !== 'import' && <MovementForm data={data} month={month} movement={dialog.movement} onClose={() => setDialog(null)} />}
    </Page>
  )
}

function Matrix({ data, month, columns, disabled, onRemove, removable }: { data: Grid; month: string; columns: WageType[]; disabled: boolean; onRemove: (nr: string) => void; removable: (nr: string) => boolean }) {
  const client = useClient()
  const table = useRef<HTMLTableElement>(null)
  const [local, setLocal] = useState<Record<string, number | null>>({})
  const save = api.payroll.setCell.useMutation({ onError: () => setLocal({}) })
  const cells = useMemo(() => {
    const map = new Map<string, Movement[]>()
    for (const m of data.movements) map.set(`${m.employeeId}:${m.nr}`, [...(map.get(`${m.employeeId}:${m.nr}`) ?? []), m])
    return map
  }, [data])
  const move = (row: number, column: number, step: number) => table.current?.querySelector<HTMLInputElement>(`[data-cell="${row + step}:${column}"]`)?.focus()
  return (
    <Card flush>
      <div className="overflow-x-auto rounded-lg">
        <table ref={table} className="grid-table">
          <thead>
            <tr>
              <th style={{ width: 50 }}>Nr.</th><th style={{ width: 240, minWidth: 160 }}>Mitarbeiter</th>
              {columns.map((w) => <th key={w.nr} style={{ width: 170, minWidth: 118 }} className="text-right!"><div className="flex items-center justify-end gap-1">{removable(w.nr) && <button type="button" aria-label="Spalte entfernen" onClick={() => onRemove(w.nr)}><X size={12} /></button>}{w.nr}</div><div className="font-normal text-xs whitespace-normal">{w.name}{w.unit !== 'amount' && `, ${units[w.unit]}`}</div></th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {data.people.map((p, row) => (
              <tr key={p.id}>
                <td className="text-muted">{p.number}</td><td>{p.name}</td>
                {columns.map((w, column) => {
                  const key = `${p.id}:${w.nr}`
                  const list = cells.get(key) ?? []
                  const byHand = list.filter((m) => m.source === 'manual')
                  const value = (m: Movement) => (w.unit === 'amount' ? (m.amount ?? 0) : (m.quantity ?? 0))
                  const other = list.filter((m) => m.source !== 'manual').reduce((n, m) => n + value(m), 0)
                  const stored = byHand[0] ? value(byHand[0]) : null
                  const fixed = data.recurring.find((r) => r.employeeId === p.id && r.nr === w.nr)
                  const Input = w.unit === 'amount' ? MoneyInput : NumberInput
                  const commit = () => {
                    const next = local[key]
                    if (next === undefined || next === stored) return
                    save.mutate({ clientId: client.id, month, employeeId: p.id, nr: w.nr, value: next }, { onSuccess: () => setTimeout(() => setLocal(({ [key]: _, ...rest }) => rest), 1500) })
                  }
                  return (
                    <td key={w.nr} className="p-1! text-right">
                      {byHand.length > 1 ? <span className="px-2 text-muted" title="Mehrere Posten, siehe unten">{format(w, byHand.reduce((n, m) => n + value(m), 0))}</span> : (
                        <Input aria-label={`${w.name}, ${p.name}`} data-cell={`${row}:${column}`} disabled={disabled} className="h-8! border-line! focus:border-accent!"
                          placeholder={fixed ? `fest ${format(w, fixed.amount ?? fixed.quantity ?? 0)}` : ''} value={key in local ? local[key]! : stored} onChange={(v) => setLocal((l) => ({ ...l, [key]: v }))} onBlur={commit}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === 'ArrowDown') (e.preventDefault(), move(row, column, 1))
                            if (e.key === 'ArrowUp') (e.preventDefault(), move(row, column, -1))
                          }} />
                      )}
                      {other !== 0 && <div className="text-xs text-muted px-2">+ {format(w, other)}</div>}
                    </td>
                  )
                })}
                <td />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
const format = (w: WageType | undefined, value: number) => (w?.unit === 'amount' ? formatCents(value) : value.toLocaleString('de-DE'))

function Lines({ data, byNr, mayWrite, onEdit }: { data: Grid; byNr: Map<string, WageType>; mayWrite: boolean; onEdit: (m: Movement) => void }) {
  const client = useClient()
  const remove = api.payroll.removeMovement.useMutation({ success: 'Posten gelöscht' })
  const people = new Map(data.people.map((p) => [p.id, p]))
  return (
    <Table rows={data.movements} rowKey={(m) => m.id} empty={<p className="px-4 pb-4 text-muted">Noch nichts erfasst. Werte tragen Sie oben in die Tabelle ein.</p>} columns={[
      { key: 'employeeId', label: 'Mitarbeiter', value: (m) => people.get(m.employeeId)?.name ?? '' },
      { key: 'nr', label: 'Lohnart', render: (m) => <><div>{m.nr} {byNr.get(m.nr)?.name}</div>{m.text && <div className="text-sm text-muted">{m.text}</div>}</> },
      { key: 'quantity', label: 'Menge', type: 'number', width: 90 }, { key: 'amount', label: 'Betrag', type: 'money', width: 120, render: (m) => (m.amount !== null ? formatCents(m.amount) : m.rate !== null ? `× ${formatEuro(m.rate)}` : '') },
      { key: 'cost', label: 'KOST1', width: 80, wide: true }, { key: 'source', label: '', width: 90, wide: true, render: (m) => sources[m.source] && <Badge>{sources[m.source]}</Badge> },
      { key: 'x', label: '', width: 84, render: (m) => mayWrite && (m.source === 'manual' || m.source === 'import') && (
        <div className="flex justify-end">
          <Button size="sm" look="quiet" icon={Pencil} aria-label="Ändern" onClick={() => onEdit(m)} />
          <Button size="sm" look="quiet" icon={Trash2} aria-label="Löschen" onClick={() => remove.mutate({ clientId: client.id, id: m.id })} />
        </div>
      ) },
    ]} />
  )
}

function MovementForm({ data, month, movement: m, onClose }: { data: Grid; month: string; movement: Movement | null; onClose: () => void }) {
  const client = useClient()
  const types = api.payroll.wageTypes.use({ clientId: client.id }).data
  const [v, setV] = useState({ employeeId: m?.employeeId ?? data.people[0]!.id, nr: m?.nr ?? '', quantity: m?.quantity ?? null, rate: m?.rate ?? null, amount: m?.amount ?? null, cost: m?.cost ?? null, text: m?.text ?? null, paidOn: m?.paidOn ?? null })
  const save = api.payroll.saveMovement.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const w = types?.find((t) => t.nr === v.nr)
  const amount = !w || w.unit === 'amount'
  const rate = data.people.find((p) => p.id === v.employeeId)?.rate
  return (
    <Dialog open onClose={onClose} title={m ? 'Posten ändern' : 'Posten erfassen'} hint={formatMonth(month)} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="movement" busy={save.isPending}>Speichern</Button></>}>
      <Form id="movement" onSubmit={() => save.mutate({ clientId: client.id, month, id: m?.id, row: v })}>
        <Fields>
          <Field label="Mitarbeiter"><Select value={v.employeeId} onChange={(employeeId) => setV({ ...v, employeeId })} options={data.people.map((p) => ({ value: p.id, label: p.name }))} /></Field>
          <Field label="Lohnart"><WageTypeInput value={v.nr} onChange={(nr) => setV({ ...v, nr })} /></Field>
          {amount ? <Field label="Betrag"><MoneyInput value={v.amount} onChange={(n) => setV({ ...v, amount: n })} /></Field> : (
            <><Field label={units[w.unit]} hint={dailyRates[w.nr] ? 'Leer: aus den Fehlzeiten' : undefined}><NumberInput value={v.quantity} onChange={(quantity) => setV({ ...v, quantity })} /></Field>
              {(!w.counted || w.nr === '3040' || dailyRates[w.nr]) && <Field label={dailyRates[w.nr] ? dailyRates[w.nr] : w.counted ? 'Sachbezugswert, wenn abweichend' : 'Satz, wenn abweichend'} hint={dailyRates[w.nr] ? 'Von der Krankenkasse bestätigt' : w.counted ? 'Sonst der Wert für Mittag- oder Abendessen' : w.rate ? `Sonst ${formatEuro(w.rate)}` : w.unit === 'hour' && rate ? `Sonst ${formatEuro(rate)}${w.percent === 100 ? '' : `, davon ${w.percent} %`}` : undefined}><MoneyInput value={v.rate} onChange={(n) => setV({ ...v, rate: n })} /></Field>}</>
          )}
          {v.nr === '1640' && <Field label="Ausgezahlt am, wenn abweichend" hint="Sonst der Zahltag. Die Krankenkasse bekommt diesen Tag gemeldet"><DateInput value={v.paidOn} onChange={(paidOn) => setV({ ...v, paidOn })} /></Field>}
          <Field label="Kostenstelle, wenn abweichend"><CostInput dimension={1} value={v.cost} onChange={(cost) => setV({ ...v, cost: cost || null })} /></Field>
          <Field label="Text auf der Abrechnung"><TextInput value={v.text} onChange={(text) => setV({ ...v, text: text || null })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
