import { useLocation, useSearch } from 'wouter'
import { Download, FileText } from 'lucide-react'
import { formatMonth, monthNames } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Chart, Empty, Page, Shares, Spinner, Stat, Stats, Table, Tabs, Money } from '../../kit/index.ts'
import { AuditFile } from './AuditFile.tsx'
import { PartialRetirementReport } from './PartialRetirementReport.tsx'
import { file, useMonth } from './parts.tsx'
import { PayGap } from './PayGap.tsx'
import { Survey } from './Survey.tsx'
import { TariffReport } from './TariffReport.tsx'
import { TimeCreditReport } from './TimeCredit.tsx'
import { YearEnd } from './YearEnd.tsx'

const tabs = ['kosten', 'listen', 'jahresende', 'entgelt', 'erhebung', 'pruefung', 'altersteilzeit', 'wertguthaben', 'dienst'] as const
type Tab = (typeof tabs)[number]

export default function ReportsPage() {
  const month = useMonth()
  const year = Number(month.slice(0, 4))
  const client = useClient()
  const publicPay = api.payroll.publicPay.use({ clientId: client.id }).data
  const retired = api.payroll.retirements.use({ clientId: client.id, month }).data?.length
  const saved = api.payroll.credits.use({ clientId: client.id, month }).data?.length
  const asked = new URLSearchParams(useSearch()).get('ansicht') as Tab
  const [, navigate] = useLocation()
  const tab = tabs.includes(asked) ? asked : 'kosten'
  return (
    <Page title="Lohnauswertungen" hint={tab === 'listen' || tab === 'altersteilzeit' || tab === 'wertguthaben' || tab === 'erhebung' ? formatMonth(month) : `Jahr ${year}`}>
      <Tabs value={tab} onChange={(t) => navigate(`/lohn-auswertungen?ansicht=${t}`)} items={[{ value: 'kosten', label: 'Personalkosten' }, { value: 'listen', label: 'Journal und Konten' }, { value: 'jahresende', label: 'Jahresende' }, { value: 'entgelt', label: 'Frauen und Männer' }, { value: 'erhebung', label: 'Verdiensterhebung' }, { value: 'pruefung', label: 'Betriebsprüfung' }, ...(retired || tab === 'altersteilzeit' ? [{ value: 'altersteilzeit' as const, label: 'Altersteilzeit' }] : []), ...(saved || tab === 'wertguthaben' ? [{ value: 'wertguthaben' as const, label: 'Wertguthaben' }] : []), ...(publicPay?.bonus || publicPay?.funds.length || tab === 'dienst' ? [{ value: 'dienst' as const, label: 'Öffentlicher Dienst' }] : [])]} />
      {tab === 'kosten' && <Costs year={year} />}
      {tab === 'listen' && <Lists month={month} year={year} />}
      {tab === 'jahresende' && <YearEnd year={year} />}
      {tab === 'entgelt' && <PayGap year={year} />}
      {tab === 'erhebung' && <Survey month={month} />}
      {tab === 'pruefung' && <AuditFile />}
      {tab === 'altersteilzeit' && <PartialRetirementReport month={month} />}
      {tab === 'wertguthaben' && <TimeCreditReport month={month} />}
      {tab === 'dienst' && <TariffReport year={year} />}
    </Page>
  )
}

function Costs({ year }: { year: number }) {
  const client = useClient()
  const { data } = api.payroll.statistics.use({ clientId: client.id, year })
  if (!data) return <Spinner />
  const paid = data.months.filter((m) => m.people > 0)
  if (!paid.length) return <Card><Empty title="Noch keine festgeschriebene Abrechnung">{`Für ${year} gibt es noch nichts auszuwerten.`}</Empty></Card>
  const cost = paid.reduce((n, m) => n + m.cost, 0)
  const workdays = data.people.reduce((n, p) => n + p.workdays, 0)
  const sick = data.people.reduce((n, p) => n + p.sick, 0)
  return (
    <>
      <Stats>
        <Stat label="Personalkosten" value={<Money cents={cost} euro />} delta={`${paid.length} Monate`} />
        <Stat label="Im Durchschnitt je Monat" value={<Money cents={Math.round(cost / paid.length)} euro />} />
        <Stat label="Nebenkosten auf das Brutto" value={`${((cost / Math.max(1, paid.reduce((n, m) => n + m.gross, 0)) - 1) * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`} />
        <Stat label="Krankheitstage" value={sick.toLocaleString('de-DE')} delta={workdays ? `${((sick / workdays) * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} % der Arbeitstage` : undefined} />
      </Stats>
      <Card title="Verlauf"><Chart labels={data.months.map((m) => monthNames[Number(m.month.slice(5)) - 1]!.slice(0, 3))} series={[{ label: 'Kosten', values: data.months.map((m) => m.cost || null) }, { label: 'Brutto', values: data.months.map((m) => m.gross || null) }]} /></Card>
      <Card title="Mitarbeiter" flush>
        <Table rows={data.people} rowKey={(p) => p.id} columns={[
          { key: 'name', label: 'Name' }, { key: 'gross', label: 'Brutto', type: 'money', width: 120, total: true }, { key: 'cost', label: 'Kosten', type: 'money', width: 120, total: true },
          { key: 'hour', label: 'Kosten je Stunde', type: 'money', width: 130, wide: true, value: (p) => (p.hours ? Math.round(p.cost / p.hours) : null) }, { key: 'vacation', label: 'Urlaub', type: 'number', width: 80, wide: true }, { key: 'sick', label: 'Krank', type: 'number', width: 80, wide: true },
          { key: 'sickRate', label: 'Krankenstand', width: 110, wide: true, render: (p) => `${p.sickRate.toLocaleString('de-DE')} %` },
        ]} />
      </Card>
      {data.costCentres.length > 1 && <Card title="Kosten je Kostenstelle"><Shares items={data.costCentres.map((k) => ({ label: `${k.nr} ${k.name}`.trim(), value: k.amount }))} /></Card>}
    </>
  )
}

function Lists({ month, year }: { month: string; year: number }) {
  const client = useClient()
  const { data } = api.payroll.runs.use({ clientId: client.id, year })
  if (!data) return <Spinner />
  const locked = data.runs.filter((r) => r.status === 'locked')
  const here = locked.some((r) => r.month === month)
  const rows = [
    { name: 'Lohnjournal', text: `Alle Mitarbeiter im ${formatMonth(month)}`, pdf: `journal?from=${month}&to=${month}`, xlsx: `journal?from=${month}&to=${month}&format=xlsx`, on: here },
    { name: 'Lohnjournal für das Jahr', text: `Januar bis Dezember ${year}`, pdf: `journal?from=${year}-01&to=${year}-12`, xlsx: `journal?from=${year}-01&to=${year}-12&format=xlsx`, on: locked.length > 0 },
    { name: 'Lohnkonten', text: `Je Mitarbeiter ein Blatt für ${year} (§ 41 EStG)`, pdf: `account?year=${year}`, xlsx: `account?year=${year}&format=xlsx`, on: locked.length > 0 },
    { name: 'Entgeltabrechnungen', text: `Für alle im ${formatMonth(month)}`, pdf: `slips?month=${month}`, xlsx: null, on: here },
    { name: 'Beitragsnachweise', text: `Je Krankenkasse für ${formatMonth(month)}`, pdf: `statements?month=${month}`, xlsx: null, on: true },
    { name: 'Beitragsabrechnung', text: `Mitarbeiter hinter den Beitragsnachweisen im ${formatMonth(month)} (§ 9 BVV)`, pdf: `contributions?month=${month}`, xlsx: null, on: here },
  ]
  return (
    <>
      <Card flush>
        <Table rows={rows} rowKey={(r) => r.name} columns={[
          { key: 'name', label: 'Liste', sortable: false, render: (r) => <><div>{r.name}</div><div className="text-sm text-muted">{r.on ? r.text : 'Noch nichts festgeschrieben'}</div></> },
          { key: 'files', label: '', width: 190, render: (r) => r.on && <div className="flex justify-end gap-1"><Button size="sm" icon={FileText} href={file(client.id, r.pdf)}>PDF</Button>{r.xlsx && <Button size="sm" icon={Download} href={file(client.id, r.xlsx)}>Excel</Button>}</div> },
        ]} />
      </Card>
      {locked.length > 0 && (
        <Card title={`Abrechnungen ${year}`} flush>
          <Table rows={[...locked].reverse()} rowKey={(r) => r.id} columns={[
            { key: 'month', label: 'Monat', render: (r) => `${formatMonth(r.month)}${r.no > 1 ? `, Korrektur ${r.no - 1}` : ''}` }, { key: 'people', label: 'Personen', type: 'number', width: 90, wide: true }, { key: 'gross', label: 'Brutto', type: 'money', total: true }, { key: 'tax', label: 'Steuern', type: 'money', total: true, wide: true },
            { key: 'social', label: 'Sozialvers.', type: 'money', total: true, wide: true }, { key: 'payout', label: 'Auszahlung', type: 'money', total: true }, { key: 'cost', label: 'Kosten', type: 'money', total: true, wide: true }, { key: 'x', label: '', width: 100, render: (r) => <Button size="sm" look="quiet" href={file(client.id, `booking/${r.id}`)}>Buchungen</Button> },
          ]} />
        </Card>
      )}
    </>
  )
}
