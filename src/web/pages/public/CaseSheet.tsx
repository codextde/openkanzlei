import { CalendarClock, ChevronDown, Landmark } from 'lucide-react'
import { useState } from 'react'
import { addDays, addMonths, formatDate } from '~/core/dates.ts'
import { allocate, formatEuro } from '~/core/money.ts'
import { formatReference } from '~/core/public/reference.ts'
import { api, documentUrl } from '../../api.ts'
import { Button, Callout, Card, DateInput, Field, Fields, Menu, NumberInput, Sheet, Stat, Stats, TextInput } from '../../kit/index.ts'
import { Disclosures, SummonDialog } from './Disclosures.tsx'
import { type Case, planBadge } from './Enforcement.tsx'
import { Errands } from './Errands.tsx'
import { Goods } from './Goods.tsx'
import { ItemsTable } from './Items.tsx'
import { LandCaseDialog, LandCases } from './LandCases.tsx'
import { MortgageDialog, Mortgages } from './Mortgages.tsx'
import { SendRequestDialog } from './Requests.tsx'
import { SeizeDialog, Seizures } from './Seizures.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

/** One case: what is owed, what was done, what can be done next. */
export function CaseSheet({ scope, found, may, onClose }: { scope: TownScope; found: Case; may: boolean; onClose: () => void }) {
  const { clientId, day, info } = scope
  const { data } = api.public.account.use({ clientId, reference: found.reference })
  const [asking, setAsking] = useState<'seize' | 'plan' | 'end' | 'request' | 'disclose' | 'land' | 'court' | null>(null)
  const { plan, sums } = found
  const agreed = plan !== null && (plan.state === 'running' || plan.state === 'late')
  const act = may && !found.civil && sums.total > 0 && !agreed && info.enforcementLaw !== ''
  const close = () => setAsking(null)
  return (
    <Sheet
      open size="lg" title={found.name} hint={`Kassenzeichen ${formatReference(found.reference)}${found.office ? `, für ${found.office}` : ''}`} onClose={onClose}
      footer={may && sums.total > 0 && <div className="flex flex-wrap justify-end gap-2">
        {act && <Menu trigger={(props) => <Button icon={ChevronDown} {...props}>Weitere Maßnahmen</Button>} items={[
          info.further.disclose && { label: 'Vermögensauskunft verlangen', onSelect: () => setAsking('disclose') }, info.further.land && { label: 'Hypothek eintragen lassen', onSelect: () => setAsking('land') }, info.further.land && { label: 'Grundstück versteigern oder verwalten lassen', onSelect: () => setAsking('court') }, !found.office && { label: 'Andere Behörde ersuchen', onSelect: () => setAsking('request') },
        ]} />}
        {!plan && <Button icon={CalendarClock} onClick={() => setAsking('plan')}>Raten vereinbaren</Button>}
        {act && <Button look="primary" icon={Landmark} onClick={() => setAsking('seize')}>Forderung pfänden</Button>}
      </div>}
    >
      <div className="flex flex-col gap-4">
        <Stats><Stat label="Hauptforderung" value={formatEuro(sums.main)} /><Stat label="Zinsen und Zuschläge" value={formatEuro(sums.interest + sums.penalty)} /><Stat label="Kosten" value={formatEuro(sums.cost)} /><Stat label="Offen" value={formatEuro(sums.total)} /></Stats>
        {found.civil && <Callout tone="warn" title="Forderung des Privatrechts">Sie braucht einen Titel des Gerichts, zum Beispiel einen Vollstreckungsbescheid. Eine eigene Pfändung der Gemeinde ist hier nicht möglich.</Callout>}
        {plan && (
          <Callout title="Ratenzahlung" actions={<>{plan.documentId && <Button size="sm" href={documentUrl(clientId, plan.documentId)}>Schreiben</Button>}{may && plan.state !== 'done' && <Button size="sm" onClick={() => setAsking('end')}>Beenden</Button>}</>}>
            <span className="flex flex-col gap-1"><span>{planBadge(plan)}</span><span>{plan.rates.length === 1 ? `Alles am ${formatDate(plan.rates[0]!.date)}` : `${plan.rates.length} Raten bis ${formatDate(plan.rates.at(-1)!.date)}`}, gezahlt {formatEuro(plan.paid)}{plan.behind > 0 ? `, im Rückstand ${formatEuro(plan.behind)}` : ''}.</span></span>
          </Callout>
        )}
        <Card title="Posten" flush><ItemsTable items={data?.items.filter((i) => i.open !== 0)} empty="Auf diesem Kassenzeichen ist nichts offen." /></Card>
        <Seizures scope={scope} may={may} reference={found.reference} />
        <Errands scope={scope} may={may} reference={found.reference} />
        <Goods scope={scope} may={may} reference={found.reference} />
        <Disclosures scope={scope} may={may} reference={found.reference} />
        <Mortgages scope={scope} may={may} reference={found.reference} />
        <LandCases scope={scope} may={may} reference={found.reference} />
      </div>
      {asking === 'seize' && <SeizeDialog scope={scope} found={found} onClose={close} />}
      {asking === 'plan' && <PlanDialog scope={scope} found={found} onClose={close} />}
      {asking === 'end' && plan && <EndDialog clientId={clientId} day={day} id={plan.id} onClose={close} />}
      {asking === 'disclose' && <SummonDialog scope={scope} found={found} onClose={close} />}
      {asking === 'land' && <MortgageDialog scope={scope} found={found} onClose={close} />}
      {asking === 'court' && <LandCaseDialog scope={scope} found={found} onClose={close} />}
      {asking === 'request' && <SendRequestDialog scope={scope} found={found} onClose={close} />}
    </Sheet>
  )
}

function PlanDialog({ scope: { clientId, day }, found, onClose }: { scope: TownScope; found: Case; onClose: () => void }) {
  const { data: numbers } = api.public.caseNumbers.use({ clientId, reference: found.reference, date: day })
  const [first, setFirst] = useState<string | null>(addMonths(day, 1))
  const [wanted, setWanted] = useState<number | null>(6)
  const save = api.public.savePlan.useMutation({ success: 'Ratenzahlung vereinbart, das Schreiben liegt bereit', onSuccess: onClose })
  const total = (numbers?.open ?? 0) + (numbers?.planFee ?? 0)
  const count = Math.max(1, Math.min(60, wanted ?? 1))
  const rates = first && total ? allocate(total, Array<number>(count).fill(1)).map((amount, k) => ({ date: addMonths(first, k), amount })) : []
  return (
    <FormDialog title="Raten vereinbaren" hint={`${found.name}, ${formatEuro(numbers?.open ?? found.sums.total)} offen`} action="Vereinbaren" busy={save.isPending} disabled={!rates.length} onClose={onClose} onSubmit={() => save.mutate({ clientId, reference: found.reference, date: day, rates })}>
      <Fields><Field label="Raten im Monatsabstand"><NumberInput digits={0} min={1} max={60} value={wanted} onChange={setWanted} /></Field><Field label="Erste Rate am"><DateInput min={addDays(day, 1)} value={first} onChange={setFirst} /></Field></Fields>
      {rates.length > 0 && <Callout>{rates.length === 1 ? `${formatEuro(total)} am ${formatDate(rates[0]!.date)}.` : `${rates.length} Raten zu ${formatEuro(rates[0]!.amount)}, die letzte am ${formatDate(rates.at(-1)!.date)}.`}{numbers!.planFee > 0 ? ` Darin sind ${formatEuro(numbers!.planFee)} Gebühr für die Vereinbarung.` : ''} Solange gezahlt wird, vollstrecken Sie nicht.</Callout>}
    </FormDialog>
  )
}

function EndDialog({ clientId, day, id, onClose }: { clientId: number; day: string; id: number; onClose: () => void }) {
  const [reason, setReason] = useState('')
  const end = api.public.endPlan.useMutation({ success: 'Ratenzahlung beendet', onSuccess: onClose })
  return (
    <FormDialog size="sm" title="Ratenzahlung beenden" action="Beenden" busy={end.isPending} disabled={reason.trim().length < 3} onClose={onClose} onSubmit={() => end.mutate({ clientId, id, date: day, reason })}>
      <Field label="Grund" hint="Danach dürfen Sie wieder pfänden."><TextInput value={reason} onChange={setReason} /></Field>
    </FormDialog>
  )
}
