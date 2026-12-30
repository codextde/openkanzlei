import { useState } from 'react'
import { BookOpen, CheckCircle2, FileDown, Plus, Settings2 } from 'lucide-react'
import { addDays, formatDate, formatMonth, pad, today, year as yearOf } from '~/core/dates.ts'
import { euCountries } from '~/core/einvoice/ids.ts'
import { formatEuro } from '~/core/money.ts'
import { intrastatDue, type IntrastatLine, natures, regions, transports } from '~/core/tax/reliefs/intrastat.ts'
import type { ReportData } from '~/server/modules/reliefs/dutyReports.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, Empty, Field, Fields, Menu, MoneyInput, NumberInput, Select, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { TwoLine } from '../reliefs/shared.tsx'
import { useParam } from '../taxes/shared.tsx'
import { Choice, Editor, Group, Missing, State, stateName, Text, useReport, type View } from './shared.tsx'

type Data = Out<'reliefs', 'intrastat'>
type Line = Data['lines'][number]
type Draft = IntrastatLine & { id: number | null; partner: string; doc: string }
const flowNames = { A: 'Eingang', D: 'Versendung' } as const
const members = [...euCountries.filter((c) => c !== 'DE'), 'XI']

export default function IntrastatPage({ mayWrite }: View) {
  const client = useClient()
  const before = addDays(`${today().slice(0, 7)}-01`, -1).slice(0, 7)
  const [month, setMonth] = useParam<string>('monat', before)
  const { data } = api.reliefs.intrastat.use({ clientId: client.id, month })
  const { report, data: setup, save, busy } = useReport('intrastat', 0)
  const [line, setLine] = useState<Draft | null>(null)
  const [settings, setSettings] = useState(false)
  const base = { clientId: client.id, month }
  const take = api.reliefs.takeIntrastat.useMutation({ success: ({ added, credits }) => `${added === 1 ? 'Eine Bewegung' : `${added} Bewegungen`} übernommen${credits ? `, ${credits} Gutschriften bleiben liegen` : ''}` })
  const filed = api.reliefs.intrastatFiled.useMutation({ success: 'Gespeichert' })
  if (!data || !report || !setup) return <Spinner />
  const open = data.lines.filter((l) => l.problems.length).length
  const pending = data.flows.reduce((n, f) => n + f.open, 0)
  const ready = data.lines.length > 0 && open === 0 && data.problems.length === 0
  const file = (format: string) => fileUrl(`reliefs/${client.id}/intrastat/${month}/${format}`)
  const start = (): Draft => ({ id: null, partner: '', doc: '', flow: 'A', code: '', description: '', state: '', origin: setup.origin, region: setup.region || (Object.entries(regions).find(([, s]) => s === setup.state)?.[0] ?? ''), mass: null, units: null, nature: setup.nature, transport: setup.transport, invoiced: null, statistical: null, vatId: '' })
  const add = mayWrite && <>
    {pending > 0 && <Button icon={BookOpen} look={data.lines.length ? 'plain' : 'primary'} busy={take.isPending} onClick={() => take.mutate(base)}>Aus den Büchern ({pending})</Button>}
    <Button icon={Plus} onClick={() => setLine(start())}>Zeile</Button>
  </>
  const months = Array.from({ length: 24 }, (_, i) => { const n = Number(today().slice(5, 7)) - 1 - i; const y = yearOf(today()) + Math.floor(n / 12); return `${y}-${pad((((n % 12) + 12) % 12) + 1)}` })
  return (
    <>
      <Toolbar>
        <Select aria-label="Monat" className="w-auto!" value={month} onChange={setMonth} options={months.map((m) => ({ value: m, label: formatMonth(`${m}-01`) }))} />
        {data.lines.length > 0 && add}
        <Spacer />
        {mayWrite && <Button icon={Settings2} onClick={() => setSettings(true)}>Einrichten</Button>}
        <Menu trigger={(p) => <Button {...p} look="primary" icon={FileDown} disabled={!ready}>Datei</Button>} items={[
          { label: 'INSTAT/XML', onSelect: () => window.location.assign(file('instat.xml')) }, { label: 'CSV für .CORE', onSelect: () => window.location.assign(file('core.csv')) }, { label: 'CSV für das IDEV-Formular', onSelect: () => window.location.assign(file('idev.csv')) },
        ]} />
      </Toolbar>
      <Missing items={data.lines.length ? [...data.problems, ...(open ? [`Bei ${open === 1 ? 'einer Zeile' : `${open} Zeilen`} fehlen noch Angaben.`] : [])] : []} />
      <Stats>
        {data.flows.map((f) => <Stat key={f.flow} label={f.flow === 'A' ? 'Eingänge' : 'Versendungen'} value={formatEuro(f.reported)} delta={f.books === f.reported ? 'Wie in den Büchern' : `Bücher ${formatEuro(f.books)}`} tone={f.books === f.reported ? 'plain' : 'warn'} />)}
        <Stat label={data.filed ? 'Gemeldet am' : 'Zu melden bis'} value={formatDate(data.filed ?? intrastatDue(month, report.place))} />
      </Stats>
      <Card flush title={`Warenbewegungen im ${formatMonth(`${month}-01`)}`} actions={mayWrite && (data.filed
        ? <Button size="sm" onClick={() => filed.mutate({ ...base, date: null })}>Wieder öffnen</Button>
        : <Button size="sm" icon={CheckCircle2} disabled={data.lines.length > 0 && !ready} onClick={() => filed.mutate({ ...base, date: today() })}>{data.lines.length ? 'Heute gemeldet' : 'Fehlanzeige gemeldet'}</Button>)}>
        {data.lines.length === 0 ? <Empty title="Keine Zeilen" action={<span className="inline-flex flex-wrap justify-center gap-2">{add}</span>}>{pending ? 'Die Bücher kennen Warenbewegungen dieses Monats. Übernehmen Sie sie und ergänzen Sie Warennummer und Gewicht.' : 'Gab es in diesem Monat keine Bewegung, melden Sie im Portal eine Fehlanzeige.'}</Empty> : (
          <Table<Line> rows={data.lines} rowKey={(l) => l.id} onRow={(l) => setLine(l)} columns={[
            { key: 'partner', label: 'Partner', render: (l) => <TwoLine title={l.partner || l.description || 'Ohne Namen'} note={`${flowNames[l.flow]}, ${stateName(l.state)}`} /> },
            { key: 'code', label: 'Ware', wide: true, render: (l) => <TwoLine title={l.code || 'Warennummer fehlt'} note={l.description} /> },
            { key: 'mass', label: 'Eigenmasse', type: 'number', wide: true, render: (l) => (l.mass === null ? (l.units === null ? '' : `${l.units.toLocaleString('de-DE')} Einheiten`) : `${l.mass.toLocaleString('de-DE')} kg`) },
            { key: 'invoiced', label: 'Rechnungsbetrag', type: 'money' },
            { key: 'problems', label: 'Stand', sortable: false, render: (l) => (l.problems.length ? <Badge tone="warn">{l.problems.length === 1 ? 'Eine Angabe fehlt' : `${l.problems.length} Angaben fehlen`}</Badge> : <Badge tone="good">Vollständig</Badge>) },
          ]} />
        )}
      </Card>
      <Callout>Die Meldung beginnt mit dem Monat, in dem die Grenze überschritten ist: 1 Mio. € Versendungen oder 3 Mio. € Eingänge im Jahr. Die Datei laden Sie bei eSTATISTIK.core oder im Portal IDEV hoch. Die Zugangsdaten vergibt das Statistische Bundesamt.</Callout>
      {line && <LineEditor line={line} month={month} mayWrite={mayWrite} statistical={setup.statistical} onClose={() => setLine(null)} />}
      {settings && <Setup data={setup} busy={busy} onClose={() => setSettings(false)} onSave={(d) => save(d, () => setSettings(false))} />}
    </>
  )
}

function LineEditor({ line, month, mayWrite, statistical, onClose }: { line: Draft & { problems?: string[] }; month: string; mayWrite: boolean; statistical: Record<'A' | 'D', boolean>; onClose: () => void }) {
  const client = useClient()
  const save = api.reliefs.saveIntrastatLine.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.reliefs.removeIntrastatLine.useMutation({ success: 'Entfernt', onSuccess: onClose })
  const { id, partner, doc, flow, code, description, state, origin, region, mass, units, nature, transport, invoiced, statistical: value, vatId } = line
  const special = units !== null
  return (
    <Editor start={{ partner, doc, special, line: { flow, code, description, state, origin, region, mass, units, nature, transport, invoiced, statistical: value, vatId } as IntrastatLine }} title={partner || 'Warenbewegung'} hint={doc ? `Beleg ${doc}` : undefined} busy={save.isPending} onClose={onClose}
      onSave={mayWrite ? (x) => save.mutate({ clientId: client.id, id, month, partner: x.partner, doc: x.doc, line: x.line }) : undefined} onRemove={id ? () => remove.mutate({ clientId: client.id, id }) : undefined}>
      {(x, setX) => {
        const l = x.line
        const set = (change: Partial<IntrastatLine>) => setX({ line: { ...l, ...change } })
        const arrival = l.flow === 'A'
        return <>
          <Missing items={line.problems ?? []} />
          <Fields>
            <Choice label="Richtung" value={l.flow} onChange={(f) => set({ flow: f })} options={flowNames} /><Text label="Partner" value={x.partner} onChange={(p) => setX({ partner: p })} />
            <Text label="Warennummer" value={l.code} onChange={(c) => set({ code: c.replace(/\D/g, '').slice(0, 8) })} hint="8 Ziffern aus dem Warenverzeichnis" /><Text label="Warenbezeichnung" value={l.description} onChange={(d) => set({ description: d })} />
            <State label={arrival ? 'Versendet aus' : 'Bestimmt für'} value={l.state} only={members} onChange={(s) => set({ state: s })} /><State label="Ursprungsland der Ware" value={l.origin} onChange={(o) => set({ origin: o, ...(!arrival && o !== 'DE' ? { region: '99' } : {}) })} />
            {l.units === null ? <Field label="Eigenmasse in kg"><NumberInput digits={3} value={l.mass} onChange={(n) => set({ mass: n })} /></Field> : <Field label="Menge in der besonderen Maßeinheit"><NumberInput digits={0} value={l.units} onChange={(n) => set({ units: n ?? 0 })} /></Field>}
            <Field label="Rechnungsbetrag"><MoneyInput value={l.invoiced} onChange={(n) => set({ invoiced: n })} /></Field>
            {(statistical[l.flow] || !['11', '12', '31', '32'].includes(l.nature)) && <Field label="Statistischer Wert" hint="Wert frei deutsche Grenze"><MoneyInput value={l.statistical} onChange={(n) => set({ statistical: n })} /></Field>}
            {!arrival && <Text label="USt-IdNr. des Empfängers" value={l.vatId} onChange={(v) => set({ vatId: v.replace(/\s/g, '').toUpperCase() })} hint="Ohne Nummer QV, Privatkunden über das OSS-Verfahren QN, je mit zwölfmal 9" />}
          </Fields>
          <Checkbox checked={l.units !== null} onChange={(on) => set(on ? { units: 0, mass: null } : { units: null })} label="Das Warenverzeichnis nennt eine besondere Maßeinheit" />
          <Group title="Selten zu ändern">
            <Fields>
              <Choice label="Art des Geschäfts" value={l.nature} onChange={(n) => set({ nature: n })} options={natures} /><Choice label="Verkehrszweig" value={l.transport} onChange={(t) => set({ transport: t })} options={transports} />
              <Choice label={arrival ? 'Bestimmungsregion' : 'Ursprungsregion'} value={l.region} onChange={(r) => set({ region: r })} options={{ ...regions, ...(arrival ? { 25: 'Weiter ins Ausland' } : { 99: 'Ursprung im Ausland' }) }} />
            </Fields>
          </Group>
        </>
      }}
    </Editor>
  )
}

const Setup = ({ data, busy, onSave, onClose }: { data: ReportData['intrastat']; busy: boolean; onSave: (d: ReportData['intrastat']) => void; onClose: () => void }) => (
  <Editor start={data} title="Intrastat einrichten" busy={busy} onSave={onSave} onClose={onClose}>
    {(d, set) => <>
      <Fields>
        <Text label="Steuernummer der Umsatzsteuer" value={d.taxNumber} onChange={(taxNumber) => set({ taxNumber })} /><Text label="Unterscheidungsnummer" value={d.branch} onChange={(branch) => set({ branch: branch.replace(/\D/g, '').slice(0, 3) })} hint="000, wenn keine vergeben ist" />
        <Text label="Kennnummer der Kanzlei als Drittanmelder" value={d.agentId} onChange={(agentId) => set({ agentId: agentId.replace(/\D/g, '') })} hint="16 Ziffern. Leer, wenn der Mandant selbst meldet" /><Text label="Telefon" value={d.phone} onChange={(phone) => set({ phone })} /><Text label="E-Mail" value={d.email} onChange={(email) => set({ email })} />
      </Fields>
      <Group title="Statistischer Wert">
        <Checkbox checked={d.statistical.A} onChange={(A) => set({ statistical: { ...d.statistical, A } })} label="Eingänge über 50 Mio. € im Vorjahr" />
        <Checkbox checked={d.statistical.D} onChange={(D) => set({ statistical: { ...d.statistical, D } })} label="Versendungen über 49 Mio. € im Vorjahr" />
      </Group>
      <Group title="Vorgaben für neue Zeilen">
        <Fields><Choice label="Verkehrszweig" value={d.transport} onChange={(transport) => set({ transport })} options={transports} /><Choice label="Art des Geschäfts" value={d.nature} onChange={(nature) => set({ nature })} options={natures} /><State label="Ursprungsland" value={d.origin} onChange={(origin) => set({ origin })} /></Fields>
      </Group>
    </>}
  </Editor>
)
