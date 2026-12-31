import { useState } from 'react'
import { BriefcaseBusiness, Plus, UsersRound } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { today } from '~/core/dates.ts'
import { formatMinutes } from '~/core/practice/schedule.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, Empty, Page, Spinner, Switch, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { ProjectExpenses } from './ProjectExpenses.tsx'
import { type Project } from './projectParts.tsx'
import { ProjectSheet } from './ProjectSheet.tsx'
import { Unbilled } from './Unbilled.tsx'
import { WorkersDialog } from './WorkersDialog.tsx'
import { WorkTimes } from './WorkTimes.tsx'

const tabs = ['zeiten', 'auslagen', 'projekte', 'abrechnen'] as const
type Tab = (typeof tabs)[number]

export default function Projects() {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const projects = api.invoicing.projects.use({ clientId: client.id })
  const due = api.invoicing.dueInstalments.use({ clientId: client.id, until: today() })
  const [params, setParams] = useSearchParams()
  const tab = tabs.find((t) => t === params.get('ansicht')) ?? 'zeiten'
  const choose = (value: Tab) => setParams(value === 'zeiten' ? {} : { ansicht: value })
  const [open, setOpen] = useState<Project | 'new' | null>(null)
  const [people, setPeople] = useState(false)
  if (!projects.data) return <Page title="Projekte und Zeiten"><Spinner /></Page>
  const sheet = open && <ProjectSheet project={open === 'new' ? null : open} onClose={() => setOpen(null)} />
  if (projects.data.length === 0) return (
    <Page title="Projekte und Zeiten">
      <Card><Empty icon={BriefcaseBusiness} title="Noch kein Projekt" action={mayWrite && <Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Erstes Projekt anlegen</Button>}>Ein Projekt gehört zu einem Kunden. Sie erfassen darauf Stunden und Auslagen und machen daraus in einem Schritt eine Rechnung.</Empty></Card>
      {sheet}
    </Page>
  )
  const waiting = projects.data.filter((p) => p.openMinutes > 0).length + (due.data?.length ?? 0)
  return (
    <Page title="Projekte und Zeiten" actions={mayWrite && tab === 'projekte' && <><Button icon={UsersRound} onClick={() => setPeople(true)}>Personen und Sätze</Button><Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Neues Projekt</Button></>}>
      <Tabs value={tab} onChange={choose} items={[{ value: 'zeiten', label: 'Zeiten' }, { value: 'auslagen', label: 'Auslagen' }, { value: 'projekte', label: 'Projekte' }, { value: 'abrechnen', label: 'Abrechnen', count: waiting || undefined }]} />
      {tab === 'zeiten' && <WorkTimes projects={projects.data} />}
      {tab === 'auslagen' && <ProjectExpenses projects={projects.data} />}
      {tab === 'projekte' && <ProjectList projects={projects.data} onOpen={setOpen} />}
      {tab === 'abrechnen' && <Unbilled />}
      {sheet}
      {people && <WorkersDialog onClose={() => setPeople(false)} />}
    </Page>
  )
}

function ProjectList({ projects, onOpen }: { projects: Project[]; onOpen: (p: Project) => void }) {
  const [closed, setClosed] = useState(false)
  const rows = projects.filter((p) => closed || !p.closed)
  return (
    <>
      {projects.some((p) => p.closed) && <Toolbar><Switch label="Auch abgeschlossene" checked={closed} onChange={setClosed} /></Toolbar>}
      <Card flush>
        <Table rows={rows} rowKey={(p) => p.id} onRow={onOpen} empty={<Empty title="Alle Projekte sind abgeschlossen">Mit „Neues Projekt“ geht es weiter.</Empty>} columns={[
          { key: 'name', label: 'Projekt', render: (p) => <>{p.name}{Boolean(p.closed) && <span className="ml-2"><Badge>abgeschlossen</Badge></span>}<span className="block md:hidden text-sm text-muted">{p.customer}</span></> },
          { key: 'customer', label: 'Kunde', wide: true },
          { key: 'minutes', label: 'Stunden', type: 'number', width: 100, render: (p) => formatMinutes(p.minutes) },
          { key: 'used', label: 'Budget', width: 270, wide: true, value: (p) => share(p) ?? -1, render: (p) => <Budget project={p} /> },
          { key: 'billed', label: 'Abgerechnet', type: 'money', width: 130, wide: true },
          { key: 'open', label: 'Offen', type: 'money', width: 120, value: (p) => p.value - p.billed },
        ]} />
      </Card>
    </>
  )
}

/** Used part of the budget, of the tighter of the two. */
const share = (p: Project): number | null => {
  const parts = [p.budgetMinutes && p.minutes / p.budgetMinutes, p.budget && p.value / p.budget, p.price && p.effort / p.price].filter((x): x is number => typeof x === 'number')
  return parts.length ? Math.max(...parts) : null
}
function Budget({ project: p }: { project: Project }) {
  const used = share(p)
  if (used === null) return null
  const byTime = Boolean(p.budgetMinutes) && p.minutes / p.budgetMinutes! === used
  const byPrice = Boolean(p.price) && p.effort / p.price! === used
  return <>{byPrice ? `${formatEuro(p.effort)} Aufwand, Festpreis ${formatEuro(p.price!)}` : byTime ? `${formatMinutes(p.minutes)} von ${formatMinutes(p.budgetMinutes!)}` : `${formatEuro(p.value)} von ${formatEuro(p.budget!)}`}{used > 1 ? <span className="ml-2"><Badge tone="bad">überschritten</Badge></span> : used >= 0.8 && <span className="ml-2"><Badge tone="warn">{Math.floor(used * 100)} %</Badge></span>}</>
}
