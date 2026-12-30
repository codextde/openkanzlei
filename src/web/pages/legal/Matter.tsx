import { Archive, ArchiveRestore, ChevronDown, Pause, PenLine, Play, UserRound } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useLocation, useParams } from 'wouter'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Menu, Page, Spinner, Tabs } from '../../kit/index.ts'
import { formatDate } from '~/core/dates.ts'
import { MatterAssistant } from '../assistant/MatterAssistant.tsx'
import { useParam } from '../practice/parts.tsx'
import { MatterAccount } from './MatterAccount.tsx'
import { MatterClaims } from './MatterClaims.tsx'
import { MatterDates } from './MatterDates.tsx'
import { EditMatter } from './MatterEdit.tsx'
import { MatterFees } from './MatterFees.tsx'
import { MatterOverview } from './MatterOverview.tsx'
import { MatterPapers } from './MatterPapers.tsx'

export type MatterData = Out<'legal', 'matter'>
export interface TabProps {
  matter: MatterData
  mayWrite: boolean
}
const tabs = { uebersicht: 'Übersicht', fristen: 'Fristen und Termine', dokumente: 'Dokumente und Schreiben', gebuehren: 'Gebühren und Zeiten', geld: 'Aktenkonto', forderungen: 'Forderungen', assistent: 'Assistent' } as const
type Tab = keyof typeof tabs

export default function MatterPage() {
  const id = Number(useParams<{ id: string }>().id)
  const [, navigate] = useLocation()
  const right = useCan('kanzlei:write')
  const [param, setParam] = useParam('bereich')
  const [editing, setEditing] = useState(false)
  const { data: matter, error } = api.legal.matter.use(id ? { id } : false, { keepPrevious: false })
  const status = api.legal.setMatterStatus.useMutation({ success: (_, i) => (i.status === 'closed' ? 'Akte abgelegt' : i.status === 'waiting' ? 'Akte ruht' : 'Akte ist offen') })
  if (error || !id) return <Page title="Akte"><Card><Empty title={error?.message ?? 'Diese Akte gibt es nicht.'} action={<Button href="/akten">Alle Akten</Button>} /></Card></Page>
  if (!matter) return <Spinner />
  const tab: Tab = param && param in tabs ? (param as Tab) : 'uebersicht'
  const closed = matter.status === 'closed'
  const props: TabProps = { matter, mayWrite: right && !closed }
  const open = matter.deadlines.filter((d) => d.status === 'open' || d.status === 'check').length
  const counts: Partial<Record<Tab, number>> = { fristen: open + matter.hearings.filter((h) => h.state === 'planned').length, dokumente: matter.documents.length, forderungen: matter.claims.length }
  const views: Record<Tab, ReactNode> = { uebersicht: <MatterOverview {...props} onEdit={() => setEditing(true)} />, fristen: <MatterDates {...props} />, dokumente: <MatterPapers {...props} />, gebuehren: <MatterFees {...props} />, geld: <MatterAccount {...props} />, forderungen: <MatterClaims {...props} />, assistent: <MatterAssistant {...props} /> }
  const close = async () => (await confirm({ title: `Akte ${matter.number} ablegen?`, text: 'Sie bleibt sechs Jahre zum Jahresende erhalten (§ 50 BRAO) und lässt sich wieder öffnen.', action: 'Ablegen' })) && status.mutate({ id, status: 'closed' })
  return (
    <Page
      title={<span className="inline-flex flex-wrap items-center gap-x-2.5"><span className="text-muted font-normal">{matter.number}</span>{matter.title}{matter.status !== 'open' && <Badge>{closed ? 'Abgelegt' : 'Ruht'}</Badge>}</span>}
      hint={<>{matter.clientName}{matter.opponent && ` gegen ${matter.opponent}`}</>}
      actions={
        <Menu
          trigger={(p) => <Button {...p} icon={ChevronDown}>Mehr</Button>}
          items={[
            props.mayWrite && { label: 'Bearbeiten', icon: PenLine, onSelect: () => setEditing(true) }, { label: 'Zum Mandanten', icon: UserRound, onSelect: () => navigate(`/m/${matter.clientId}`) },
            props.mayWrite && (matter.status === 'waiting' ? { label: 'Weiterführen', icon: Play, onSelect: () => status.mutate({ id, status: 'open' }) } : { label: 'Ruhen lassen', icon: Pause, onSelect: () => status.mutate({ id, status: 'waiting' }) }),
            right && (closed ? { label: 'Wieder öffnen', icon: ArchiveRestore, onSelect: () => status.mutate({ id, status: 'open' }) } : { label: 'Ablegen', icon: Archive, onSelect: () => void close() }),
          ]}
        />
      }
    >
      {closed && <Callout title={`Abgelegt am ${formatDate(matter.closed)}`}>Aufbewahren bis {formatDate(matter.keepUntil)}. Zum Bearbeiten bitte wieder öffnen.</Callout>}
      <Tabs value={tab} onChange={(t) => setParam(t === 'uebersicht' ? null : t)} items={(Object.keys(tabs) as Tab[]).map((t) => ({ value: t, label: tabs[t], count: counts[t] || undefined }))} />
      {views[tab]}
      {editing && <EditMatter matter={matter} onClose={() => setEditing(false)} />}
    </Page>
  )
}
