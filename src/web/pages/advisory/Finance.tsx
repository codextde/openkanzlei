import { useSearchParams } from 'wouter'
import { Tabs } from '../../kit/index.ts'
import { Crisis } from './Crisis.tsx'
import { Investment } from './Investment.tsx'
import { Lease } from './Lease.tsx'
import { Loans } from './Loans.tsx'
import { RatingView } from './Rating.tsx'
import { CasePage } from './shared.tsx'
import { Subsidies } from './Subsidies.tsx'

const views = { kredit: 'Kredite', leasing: 'Leasing oder Kauf', investition: 'Investition', rating: 'Bankgespräch', foerderung: 'Förderung', krise: 'Krisencheck' }
type View = keyof typeof views

export default function Finance() {
  const [params, setParams] = useSearchParams()
  const view = (Object.keys(views) as View[]).find((v) => v === params.get('ansicht')) ?? 'kredit'
  const tabs = <Tabs value={view} onChange={(v) => setParams({ ansicht: v }, { replace: true })} items={(Object.keys(views) as View[]).map((v) => ({ value: v, label: views[v] }))} />
  const title = 'Finanzierung'
  if (view === 'foerderung') return <Subsidies title={title} tabs={tabs} />
  if (view === 'rating') return <RatingView title={title} tabs={tabs} />
  if (view === 'leasing') return <CasePage key={view} kind="lease" title={title} tabs={tabs} intro="Bar kaufen, finanzieren oder leasen: Kosten nach Steuern, auf heute gerechnet.">{(e) => <Lease {...e} />}</CasePage>
  if (view === 'investition') return <CasePage key={view} kind="investment" title={title} tabs={tabs} intro="Lohnt sich die Anschaffung? Kapitalwert, interner Zinsfuß und Amortisation aus den erwarteten Überschüssen.">{(e) => <Investment {...e} />}</CasePage>
  if (view === 'krise') return <CasePage key={view} kind="crisis" title={title} tabs={tabs} intro="Zahlungsfähigkeit am Stichtag und in drei Wochen, Planung für 13 Wochen und 24 Monate, Überschuldung. Die ersten Zahlen kommen aus den Büchern.">{(e) => <Crisis {...e} />}</CasePage>
  return <CasePage key={view} kind="loans" title={title} tabs={tabs} intro="Angebote mit Raten, tilgungsfreier Zeit, Abschlag und Zuschuss auf einen Nenner gebracht: den Effektivzins.">{(e) => <Loans {...e} />}</CasePage>
}
