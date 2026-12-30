import { useState } from 'react'
import { AlertTriangle, ChevronDown, CircleX, FileText, Lightbulb, MoreHorizontal } from 'lucide-react'
import { useLocation, useParams, useSearchParams } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { requestOf } from '~/server/modules/taxes/forms/requests.ts'
import { returnStates } from '~/server/modules/taxes/states.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Card, confirm, Empty, Menu, Page, Spinner, Split, Tabs } from '../../kit/index.ts'
import { Annexes } from './Annexes.tsx'
import { Calculation } from './Calculation.tsx'
import { AssignDialog, Filing, type FilingDialog } from './Filing.tsx'
import { Interview } from './Interview.tsx'
import { Optimiser } from './Optimiser.tsx'
import { Papers } from './Papers.tsx'
import { Balance, StatusBadge, SumRow, useParam } from './shared.tsx'
import { type ReturnData, useEditor } from './useReturn.ts'

type View = 'angaben' | 'formulare' | 'berechnung' | 'optimierung' | 'unterlagen' | 'abgabe'

export default function ReturnPage() {
  const client = useClient()
  const { id } = useParams<{ id: string }>()
  const { data, error } = api.taxes.return.use({ clientId: client.id, id: Number(id) })
  if (error) return <Empty title={error.message} action={<Button href="/steuern">Zu den Steuererklärungen</Button>} />
  // While another return loads, the one before must not be edited.
  if (!data || data.id !== Number(id)) return <Spinner />
  return <Return key={data.id} data={data} />
}

function Return({ data }: { data: ReturnData }) {
  const client = useClient()
  const editor = useEditor(data)
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('steuern:write') && staff
  const [view, setView] = useParam<View>('ansicht', 'angaben')
  const [dialog, setDialog] = useState<FilingDialog>(null)
  const [assigning, setAssigning] = useState(false)
  const [, navigate] = useLocation()
  const status = api.taxes.setStatus.useMutation()
  const correct = api.taxes.correct.useMutation({ success: 'Berichtigte Erklärung begonnen' })
  const remove = api.taxes.remove.useMutation({ onSuccess: () => navigate('/steuern') })
  const done = data.status === 'filed' || data.status === 'assessed'
  const target = { clientId: client.id, id: data.id }
  const file = (name: string) => fileUrl(`taxes/${client.id}/${data.id}/${name}`)
  const request = requestOf(data.form)
  const plain = data.kind === 'other' && !request
  const missing = done ? 0 : data.papers.filter((p) => p.state === 'open' || p.state === 'asked').length
  const views: { value: View; label: string; count?: number }[] = data.kind === 'other'
    ? [{ value: 'angaben', label: 'Angaben' }, ...(request?.lines ? [{ value: 'formulare' as const, label: 'Formulare' }] : []), ...(staff ? [{ value: 'abgabe' as const, label: 'Abgabe' }] : [])]
    : [
        { value: 'angaben', label: 'Angaben' }, { value: 'formulare', label: 'Formulare' }, { value: 'berechnung', label: 'Berechnung' }, ...(data.kind === 'est' ? [{ value: 'optimierung' as const, label: 'Optimierung' }] : []),
        { value: 'unterlagen', label: 'Unterlagen', count: missing || undefined }, ...(staff ? [{ value: 'abgabe' as const, label: 'Abgabe' }] : []),
      ]
  const toFiling = (d: FilingDialog) => (setView('abgabe'), setDialog(d))
  const next = !mayWrite || done || plain ? null : request?.way === 'letter' && !data.log.some((l) => l.action === 'letter') ? { label: 'Brief schreiben', run: () => toFiling('letter') } : request?.way === 'letter' || data.status === 'client' || data.approval?.status === 'approved' ? { label: 'Als abgegeben eintragen', run: () => toFiling('filed') } : { label: 'Zur Freigabe senden', run: () => toFiling('approval') }
  const askRemove = async () => (await confirm({ title: `${data.name} löschen?`, text: 'Alle Angaben dieser Erklärung gehen verloren.', action: 'Löschen', danger: true })) && remove.mutate(target)
  return (
    <Page title={data.name} hint={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><StatusBadge status={data.status} approval={data.approval?.status} />{data.corrected && 'Berichtigt'}{done ? `Abgegeben am ${formatDate(data.filedAt?.slice(0, 10))}` : data.due && `Abgabe bis ${formatDate(data.due)}`}{editor.saving && <span className="text-faint">Speichert</span>}</span>}
      actions={
        <>
          {mayWrite && !done && <Menu trigger={(t) => <Button {...t}>Stand<ChevronDown size={14} /></Button>} items={(['open', 'requested', 'complete', 'working', 'review'] as const).filter((s) => s !== data.status).map((s) => ({ label: returnStates[s], onSelect: () => status.mutate({ ...target, status: s }) }))} />}
          <Menu trigger={(t) => <Button icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
            !plain && { label: request ? 'Angaben als PDF' : 'Erklärung als PDF', icon: FileText, href: file('return.pdf') },
            data.kind !== 'other' && { label: 'Berechnung als PDF', icon: FileText, href: file('calculation.pdf') },
            mayWrite && { label: 'Zuständigkeit und Notiz', onSelect: () => setAssigning(true) },
            mayWrite && done && { label: 'Berichtigen', onSelect: () => correct.mutate(target) },
            mayWrite && !done && !data.filedAt && { label: 'Löschen', danger: true, onSelect: () => void askRemove() },
          ]} />
          {data.assessmentId && <Button href={`/bescheide/${data.assessmentId}`}>Bescheid</Button>}
          {next && <Button look="primary" onClick={() => (editor.flush(), next.run())}>{next.label}</Button>}
        </>
      }>
      <Tabs value={view} onChange={(v) => (editor.flush(), setView(v))} items={views} />
      {view === 'abgabe' ? <Filing data={data} dialog={dialog} setDialog={setDialog} /> : view === 'unterlagen' ? <Papers data={data} /> : plain ? <Interview editor={editor} /> : (
        <Split side={<Side data={data} />}>
          {view === 'formulare' ? <Annexes editor={editor} /> : view === 'berechnung' ? <Calculation data={data} /> : view === 'optimierung' ? <Optimiser editor={editor} /> : <Interview editor={editor} />}
        </Split>
      )}
      {assigning && <AssignDialog data={data} onClose={() => setAssigning(false)} />}
    </Page>
  )
}

const icons = { wrong: [CircleX, 'text-bad'], check: [AlertTriangle, 'text-warn'], tip: [Lightbulb, 'text-accent'] } as const

/** The live result, and what deserves a second look. */
function Side({ data }: { data: ReturnData }) {
  const [, setParams] = useSearchParams()
  const show = (topic: string) => setParams((old) => (old.delete('ansicht'), old.set('thema', topic), old), { replace: true })
  const { outcome, previousOutcome } = data
  const request = requestOf(data.form)
  const before = (label: string) => previousOutcome?.headline.find((h) => h.label === label)?.amount
  const change = outcome?.total !== null && outcome?.total !== undefined && typeof previousOutcome?.total === 'number' ? outcome.total - previousOutcome.total : null
  return (
    <>
      {request && <Card title="So geht es zum Finanzamt"><p className="text-muted">{request.how}</p>{request.lines && <p className="mt-2 text-sm text-faint">{request.lines}</p>}</Card>}
      {(!request || outcome) && <Card title={request ? 'Schätzung' : outcome?.payable === null ? 'Festzustellen' : 'Ergebnis'}>
        {!outcome ? <p className="text-muted">Für {data.year} gibt es keine Berechnung.</p> : (
          <>
            {outcome.payable !== null && <div className="text-xl font-semibold tracking-tight mb-2"><Balance cents={outcome.payable} /></div>}
            {outcome.headline.map((h) => <SumRow key={h.label} label={<span title={before(h.label) === undefined ? undefined : `${previousOutcome!.year}: ${formatEuro(before(h.label)!)}`}>{h.label}</span>}>{formatEuro(h.amount)}</SumRow>)}
            {outcome.est && <SumRow label="Steuersatz im Schnitt, für den letzten Euro">{percent(outcome.est.averageRate)}, {percent(outcome.est.marginalRate)}</SumRow>}
            {change !== null && <p className="mt-2 pt-2 border-t border-line text-muted">{change === 0 ? `Gleiche Steuer wie ${previousOutcome!.year}.` : `${formatEuro(Math.abs(change))} ${change > 0 ? 'mehr' : 'weniger'} Steuer als ${previousOutcome!.year}.`}</p>}
          </>
        )}
      </Card>}
      {data.hints.length > 0 && (
        <Card title="Hinweise">
          <ul className="grid gap-2.5">
            {data.hints.map((h, i) => {
              const [Icon, tone] = icons[h.level]
              const body = <><Icon size={16} className={`${tone} shrink-0 mt-0.5`} /><span className="min-w-0">{h.text}</span></>
              return <li key={i}>{h.topic ? <button type="button" className="flex gap-2 text-left hover:underline decoration-line-strong underline-offset-2" onClick={() => show(h.topic!)}>{body}</button> : <span className="flex gap-2">{body}</span>}</li>
            })}
          </ul>
        </Card>
      )}
    </>
  )
}
const percent = (rate: number) => `${(rate * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`
