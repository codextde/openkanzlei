import { ChevronDown, Footprints, Gavel } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Menu, Table } from '../../kit/index.ts'
import { OrderArrestDialog } from './ArrestDialogs.tsx'
import { Arrests } from './Arrests.tsx'
import { CaseSheet } from './CaseSheet.tsx'
import { Disclosures } from './Disclosures.tsx'
import { Errands, SendDialog } from './Errands.tsx'
import { Goods } from './Goods.tsx'
import { LandCaseDialog, LandCases } from './LandCases.tsx'
import { Mortgages } from './Mortgages.tsx'
import { Requests } from './Requests.tsx'
import { Seizures } from './Seizures.tsx'
import { CashOnly, hasRole, Reference, type TownScope } from './shared.tsx'

export type Case = Out<'public', 'enforcementCases'>[number]
export const planBadge = (plan: NonNullable<Case['plan']>) =>
  plan.state === 'running' ? <Badge tone="good">Raten laufen</Badge> : plan.state === 'late' ? <Badge tone="warn">Rate überfällig</Badge> : plan.state === 'broken' ? <Badge tone="bad">Raten hinfällig</Badge> : <Badge tone="good">Raten gezahlt</Badge>
function State({ c }: { c: Case }) {
  if (c.plan && c.plan.state !== 'done') return planBadge(c.plan)
  if (!c.sums.total) return <Badge tone="good">Gezahlt</Badge>
  if (c.civil) return <Badge>Titel nötig</Badge>
  if (c.seizures || c.goods) return <Badge tone="accent">Gepfändet</Badge>
  if (c.mortgages) return <Badge tone="accent">Hypothek eingetragen</Badge>
  if (c.summoned) return <Badge tone="accent">Vermögensauskunft</Badge>
  return c.errands ? <Badge tone="accent">Im Außendienst</Badge> : <Badge tone="warn">Offen</Badge>
}

/** What the enforcement office works on. */
export function Enforcement(scope: TownScope) {
  const { clientId, day, info } = scope
  const { data: cases } = api.public.enforcementCases.use({ clientId, date: day })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [shown, setShown] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [asking, setAsking] = useState<'arrest' | 'claim' | null>(null)
  const may = useCan('bank:write') && hasRole(info, 'cash')
  const current = cases?.find((c) => c.reference === shown)
  return (
    <>
      <CashOnly info={info} />
      {!info.enforcementLaw && <Callout tone="warn" title={`Das Vollstreckungsrecht von ${info.stateName} ist nicht im Programm`}>Bitte tragen Sie unter Gemeinde, Einstellungen die Rechtsgrundlage und Ihre Gebühren ein. Vorher lässt sich nicht pfänden.</Callout>}
      <Card title={`Fälle am ${formatDate(day)}`} flush actions={may && <>
        {(info.further.arrest || info.further.land) && <Menu trigger={(props) => <Button size="sm" icon={ChevronDown} {...props}>Weitere Schritte</Button>} items={[info.further.arrest && { label: 'Arrest anordnen', onSelect: () => setAsking('arrest') }, info.further.land && { label: 'Zur Zwangsversteigerung anmelden', onSelect: () => setAsking('claim') }]} />}
        <Button size="sm" look="primary" icon={Footprints} disabled={!selected.size} onClick={() => setSending(true)}>Außendienst beauftragen</Button>
      </>}>
        <Table<Case>
          rows={cases} rowKey={(c) => c.reference} onRow={(c) => setShown(c.reference)} height={420} selection={may ? { selected, onChange: setSelected, disabled: (c) => c.civil || !c.sums.total || c.errands > 0 } : undefined}
          columns={[
            { key: 'name', label: 'Person', render: (c) => <span className="block py-1">{c.name}<span className="block text-sm text-muted">{c.office ? `Für ${c.office}, seit ` : 'Seit '}{formatDate(c.since)}</span></span> },
            { key: 'reference', label: 'Kassenzeichen', wide: true, render: (c) => <Reference nr={c.reference} /> }, { key: 'main', label: 'Hauptforderung', type: 'money', wide: true, value: (c) => c.sums.main }, { key: 'extra', label: 'Zuschläge und Kosten', type: 'money', wide: true, value: (c) => c.sums.total - c.sums.main },
            { key: 'total', label: 'Offen', type: 'money', value: (c) => c.sums.total }, { key: 'state', label: 'Stand', sortable: false, render: (c) => <State c={c} /> },
          ]}
          empty={<Empty icon={Gavel} title="Keine Fälle">Hier stehen Forderungen, die Sie unter Mahnung und Übergabe an die Vollstreckung gegeben haben, und Ersuchen anderer Behörden.</Empty>}
        />
      </Card>
      <Seizures scope={scope} may={may} />
      <Errands scope={scope} may={may} />
      <Goods scope={scope} may={may} />
      <Disclosures scope={scope} may={may} />
      <Mortgages scope={scope} may={may} />
      <LandCases scope={scope} may={may} />
      <Arrests scope={scope} may={may} />
      <Requests scope={scope} may={may} />
      {current && <CaseSheet scope={scope} found={current} may={may} onClose={() => setShown(null)} />}
      {asking === 'arrest' && <OrderArrestDialog scope={scope} onClose={() => setAsking(null)} />}
      {asking === 'claim' && <LandCaseDialog scope={scope} onClose={() => setAsking(null)} />}
      {sending && <SendDialog scope={scope} references={[...selected].map(String)} onClose={() => { setSending(false); setSelected(new Set()) }} />}
    </>
  )
}
