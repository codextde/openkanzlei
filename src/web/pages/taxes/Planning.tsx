import { useState } from 'react'
import { formatMonth, monthNames, today, year } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { openStatus, taxNames } from '~/server/modules/taxes/states.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Chart, cx, Empty, Page, Segmented, Spinner, Tabs, toast } from '../../kit/index.ts'
import { PrepaymentDialog } from './AccountDialogs.tsx'
import { LetterEditor } from './Assessment.tsx'
import { Preview } from './Preview.tsx'
import { SumRow, useParam } from './shared.tsx'
import { Variants } from './Variants.tsx'

type Plan = Out<'taxes', 'plan'>['plans'][number]
type Method = 'lastYear' | 'average'

export default function Planning() {
  const [view, setView] = useParam<'vorauszahlungen' | 'jahre' | 'vergleich'>('ansicht', 'vorauszahlungen')
  const { data: list } = api.taxes.returns.use({ clientId: useClient().id })
  const taxesIncome = view === 'jahre' || list?.kinds.includes('est')
  return (
    <Page title="Steuerplanung">
      <Tabs value={view} onChange={setView} items={[{ value: 'vorauszahlungen', label: 'Vorauszahlungen' }, ...(taxesIncome ? [{ value: 'jahre' as const, label: 'Nächste drei Jahre' }] : []), { value: 'vergleich', label: 'Steuerbelastung vergleichen' }]} />
      {view === 'vergleich' ? <Variants /> : view === 'jahre' ? <Preview /> : <Prepayments />}
    </Page>
  )
}

function Prepayments() {
  const client = useClient()
  const thisYear = year(today())
  const [inYear, setYear] = useState(String(thisYear))
  const [method, setMethod] = useState<Method>('lastYear')
  const { data } = api.taxes.plan.use({ clientId: client.id, year: Number(inYear), method })
  if (!data) return <Spinner label="Rechnet hoch" />
  const f = data.forecast
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Jahr" value={inYear} onChange={setYear} items={[String(thisYear), String(thisYear + 1)].map((y) => ({ value: y, label: y }))} />
        {f && f.method !== 'year' && <Segmented label="Rest des Jahres" value={method} onChange={setMethod} items={[{ value: 'lastYear', label: 'Rest wie im Vorjahr' }, { value: 'average', label: 'Rest wie im Schnitt' }]} />}
      </div>
      {f && (
        <Card title={`Ergebnis ${f.year} vor Steuern: ${formatEuro(f.total)}`}>
          <p className="text-muted mb-3">
            {f.method === 'year' ? 'Das Jahr ist vollständig gebucht.' : `Gebucht bis ${formatMonth(f.until)}: ${formatEuro(f.soFar)}. Für den Rest rechnet das Programm mit ${formatEuro(f.rest)}, ${f.method === 'lastYear' ? 'wie in denselben Monaten des Vorjahres' : 'wie im Durchschnitt der gebuchten Monate'}.`}
            {f.year !== Number(inYear) && ` Für ${inYear} ist noch nichts gebucht, deshalb gilt das Ergebnis von ${f.year}.`}
          </p>
          <Chart height={180} labels={f.months.map((m) => monthNames[Number(m.slice(5)) - 1]!.slice(0, 3))} series={[{ label: 'Gebucht', values: f.booked }, { label: 'Erwartet', values: f.expected }, ...(f.lastYear.some((v) => v) ? [{ label: 'Vorjahr', values: f.lastYear }] : [])]} />
        </Card>
      )}
      {data.plans.length === 0 && <Card><Empty title="Noch keine Zahlen">Für die Planung braucht es eine Buchführung oder die Steuererklärung des Vorjahres.</Empty></Card>}
      <div className="grid gap-4 lg:grid-cols-2 items-start">{data.plans.map((p) => <PlanCard key={p.tax} plan={p} inYear={Number(inYear)} method={method} />)}</div>
    </>
  )
}

const advice = { lower: ['Herabsetzen', 'warn'], raise: ['Zu niedrig', 'warn'], fits: ['Passt', 'good'], late: ['Termine vorbei', 'plain'] } as const
const total = (a: { main: number; soli: number; church: number }) => a.main + a.soli + a.church

function PlanCard({ plan: p, inYear, method }: { plan: Plan; inYear: number; method: Method }) {
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const [dialog, setDialog] = useState<'letter' | 'set' | null>(null)
  const open = p.quarters.some((q) => !q.fixed)
  return (
    <Card title={taxNames[p.tax]} actions={<Badge tone={advice[p.advice][1]}>{advice[p.advice][0]}</Badge>}>
      {p.question && <Callout tone="warn" title="Steuerpflicht offen">{p.question.replace(openStatus, '')}</Callout>}
      <p className="text-muted mb-2">{p.text}</p>
      {p.basis.map(([label, amount]) => <SumRow key={label} label={label}>{formatEuro(amount)}</SumRow>)}
      <SumRow strong label={`Erwartet ${inYear}`}>{formatEuro(total(p.expected))}</SumRow>
      <SumRow label="Festgesetzte Vorauszahlungen">{formatEuro(total(p.set))}</SumRow>
      <SumRow strong label={p.difference < 0 ? 'Zu viel festgesetzt' : 'Noch nicht gedeckt'}>{formatEuro(Math.abs(p.difference))}</SumRow>
      <table className="grid-table mt-3">
        <thead><tr><th>Termin</th><th className="text-right!">Festgesetzt</th><th className="text-right!">Vorschlag</th></tr></thead>
        <tbody>
          {p.quarters.map((q, i) => (
            <tr key={q.quarter} className={cx(q.fixed && 'text-muted')}>
              <td>{q.quarter}. Quartal</td>
              <td className="text-right tabular-nums">{formatEuro(total(q))}</td>
              <td className="text-right tabular-nums">{q.fixed ? 'vorbei' : formatEuro(total(p.proposal[i]!))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {mayWrite && p.advice !== 'fits' && (
        <div className="flex flex-wrap gap-2 mt-3">
          <Button size="sm" onClick={() => setDialog('letter')}>Antrag schreiben</Button>
          {open && <Button size="sm" onClick={() => setDialog('set')}>Vorschlag ins Steuerkonto</Button>}
        </div>
      )}
      {dialog === 'letter' && <PlanLetter tax={p.tax} inYear={inYear} method={method} onClose={() => setDialog(null)} />}
      {dialog === 'set' && <PrepaymentDialog initialYear={inYear} tax={p.tax} proposal={p.shared ? undefined : p.proposal.map(({ fixed: _, ...q }) => q)} onClose={() => setDialog(null)} />}
    </Card>
  )
}

function PlanLetter({ tax, inYear, method, onClose }: { tax: Plan['tax']; inYear: number; method: Method; onClose: () => void }) {
  const client = useClient()
  const { data } = api.taxes.planLetter.use({ clientId: client.id, year: inYear, tax, method }, { keepPrevious: false })
  const send = api.taxes.sendPlanLetter.useMutation({ onSuccess: (o) => (toast('Antrag erstellt.', 'plain', { label: 'PDF öffnen', run: () => window.open(documentUrl(client.id, o.documentId)) }), onClose()) })
  return <LetterEditor draft={data} title="Vorauszahlungen anpassen" onClose={onClose} busy={send.isPending} onSend={(l) => send.mutate({ clientId: client.id, tax, year: inYear, ...l })} />
}
