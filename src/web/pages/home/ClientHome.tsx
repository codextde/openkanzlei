import { formatDate, monthNames, today } from '~/core/dates.ts'
import { formatEuro, formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Card, Chart, Page, Stat, Stats } from '../../kit/index.ts'
import { InstallHint } from '../../shell/InstallHint.tsx'
import { MyOfflineQueue } from '../../shell/OfflineQueue.tsx'
import { Cards } from '../../shell/Shell.tsx'
import { UploadBox } from '../documents/upload.tsx'
import { NewsCard, TodoCard } from '../portal/cards.tsx'

/** First page of a client. For its own people: hand in a receipt, what the firm waits for, how the business stands. */
export default function ClientHome() {
  const client = useClient()
  const maySee = useCan('rewe:read')
  const mayHandIn = useCan('belege:write')
  const outside = useMe().kind === 'client'
  return (
    <Page title={client.name} hint={[client.industry, client.city].filter(Boolean).join(', ')}>
      {outside && (
        <>
          {mayHandIn && <UploadBox slim />}
          <MyOfflineQueue />
          <TodoCard />
          <InstallHint />
        </>
      )}
      {maySee && client.legalForm !== 'privat' && <Figures />}
      {outside && <NewsCard />}
      <Cards scope="client" />
    </Page>
  )
}

type Overview = Out<'reports', 'overview'>

function Figures() {
  const client = useClient()
  const period = usePeriod()
  const { data } = api.reports.overview.use({ clientId: client.id, fiscalYearId: period.year.id, month: period.month })
  if (!data) return null
  const booked = data.chart.turnover.some((v) => v) || data.chart.result.some((v) => v)
  if (!booked) return <Card><p className="py-3 text-muted">Für {period.year.name} ist noch nichts gebucht. Sobald Buchungen da sind, stehen hier Umsatz, Ergebnis und Kontostand.</p></Card>
  // The year stands in the bar on top.
  const month = monthNames[Number(data.month.slice(5)) - 1]!
  const { months, turnover, turnoverBefore, result, resultBefore } = data.chart
  const before = turnoverBefore.some((v) => v !== 0)
  return (
    <>
      <Stats>
        <Stat label={`Umsatz ${month}`} href="/bwa" value={whole(data.turnover.value)} {...compare(data.turnover)} />
        <Stat label={`Ergebnis ${month}`} href="/bwa" value={whole(data.result.value)} {...compare(data.result)} />
        {data.bank && <Stat label="Auf der Bank" href="/bank" value={whole(data.bank.value)} delta={asOf(data.bank)} />}
        {(data.receivables.open !== 0 || data.payables.open !== 0) && (
          <>
            <Stat label="Offen bei Kunden" href="/op" value={whole(data.receivables.open)} {...overdue(data.receivables.overdue, data.day)} />
            <Stat label="Offen bei Lieferanten" href="/op?art=kreditoren" value={whole(data.payables.open)} {...overdue(data.payables.overdue, data.day)} />
          </>
        )}
      </Stats>
      <Card title={data.title}>
        <div className="grid gap-6 lg:grid-cols-2 pt-1">
          <section>
            <h3 className="text-sm text-muted mb-2">Umsatz je Monat</h3>
            <Chart height={190} labels={months.map(short)} series={[{ label: period.year.name, values: turnover }, ...(before ? [{ label: 'Vorjahr', values: turnoverBefore }] : [])]} />
          </section>
          <section>
            <h3 className="text-sm text-muted mb-2">Ergebnis je Monat</h3>
            <Chart height={190} labels={months.map(short)} series={[{ label: period.year.name, values: result }, ...(before ? [{ label: 'Vorjahr', values: resultBefore }] : [])]} />
          </section>
        </div>
        <p className="text-sm text-muted mt-3">Seit Jahresbeginn {formatEuro(data.yearTurnover.value)} Umsatz und {formatEuro(data.yearResult.value)} Ergebnis.</p>
      </Card>
    </>
  )
}

const whole = (cents: number) => `${formatWhole(cents)} €`
/** Statements of several accounts can end on different days. */
function asOf({ from, to }: NonNullable<Overview['bank']>): string {
  const day = (d: string) => (d.slice(0, 4) === today().slice(0, 4) ? formatDate(d).slice(0, 6) : formatDate(d))
  return from === to ? `Stand ${day(to)}` : `Stand ${day(from)} bis ${day(to)}`
}
const short = (m: string) => monthNames[Number(m.slice(5)) - 1]!.slice(0, 3)
/** A finished text for the line below the figure; more is better for all three. */
function compare({ value, previous }: Overview['turnover']): { delta?: string; tone?: 'good' | 'bad' } {
  if (previous === null || value === previous) return {}
  return { delta: `${value > previous ? '+' : '−'}${formatWhole(Math.abs(value - previous))} € zum Vorjahr`, tone: value > previous ? 'good' : 'bad' }
}
function overdue(cents: number, day: string): { delta: string; tone?: 'warn' } {
  const at = day === today() ? 'davon ' : `am ${formatDate(day).slice(0, 6)}, `
  return cents > 0 ? { delta: `${at}${whole(cents)} überfällig`, tone: 'warn' } : { delta: `${at.replace('davon ', '')}nichts überfällig` }
}
