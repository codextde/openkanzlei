import { type ReactNode, useState } from 'react'
import { useSearchParams } from 'wouter'
import { FileText, ScanSearch, SlidersHorizontal } from 'lucide-react'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Callout, Card, Empty, Page, Select, Spinner, Tabs } from '../../kit/index.ts'
import { CourseTab } from './CourseTab.tsx'
import { DigitsTab } from './DigitsTab.tsx'
import { FindingsTab } from './FindingsTab.tsx'
import { LimitsDialog } from './LimitsDialog.tsx'
import { count } from './shared.tsx'
import { SourceAnalysis } from './SourceAnalysis.tsx'
import { StructureTab } from './StructureTab.tsx'
import { TillTab } from './TillTab.tsx'

type Tab = 'findings' | 'digits' | 'course' | 'structure' | 'till'
const when = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin' })

export default function AnalysisPage() {
  const client = useClient()
  const [params, setParams] = useSearchParams()
  const sources = api.audit.sources.use({ clientId: client.id }).data ?? []
  const source = sources.find((s) => s.id === Number(params.get('daten')))
  const picker = sources.length > 0 && <div className="w-64"><Select aria-label="Daten" value={source ? String(source.id) : 'books'} onChange={(v) => setParams(v === 'books' ? {} : { daten: v })} options={[{ value: 'books', label: 'Diese Buchführung' }, ...sources.map((s) => ({ value: String(s.id), label: `${s.supplier || s.name}, ${s.start.slice(0, 4)}` }))]} /></div>
  return source ? <SourceAnalysis key={source.id} source={source} picker={picker} onGone={() => setParams({})} /> : <BookAnalysis picker={picker} />
}

function BookAnalysis({ picker }: { picker: ReactNode }) {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('beratung:write')
  const input = { clientId: client.id, fiscalYearId: year.id }
  const { data, error } = api.audit.analysis.use(input, { keepPrevious: false })
  const [tab, setTab] = useState<Tab>('findings')
  const [limits, setLimits] = useState(false)
  const run = api.audit.runAnalysis.useMutation({ success: (r) => (r.fresh ? `${count(r.fresh, 'neue Auffälligkeit', 'neue Auffälligkeiten')}` : 'Keine neuen Auffälligkeiten') })
  const start = mayWrite && <Button look="primary" icon={ScanSearch} busy={run.isPending} onClick={() => run.mutate(input)}>Auswerten</Button>
  const open = data?.run ? data.findings.filter((f) => f.status === 'open' && !f.gone).length : undefined
  return (
    <Page title="Datenanalyse" hint={data?.run ? `Wirtschaftsjahr ${year.name}, ausgewertet am ${when.format(new Date(data.run.at))}: ${count(data.run.entries, 'Buchung', 'Buchungen')}` : `Wirtschaftsjahr ${year.name}`}
      actions={<>{picker}{mayWrite && <Button icon={SlidersHorizontal} onClick={() => setLimits(true)}>Grenzwerte</Button>}{data?.run && <Button icon={FileText} href={fileUrl(`audit/${client.id}/analysis/${year.id}`)}>Bericht</Button>}{data?.run && start}</>}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'findings', label: 'Auffälligkeiten', count: open }, { value: 'digits', label: 'Ziffern' }, { value: 'course', label: 'Zeitreihe' }, { value: 'structure', label: 'Struktur und Richtsätze' }, { value: 'till', label: 'Kasse' }]} />
      {data?.run?.stale && tab === 'findings' && <Callout tone="warn">Seit der letzten Auswertung wurde gebucht. Status und Vermerke bleiben beim erneuten Auswerten erhalten.</Callout>}
      {tab === 'digits' ? <DigitsTab /> : tab === 'course' ? <CourseTab /> : tab === 'structure' ? <StructureTab /> : tab === 'till' ? <TillTab /> : error ? <Callout tone="bad">{error.message}</Callout> : !data ? <Spinner /> : data.run ? <FindingsTab data={data} /> : (
        <Card><Empty icon={ScanSearch} title="Noch nicht ausgewertet" action={start}>Die Auswertung sucht nach doppelten Rechnungen, Lücken im Nummernkreis, Kassentagen im Minus und vielen weiteren Mustern, bei geladenen Kassendaten auch in jedem einzelnen Kassenbeleg. Gebucht wird dabei nichts.</Empty></Card>
      )}
      {limits && <LimitsDialog onClose={() => setLimits(false)} />}
    </Page>
  )
}
