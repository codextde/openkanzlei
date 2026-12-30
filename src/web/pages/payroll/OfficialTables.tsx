import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { careers, lawTariff, lawVersion, needsRegion, type OfficialLaw, type OfficialVersion } from '~/core/payroll/official.ts'
import type { Tariff } from '~/core/payroll/tariff.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Facts, Field, Fields, Form, NumberInput, Select, Sheet, Spinner, Table, TextInput } from '../../kit/index.ts'

type Settings = Out<'payroll', 'settings'>['settings']

/** Pay of civil servants: the tables by law, and the pension association of the client. */
export function OfficialTables({ onCopy }: { onCopy: (t: Tariff) => void }) {
  const client = useClient()
  const { data } = api.payroll.officials.use({ clientId: client.id })
  const settings = api.payroll.settings.use({ clientId: client.id }).data
  const [open, setOpen] = useState<OfficialLaw | null>(null)
  if (!data || !settings) return <Spinner />
  return (
    <>
      <Card title="Besoldung der Beamten" flush>
        <Table rows={data.laws} rowKey={(l) => l.id} onRow={setOpen} columns={[
          { key: 'name', label: 'Gesetz', sortable: false, render: (l) => <span className="flex items-center gap-2">{l.name}{l.versions.some((v) => v.pending && v.from <= `${Number(today().slice(0, 4)) + 1}`) && <Badge tone="warn">teils unter Vorbehalt</Badge>}</span> },
          { key: 'law', label: 'Kurz', width: 130, sortable: false, wide: true },
          { key: 'from', label: 'Beträge seit', width: 130, sortable: false, render: (l) => formatDate((lawVersion(l, today()) ?? l.versions[0]!).from) },
          { key: 'last', label: 'Letzte Fassung', width: 130, sortable: false, wide: true, render: (l) => formatDate(l.versions.at(-1)!.from) },
          { key: 'people', label: 'Beamte', type: 'number', width: 90, sortable: false, value: (l) => l.people || null },
        ]} />
      </Card>
      <p className="text-sm text-muted">{`Tabellen, Familienzuschlag und Zulagen aus den Gesetzblättern und von den Ministerien, gelesen am ${formatDate(data.read)}. Für andere Länder legen Sie eine eigene Tabelle an.`}</p>
      <Levy key={client.id} settings={settings.settings} />
      {open && <Law law={open} onClose={() => setOpen(null)} onCopy={() => (onCopy(lawTariff(open)), setOpen(null))} />}
    </>
  )
}

const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']
const groupsText = (groups: string[] | undefined) => (!groups ? 'alle Gruppen' : groups.length > 3 ? `${groups[0]} bis ${groups.at(-1)}` : groups.join(', '))
function familyRows(v: OfficialVersion): [string, string][] {
  return v.family.map((r) => {
    const who = r.part === 'single' ? 'Nicht verheiratet' : r.part === 'partner' ? 'Verheiratet' : r.from === r.to ? `${r.from}. Kind` : r.to ? `${r.from}. bis ${r.to}. Kind, je` : `Ab dem ${r.from}. Kind, je`
    const steps = r.steps && Object.entries(r.steps).map(([g, list]) => `${g}: ${formatEuro(Math.min(...list.filter(Boolean)))} bis ${formatEuro(Math.max(...list))}`).join(', ')
    return [`${who}, ${steps ? 'nach Gruppe und Stufe' : groupsText(r.groups)}${r.careers ? `, ${r.careers.map((c) => careers[c].split(',')[0]).join(' und ')}` : ''}`, steps ?? (r.regions ? r.regions.map((a, i) => (a ? `${romans[i]}: ${formatEuro(a)}` : null)).filter(Boolean).join(', ') : formatEuro(r.amount ?? 0))]
  })
}

function Law({ law, onClose, onCopy }: { law: OfficialLaw; onClose: () => void; onCopy: () => void }) {
  const mayWrite = useCan('lohn:write')
  const [at, setAt] = useState(Math.max(0, law.versions.indexOf(lawVersion(law, today()) ?? law.versions[0]!)))
  const v = law.versions[at]!
  const rows = Object.entries(v.amounts)
  const steps = Math.max(...rows.map(([, a]) => a.length))
  const shown = Array.from({ length: steps }, (_, i) => i).filter((i) => rows.some(([, a]) => a.length > 1 && a[i] != null))
  return (
    <Sheet open size="xl" onClose={onClose} title={law.name} hint={`${law.law}, volle Stelle ${v.hours ?? law.hours} Wochenstunden`} footer={<>{mayWrite && <Button onClick={onCopy}>Als eigene Tabelle kopieren</Button>}<Button look="primary" onClick={onClose}>Schließen</Button></>}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-3"><Field label="Fassung" className="w-56"><Select value={at} options={law.versions.map((x, i) => ({ value: i, label: `ab ${formatDate(x.from)}` }))} onChange={setAt} /></Field></div>
        {v.pending && <Callout tone="warn">{`Diese Beträge stehen unter Vorbehalt. ${law.notes[0]}`}</Callout>}
        <Card title="Grundgehalt im Monat" flush>
          <Table rows={rows.filter(([, a]) => a.length > 1)} rowKey={([g]) => g} columns={[{ key: 'g', label: 'Gruppe', width: 80, sortable: false, render: ([g]) => g }, ...shown.map((i) => ({ key: `s${i}`, label: `Stufe ${i + 1}`, type: 'money' as const, sortable: false, value: ([, a]: [string, (number | null)[]]) => a[i] ?? null }))]} />
        </Card>
        <Card title="Besoldungsgruppen B und Anwärter"><Facts columns={2} items={[...rows.filter(([, a]) => a.length === 1), ...Object.entries(v.candidates)].map(([g, a]) => [g, formatEuro(a[0]!)])} /></Card>
        <Card title={`Familienzuschlag${needsRegion(v) ? ` nach ${law.regions}` : ''}`}><Facts items={familyRows(v)} /></Card>
        {v.structural.length > 0 && <Card title="Zulagen nach Laufbahn"><Facts items={v.structural.map((x) => [`${x.name}, ${groupsText(x.groups)}${x.careers ? `, ${x.careers.map((c) => careers[c].split(',')[0]).join(' und ')}` : ''}`, formatEuro(x.amount)])} /></Card>}
        {v.posts.length > 0 && <Card title="Amtszulagen"><Facts columns={2} items={v.posts.map((x) => [`${x.group}, Fußnote ${x.note}`, formatEuro(x.amount)])} /></Card>}
        <Card title="Regeln"><Facts items={[
          ['Zeit in den Stufen', law.months.map((m) => m / 12).join(', ') + ' Jahre'],
          ['Begrenzte Dienstfähigkeit', law.capacity ? `${law.capacity.percent} % des Unterschieds zur vollen Stelle${law.capacity.perFiveYears ? `, je fünf Dienstjahre ${law.capacity.perFiveYears} % mehr, höchstens ${law.capacity.percent + (law.capacity.most ?? 0)} %` : ''} (${law.capacity.rule})` : 'Nicht hinterlegt'],
          ['Sonderzahlung', law.bonus ? `${law.bonus.name} (${law.bonus.rule})` : 'Keine'],
          ['Quellen', <span key="s" className="flex flex-col">{law.sources.map((s) => <a key={s.url} className="text-accent hover:underline" href={s.url} target="_blank" rel="noreferrer">{s.name}</a>)}</span>],
        ]} />{law.notes.map((n) => <p key={n} className="mt-3 text-sm text-muted">{n}</p>)}</Card>
      </div>
    </Sheet>
  )
}

/** Levy to the association that pays the pensions later. */
function Levy({ settings }: { settings: Settings }) {
  const client = useClient()
  const off = !useCan('lohn:write')
  const [s, setS] = useState(settings.officials)
  const save = api.payroll.saveSettings.useMutation({ success: 'Gespeichert' })
  const set = (patch: Partial<typeof s>) => setS({ ...s, ...patch })
  return (
    <Card title="Versorgungskasse der Beamten">
      <Form className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, settings: { ...settings, officials: s } })}>
        <p className="text-sm text-muted">Die Umlage trägt der Dienstherr. Satz und Bemessungsgrundlage stehen in der Satzung und im Bescheid der Kasse. Gerechnet wird mit Grundgehalt, Zulagen und Familienzuschlag ohne Kinder; weicht der Bescheid ab, tragen Sie den Monatsbetrag beim Beamten ein.</p>
        <Fields columns={3}>
          <Field label="Name der Kasse"><TextInput value={s.fundName} disabled={off} onChange={(fundName) => set({ fundName })} /></Field>
          <Field label="Mitgliedsnummer"><TextInput value={s.fundMember} disabled={off} onChange={(fundMember) => set({ fundMember })} /></Field>
          <Field label="IBAN der Kasse"><TextInput value={s.fundIban} disabled={off} onChange={(fundIban) => set({ fundIban })} /></Field>
        </Fields>
        {s.rates.map((r, i) => (
          <div key={i} className="flex gap-2 items-end">
            <Field label="Ab Monat" className="w-32"><TextInput value={r.from} placeholder="2026-01" maxLength={7} disabled={off} onChange={(from) => set({ rates: s.rates.map((x, n) => (n === i ? { ...x, from } : x)) })} /></Field>
            <Field label="Umlage in Prozent" className="w-40"><NumberInput digits={3} value={r.percent || null} disabled={off} onChange={(n) => set({ rates: s.rates.map((x, k) => (k === i ? { ...x, percent: n ?? 0 } : x)) })} /></Field>
            {!off && <Button look="quiet" icon={Trash2} aria-label="Satz entfernen" onClick={() => set({ rates: s.rates.filter((_, n) => n !== i) })} />}
          </div>
        ))}
        {!off && <div className="flex gap-2"><Button look="primary" type="submit" busy={save.isPending}>Speichern</Button><Button look="quiet" icon={Plus} onClick={() => set({ rates: [...s.rates, { from: today().slice(0, 7), percent: s.rates.at(-1)?.percent ?? 0 }] })}>Satz ab einem Monat</Button></div>}
      </Form>
    </Card>
  )
}
