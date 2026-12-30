import { useState } from 'react'
import { Copy, FileText, PenLine, Plus } from 'lucide-react'
import { formatDate, year as yearOf } from '~/core/dates.ts'
import type { Cbcr } from '~/core/tax/reliefs/cbcr.ts'
import { girInput } from '~/core/tax/reliefs/gir.ts'
import type { Globe } from '~/core/tax/reliefs/globe.ts'
import { emptyState, type GroupState, type HarbourResult, headReasons, type HeadParty, lastHarbourYear, type MinimumTax, minorActivity, safeHarbour } from '~/core/tax/reliefs/minimumTax.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Empty, Facts, Field, Fields, Spinner, Table, Tabs } from '../../kit/index.ts'
import { Cash, percent, whole } from '../advisory/shared.tsx'
import { useParam } from '../taxes/shared.tsx'
import { GlobeCalculation, GlobeReport } from './GlobeResult.tsx'
import { GlobeUnits } from './GlobeUnits.tsx'
import { Choice, Editor, Group, newId, State, stateName, Text, useReport, type View } from './shared.tsx'

type Part = 'gruppe' | 'laender' | 'einheiten' | 'berechnung' | 'bericht'
const tests: Record<NonNullable<HarbourResult['test']>, string> = { small: 'De-minimis-Test erfüllt', rate: 'Effektivsteuersatz erfüllt', routine: 'Routinegewinn erfüllt' }
export default function MinimumTaxPage({ year, mayWrite }: View) {
  const client = useClient()
  const { report, data, save, busy } = useReport('mintax', year)
  const { data: other } = api.reliefs.dutyReport.use({ clientId: client.id, kind: 'cbcr', year, id: null })
  const books = api.reliefs.takeGlobe.useMutation({ success: ({ companies }) => (companies ? `Zahlen von ${companies === 1 ? 'einer Gesellschaft' : `${companies} Gesellschaften`} übernommen` : 'Keine Zahlen gefunden') })
  const [view, setView] = useParam<Part>('teil', 'gruppe')
  const [head, setHead] = useState(false)
  const [state, setState] = useState<GroupState | null>(null)
  if (!report || !data) return <Spinner />
  const known = data.states.some((s) => s.id === state?.id)
  const keep = (states: GroupState[]) => save({ ...data, states }, () => setState(null))
  const countries = ((other?.data as Cbcr | undefined)?.countries ?? []).filter((c) => !data.states.some((s) => s.country === c.country))
  const add = mayWrite && <>
    {countries.length > 0 && <Button size="sm" icon={Copy} busy={busy} onClick={() => keep([...data.states, ...countries.map((c) => ({ ...emptyState(newId(), c.country), revenue: Math.max(0, c.unrelated + c.related), profit: c.profit, assets: Math.max(0, c.assets) }))])}>Aus dem Länderbericht</Button>}
    <Button size="sm" icon={Plus} onClick={() => setState(emptyState(newId(), ''))}>Staat</Button>
  </>
  const minor = minorActivity(data.states)
  // The rates of the tests and the allowance follow the year in which the financial year begins.
  const begins = yearOf(report.period.start)
  const input = girInput(data, report.period.start, report.period.end)
  const globe = { globe: data.globe, input, busy, mayWrite, onSave: (next: Globe, done: () => void) => save({ ...data, globe: next }, done) }
  return (
    <>
      <Tabs<Part> value={view} onChange={setView} items={[{ value: 'gruppe', label: 'Gruppenträger' }, { value: 'laender', label: 'Länderbericht', count: data.states.length || undefined }, { value: 'einheiten', label: 'Einheiten', count: data.globe.units.length || undefined }, { value: 'berechnung', label: 'Berechnung' }, { value: 'bericht', label: 'Bericht' }]} />
      {view === 'einheiten' && <GlobeUnits {...globe} busy={busy || books.isPending} taken={books.data} onBooks={() => books.mutate({ clientId: client.id, year, version: report.version })} />}
      {view === 'berechnung' && <GlobeCalculation {...globe} year={begins} sheetYear={year} />}
      {view === 'bericht' && <GlobeReport {...globe} report={report} />}
      {view === 'gruppe' && <><Callout title={`Gruppenträgermeldung bis zum 28.02.${year + 1}`} actions={<Button size="sm" icon={FileText} href={fileUrl(`reliefs/${client.id}/duty-sheets/mintax/${year}/sheet.pdf`)}>Blatt als PDF</Button>}>
        Das BZSt nimmt sie nur im BZSt online.portal entgegen, eine Datei zum Hochladen gibt es nicht. Das Blatt nennt alle Angaben in der Reihenfolge des Formulars. Der Mindeststeuer-Bericht folgt 15 Monate nach dem Wirtschaftsjahr, beim ersten Mal 18 Monate.
      </Callout>
      <Card title="Gruppenträger" actions={mayWrite && <Button size="sm" icon={PenLine} onClick={() => setHead(true)}>Ändern</Button>}>
        <Facts columns={2} items={[['Gruppenträger', data.head.name], ['Steuernummer', data.head.taxNumber], ['Oberste Muttergesellschaft', data.parent.name || 'fehlt'], ['Grund', headReasons[data.reason]], ['Gruppe seit', formatDate(data.since)], ['Ansprechpartner', data.contact.name]]} />
      </Card></>}
      {view === 'laender' && <><Card flush title="Vereinfachung mit dem Länderbericht, § 84 MinStG" actions={data.states.length > 0 && add}>
        {data.states.length === 0 ? <Empty title="Noch kein Staat" action={<span className="inline-flex flex-wrap justify-center gap-2">{add}</span>}>Ist für einen Staat einer der drei Tests erfüllt, beträgt der Steuererhöhungsbetrag dort null und die volle Berechnung entfällt. Das gilt für Geschäftsjahre, die bis Ende {lastHarbourYear} beginnen.</Empty> : (
          <Table rows={data.states} rowKey={(s) => s.id} onRow={setState} columns={[
            { key: 'country', label: 'Staat', value: (s) => stateName(s.country) }, { key: 'revenue', label: 'Umsatz', type: 'money', wide: true, render: (s) => whole(s.revenue) }, { key: 'profit', label: 'Gewinn vor Steuern', type: 'money', render: (s) => whole(s.profit) },
            { key: 'rate', label: 'Effektiver Satz', type: 'number', wide: true, value: (s) => safeHarbour(s, begins).rate, render: (s) => percent(safeHarbour(s, begins).rate) },
            { key: 'allowance', label: 'Routinegewinn', type: 'money', wide: true, value: (s) => safeHarbour(s, begins).allowance, render: (s) => whole(safeHarbour(s, begins).allowance) },
            { key: 'result', label: 'Ergebnis', sortable: false, render: (s) => { const { test } = safeHarbour(s, begins); return <Badge tone={test ? 'good' : 'warn'}>{test ? tests[test] : 'Volle Berechnung'}</Badge> } },
          ]} />
        )}
      </Card>
      {data.states.length > 0 && <Callout tone={minor.ok ? 'good' : 'accent'} title={minor.ok ? 'Untergeordnete Auslandstätigkeit, § 83 MinStG' : 'Keine untergeordnete Auslandstätigkeit, § 83 MinStG'}>
        {minor.count} von höchstens 6 Staaten, Sachanlagen außerhalb von {stateName(minor.home)} {whole(minor.outside)} von höchstens 50 Mio. €. {minor.ok && 'In den ersten fünf Jahren, längstens für Geschäftsjahre bis Ende 2028, beträgt die Steuer null.'}
      </Callout>}</>}
      {head && <HeadEditor data={data} busy={busy} onClose={() => setHead(false)} onSave={(d) => save(d, () => setHead(false))} />}
      {state && (
        <Editor start={state} title={state.country ? stateName(state.country) : 'Staat'} hint="Zahlen aus dem Länderbericht, die übrigen aus der Konzernrechnungslegung" busy={busy} onClose={() => setState(null)} onRemove={known && mayWrite ? () => keep(data.states.filter((x) => x.id !== state.id)) : undefined}
          onSave={mayWrite ? (s) => keep(known ? data.states.map((x) => (x.id === s.id ? s : x)) : [...data.states, s]) : undefined}>
          {(s, set) => <Fields>
            <State label="Staat" value={s.country} onChange={(country) => set({ country })} /><Cash label="Umsatzerlöse" value={s.revenue} onChange={(revenue) => set({ revenue })} /><Cash label="Gewinn oder Verlust vor Steuern" value={s.profit} onChange={(profit) => set({ profit })} />
            <Cash label="Ertragsteuern laut Abschluss" value={s.tax} onChange={(tax) => set({ tax })} hint="Laufend und latent, ohne unsichere Positionen" /><Cash label="Lohnkosten" value={s.payroll} onChange={(payroll) => set({ payroll })} /><Cash label="Materielle Vermögenswerte" value={s.assets} onChange={(assets) => set({ assets })} hint="Durchschnitt der Buchwerte" />
          </Fields>}
        </Editor>
      )}
    </>
  )
}

const HeadEditor = ({ data, busy, onSave, onClose }: { data: MinimumTax; busy: boolean; onSave: (d: MinimumTax) => void; onClose: () => void }) => (
  <Editor start={data} title="Gruppenträger" busy={busy} onSave={onSave} onClose={onClose}>
    {(d, set) => {
      const party = (key: 'head' | 'parent') => {
        const p = d[key]
        const own = (change: Partial<HeadParty>) => set({ [key]: { ...p, ...change } })
        return <Fields>
          <Text label="Name" value={p.name} onChange={(name) => own({ name })} /><State label="Staat" value={p.country} onChange={(country) => own({ country })} />
          <Text label="Straße" value={p.street} onChange={(street) => own({ street })} /><Text label="PLZ" value={p.zip} onChange={(zip) => own({ zip })} /><Text label="Ort" value={p.city} onChange={(city) => own({ city })} />
          <Text label="Steuernummer" value={p.taxNumber} onChange={(taxNumber) => own({ taxNumber })} /><Text label="Wirtschafts-ID oder ausländische Nummer" value={p.otherNumber} onChange={(otherNumber) => own({ otherNumber })} />
        </Fields>
      }
      return <>
        <Choice label="Warum diese Gesellschaft Gruppenträger ist" value={d.reason} onChange={(reason) => set({ reason })} options={headReasons} />
        <Group title="Gruppenträger">{party('head')}</Group>
        <Group title="Oberste Muttergesellschaft">{party('parent')}</Group>
        <Group title="Meldung">
          <Fields>
            <Choice label="Wer meldet" value={d.filer} onChange={(filer) => set({ filer })} options={{ self: 'Der Gruppenträger selbst', agent: 'Ein Bevollmächtigter' }} /><Field label="Gruppe seit"><DateInput value={d.since} onChange={(since) => since && set({ since })} /></Field>
            <Text label="Ansprechpartner" value={d.contact.name} onChange={(name) => set({ contact: { ...d.contact, name } })} /><Text label="Telefon" value={d.contact.phone} onChange={(phone) => set({ contact: { ...d.contact, phone } })} /><Text label="E-Mail" value={d.contact.email} onChange={(email) => set({ contact: { ...d.contact, email } })} />
          </Fields>
        </Group>
      </>
    }}
  </Editor>
)
