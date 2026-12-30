import { useState } from 'react'
import { ClipboardPaste, Plus, Trash2 } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { round } from '~/core/money.ts'
import type { Tariff, TariffAllowance, TariffVersion } from '~/core/payroll/tariff.ts'
import { readGrid } from '~/core/payroll/tariffPaste.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, confirm, DateInput, Dialog, DropZone, Field, Fields, Form, MoneyInput, NumberInput, Select, Sheet, TextArea, TextInput, toast } from '../../kit/index.ts'
import { TariffGrid } from './TariffGrid.tsx'
import { plural } from './parts.tsx'

export function TariffEditor({ table, state, mayWrite, onClose }: { table: Tariff; state: string; mayWrite: boolean; onClose: () => void }) {
  const client = useClient()
  const [t, setT] = useState(table)
  const [at, setAt] = useState(() => Math.max(0, table.versions.findLastIndex((v) => v.from <= today())))
  const [dialog, setDialog] = useState<'paste' | 'version' | null>(null)
  const done = (success: string) => ({ success, onSuccess: onClose })
  const save = api.payroll.saveTariff.useMutation(done('Gespeichert'))
  const remove = api.payroll.removeTariff.useMutation(done('Gelöscht'))
  const off = !mayWrite || t.agreement !== null
  const id = t.id ? Number(t.id.slice(4)) : null
  const v = t.versions[at]!
  const columns = Math.max(1, ...t.versions.flatMap((x) => Object.values(x.amounts).map((a) => a.length)))
  const rule = t.steps.at(-1) ?? { months: [] }
  const special = t.steps.slice(0, -1).flatMap((s) => s.groups ?? [])
  const setVersion = (patch: Partial<TariffVersion>) => setT({ ...t, versions: t.versions.map((x, i) => (i === at ? { ...x, ...patch } : x)) })
  const setAllowances = (allowances: TariffAllowance[]) => setVersion({ allowances })
  const close = async () => {
    if (off || t === table || (await confirm({ title: 'Änderungen verwerfen', text: 'Die Eingaben sind noch nicht gespeichert.', action: 'Verwerfen', danger: true }))) onClose()
  }
  /** Rows with a name replace the groups of this version; figures alone fill the cells from the marked one on. */
  const paste = (text: string, row = 0, column = 0) => {
    const grid = readGrid(text)
    if (grid.problems.length) return toast(grid.problems.slice(0, 2).join(' '), 'bad')
    if (!grid.amounts.length) return toast('Darin stehen keine Beträge.', 'bad')
    if (grid.groups.length) {
      const groups = [...t.groups.filter((g) => t.versions.some((x, i) => i !== at && x.amounts[g]?.some((a) => a !== null)) || grid.groups.includes(g)), ...grid.groups.filter((g) => !t.groups.includes(g))]
      const amounts = Object.fromEntries(groups.map((g) => [g, grid.groups.includes(g) ? grid.amounts[grid.groups.indexOf(g)]! : (v.amounts[g] ?? [])]))
      setT({ ...t, groups: t.versions.length === 1 ? grid.groups : groups, versions: t.versions.map((x, i) => (i === at ? { ...x, amounts } : x)) })
      return toast(`${plural(grid.groups.length, 'Gruppe', 'Gruppen')} übernommen`)
    }
    const amounts = { ...v.amounts }
    grid.amounts.slice(0, t.groups.length - row).forEach((cells, i) => {
      const g = t.groups[row + i]!
      const old = amounts[g] ?? []
      amounts[g] = Array.from({ length: Math.max(old.length, column + cells.length) }, (_, n) => (n >= column && n < column + cells.length ? cells[n - column]! : (old[n] ?? null)))
    })
    setVersion({ amounts })
  }
  const store = () => {
    const { name, unit, groups, steps, stepFrom, up, timeUp } = t
    const versions = t.versions.map(({ from, to, hours, amounts, allowances }) => ({ from, to, hours, amounts, allowances: (allowances ?? []).filter((a) => a.name.trim()) }))
    save.mutate({ clientId: client.id, id, table: { name, unit, groups, steps, stepFrom, up, timeUp, versions } })
  }
  return (
    <Sheet open size="xl" onClose={() => void close()} title={t.name || 'Eigene Tabelle'} hint={t.agreement ? 'Mitgeliefert. Zum Ändern bitte kopieren.' : 'Gilt für diesen Mandanten'}
      footer={!off && <>
        {id && <Button look="quiet" icon={Trash2} onClick={() => void confirm({ title: 'Tabelle löschen', text: `„${table.name}“ wird entfernt.`, action: 'Löschen', danger: true }).then((ok) => ok && remove.mutate({ clientId: client.id, id }))}>Löschen</Button>}
        <Button onClick={() => void close()}>Abbrechen</Button><Button look="primary" type="submit" form="tariff" busy={save.isPending}>Speichern</Button>
      </>}>
      <Form id="tariff" onSubmit={store} className="flex flex-col gap-5">
        {!off && (
          <Fields columns={3}>
            <Field label="Name"><TextInput value={t.name} placeholder="z. B. Haustarif Werkstatt" onChange={(name) => setT({ ...t, name })} /></Field>
            <Field label="Beträge gelten"><Select value={t.unit} options={{ month: 'Für einen Monat', hour: 'Für eine Stunde' }} onChange={(unit) => setT({ ...t, unit })} /></Field>
          </Fields>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Fassung" className="w-56"><Select value={at} options={t.versions.map((x, i) => ({ value: i, label: `ab ${formatDate(x.from)}` }))} onChange={setAt} /></Field>
          {!off && <Field label="Gilt ab" className="w-32"><DateInput value={v.from} onChange={(from) => from && setVersion({ from })} /></Field>}
          {t.unit === 'month' && <Field label="Volle Wochenstunden" className="w-40"><NumberInput value={v.hours ?? t.hours ?? t.hoursByState?.[state]} placeholder="je nach Land" disabled={off} onChange={(hours) => setVersion({ hours })} /></Field>}
          {!off && <>
            <Button icon={Plus} onClick={() => setDialog('version')}>Neue Fassung</Button>
            <Button icon={ClipboardPaste} onClick={() => setDialog('paste')}>Aus Excel einfügen</Button>
            {t.versions.length > 1 && <Button look="quiet" icon={Trash2} aria-label="Fassung entfernen" onClick={() => (setT({ ...t, versions: t.versions.filter((_, i) => i !== at) }), setAt(Math.max(0, at - 1)))} />}
          </>}
        </div>
        {v.to && <p className="text-sm text-muted">{`Diese Beträge sind bis ${formatDate(v.to)} vereinbart.`}</p>}
        <TariffGrid groups={t.groups} steps={columns} amounts={v.amounts} months={rule.months} disabled={off} onPaste={paste}
          onAmounts={(amounts) => setVersion({ amounts })}
          onMonths={(months) => setT({ ...t, steps: [...t.steps.slice(0, -1), { ...rule, months }] })}
          onGroups={(groups, renamed) => setT({ ...t, groups, versions: t.versions.map((x) => ({ ...x, amounts: Object.fromEntries(groups.map((g) => [g, x.amounts[renamed?.to === g ? renamed.from : g] ?? []])) })) })} />
        {special.length > 0 && <p className="text-sm text-muted">{`Für ${special.join(', ')} gelten andere Zeiten als oben angezeigt.`}</p>}
        <Allowances list={v.allowances ?? []} unit={t.unit} disabled={off} onChange={setAllowances} />
        {!off && (
          <Fields columns={3}>
            <Field label="Eine neue Stufe zählt"><Select value={t.stepFrom} options={{ month: 'Ab Beginn des Monats', next: 'Ab dem nächsten Monatsersten' }} onChange={(stepFrom) => setT({ ...t, stepFrom })} /></Field>
            <Field label="In einer höheren Gruppe"><Select value={t.up} options={{ same: 'Gleiche Stufe', amount: 'Stufe mit mindestens dem alten Betrag', first: 'Erste Stufe, das alte Entgelt bleibt', keep: 'Gleiche Stufe, die Zeit läuft weiter (Beamte)' }} onChange={(up) => setT({ ...t, up })} /></Field>
            <Field label="Die Zeit in der Stufe"><Select value={t.timeUp} options={{ restart: 'Beginnt dort neu', keep: 'Läuft weiter' }} onChange={(timeUp) => setT({ ...t, timeUp })} /></Field>
          </Fields>
        )}
        {t.note && <Callout tone="plain">{t.note}</Callout>}
        {t.source && <p className="text-sm text-muted">Quelle: <a className="text-accent hover:underline" href={t.source.url} target="_blank" rel="noreferrer">{t.source.name}</a></p>}
      </Form>
      {dialog === 'paste' && <PasteDialog onClose={() => setDialog(null)} onText={(text) => (paste(text), setDialog(null))} />}
      {dialog === 'version' && <VersionDialog last={t.versions.at(-1)!} onClose={() => setDialog(null)} onCreate={(next) => {
        const versions = [...t.versions.filter((x) => x.from !== next.from), next].sort((a, b) => a.from.localeCompare(b.from))
        setT({ ...t, versions })
        setAt(versions.indexOf(next))
        setDialog(null)
      }} />}
    </Sheet>
  )
}

function Allowances({ list, unit, disabled, onChange }: { list: TariffAllowance[]; unit: Tariff['unit']; disabled: boolean; onChange: (list: TariffAllowance[]) => void }) {
  if (disabled && !list.length) return null
  const set = (i: number, patch: Partial<TariffAllowance>) => onChange(list.map((a, n) => (n === i ? { ...a, ...patch } : a)))
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium text-muted">{`Zulagen der Tabelle, je ${unit === 'hour' ? 'Stunde' : 'Monat bei voller Arbeitszeit'}`}</p>
      {list.map((a, i) => (
        <div key={i} className="grid grid-cols-2 sm:grid-cols-[1.4fr_1fr_110px_90px_auto] gap-2">
          <TextInput aria-label="Zulage" placeholder="Name der Zulage" value={a.name} disabled={disabled} onChange={(name) => set(i, { name })} />
          <GroupList value={a.groups ?? []} disabled={disabled} onChange={(groups) => set(i, { groups })} />
          <MoneyInput aria-label="Betrag" placeholder="Betrag" value={a.amount} disabled={disabled} onChange={(amount) => set(i, { amount, ...(amount === null ? {} : { percent: null }) })} />
          <NumberInput aria-label="Prozent vom Tabellenentgelt" placeholder="oder %" value={a.percent} disabled={disabled} onChange={(percent) => set(i, { percent, ...(percent === null ? {} : { amount: null }) })} />
          {!disabled && <Button look="quiet" icon={Trash2} aria-label="Zulage entfernen" onClick={() => onChange(list.filter((_, n) => n !== i))} />}
        </div>
      ))}
      {!disabled && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => onChange([...list, { name: '', groups: [], amount: null, percent: null }])}>Zulage</Button></div>}
    </div>
  )
}
function GroupList({ value, disabled, onChange }: { value: string[]; disabled: boolean; onChange: (groups: string[]) => void }) {
  const [text, setText] = useState(value.join(', '))
  return <TextInput aria-label="Gruppen" placeholder="Alle Gruppen" value={text} disabled={disabled} onChange={(s) => (setText(s), onChange(s.split(',').map((g) => g.trim()).filter(Boolean)))} />
}

function PasteDialog({ onClose, onText }: { onClose: () => void; onText: (text: string) => void }) {
  const [text, setText] = useState('')
  return (
    <Dialog open size="lg" onClose={onClose} title="Aus Excel oder CSV einfügen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!text.trim()} onClick={() => onText(text)}>Übernehmen</Button></>}>
      <div className="flex flex-col gap-3">
        <p className="text-muted">Je Zeile eine Gruppe: zuerst ihr Name, dann die Beträge der Stufen. Sie können auch direkt in der Tabelle einfügen.</p>
        <TextArea aria-label="Tabelle" rows={10} value={text} onChange={setText} placeholder={'Gruppe\tStufe 1\tStufe 2\nL1\t2.800,00\t2.950,00'} autoFocus />
        <DropZone compact multiple={false} accept=".csv,.txt" onFiles={(files) => void files[0]?.text().then(onText)}>CSV-Datei ablegen</DropZone>
      </div>
    </Dialog>
  )
}

/** The next version: the last one, raised by a percentage. */
function VersionDialog({ last, onClose, onCreate }: { last: TariffVersion; onClose: () => void; onCreate: (v: TariffVersion) => void }) {
  const [from, setFrom] = useState<string | null>(addDays(last.from, 1) > today() ? null : `${Number(today().slice(0, 4)) + 1}-01-01`)
  const [percent, setPercent] = useState<number | null>(null)
  const [least, setLeast] = useState<number | null>(null)
  const raise = (a: number | null) => (a === null ? null : a + Math.max(round((a * (percent ?? 0)) / 100), least ?? 0))
  return (
    <Dialog open size="sm" onClose={onClose} title="Neue Fassung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="version" disabled={!from}>Anlegen</Button></>}>
      <Form id="version" onSubmit={() => from && onCreate({ ...structuredClone(last), from, to: null, amounts: Object.fromEntries(Object.entries(last.amounts).map(([g, row]) => [g, row.map(raise)])) })} className="flex flex-col gap-4">
        <p className="text-muted">{`Übernimmt die Beträge ab ${formatDate(last.from)}. Danach können Sie jeden Betrag ändern.`}</p>
        <Field label="Gilt ab"><DateInput value={from} onChange={setFrom} autoFocus /></Field>
        <Fields>
          <Field label="Erhöhung in Prozent"><NumberInput value={percent} onChange={setPercent} /></Field>
          <Field label="Mindestens um"><MoneyInput value={least} onChange={setLeast} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
