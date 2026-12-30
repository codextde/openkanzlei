import { useState } from 'react'
import { periodLabel, periodsOf } from '~/core/vat/periods.ts'
import { formatEuro } from '~/core/money.ts'
import { today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Button, Card, Empty, Facts, Field, Form, NumberInput, Page, Select, Spinner, Split, Table, Tabs } from '../../kit/index.ts'
import { Assets } from './Assets.tsx'
import { Muted, useVatYear } from './parts.tsx'

export default function InputTax() {
  const [tab, setTab] = useState<'split' | 'assets'>('split')
  const client = useClient()
  const { data: assets } = api.vat.assets.use({ clientId: client.id })
  return (
    <Page title="Vorsteuer aufteilen" hint="Für Mandanten mit steuerpflichtigen und steuerfreien Umsätzen">
      <Tabs value={tab} onChange={setTab} items={[{ value: 'split', label: 'Laufende Aufteilung' }, { value: 'assets', label: 'Berichtigung § 15a', count: assets?.length || undefined }]} />
      {tab === 'split' ? <SplitTab /> : <Assets rows={assets} />}
    </Page>
  )
}

/** Input tax first waits on the split accounts and is moved by a share of the year. */
function SplitTab() {
  const client = useClient()
  const year = useVatYear()
  const bar = usePeriod()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const months = periodsOf(year, 'month').filter((m) => `${m}-01` <= today())
  const [chosen, setChosen] = useState<string | null>(null)
  const period = chosen && months.includes(chosen) ? chosen : bar.month && months.includes(bar.month) ? bar.month : months.at(-1)!
  const [typed, setShare] = useState<number | null>(null)
  const { data: d } = api.vat.split.use(period ? { clientId: client.id, period, share: typed ?? undefined } : false)
  const book = api.vat.bookSplit.useMutation({ success: (r) => `${r.entries} Buchungen angelegt.` })
  if (!d) return <Spinner />
  const share = typed ?? d.share ?? d.suggested.share
  const accounts = client.chart === 'skr03' ? '1560 bis 1569' : '1410 bis 1419'
  const pending = d.rows.some((r) => r.deduct !== 0 || r.expend !== 0) || d.share === null
  return (
    <Split side={
      <Card title={`Aufteilung ${year}`}>
        <Form className="grid gap-4" onSubmit={() => book.mutate({ clientId: client.id, period, share })}>
          <Facts items={[['Umsätze mit Vorsteuerabzug', formatEuro(d.suggested.withDeduction)], ['Umsätze ohne', formatEuro(d.suggested.without)], ['Schlüssel nach Umsatz', `${d.suggested.share} %`]]} />
          <Field label="Bis einschließlich"><Select value={period} onChange={setChosen} options={months.map((value) => ({ value, label: periodLabel(value) }))} /></Field>
          <Field label="Abziehbar in Prozent" hint="Gilt für das ganze Jahr. Ein neuer Satz berichtigt auch die Monate davor."><NumberInput value={share} onChange={setShare} digits={2} className="max-w-28" disabled={!mayWrite} /></Field>
          {mayWrite && d.rows.length > 0 && <Button type="submit" look="primary" className="justify-self-start" disabled={!pending} busy={book.isPending}>Aufteilung buchen</Button>}
        </Form>
      </Card>
    }>
      <Card flush className="overflow-hidden" title="Aufzuteilende Vorsteuer">
        <Table rows={d.rows} rowKey={(r) => r.account} columns={[
          { key: 'account', label: 'Konto', render: (r) => <><span className="text-muted tabular-nums mr-2">{r.account}</span>{r.name}</> },
          { key: 'input', label: 'Vorsteuer', type: 'money', width: 120, total: true }, { key: 'done', label: 'Schon umgebucht', type: 'money', width: 130, wide: true, value: (r) => r.done.deducted + r.done.expensed, total: true },
          { key: 'deduct', label: 'Abziehbar', type: 'money', width: 120, total: true }, { key: 'expend', label: 'Aufwand', type: 'money', width: 120, total: true },
        ]} empty={<Empty title="Keine Vorsteuer zum Aufteilen">Eingangsrechnungen, die beiden Bereichen dienen, buchen Sie mit der Vorsteuer auf {accounts}. Hier wird sie dann nach dem Schlüssel des Jahres auf abziehbare Vorsteuer und Aufwand verteilt (§ 15 Abs. 4 UStG).</Empty>} />
      </Card>
      <Muted>Der Umsatzschlüssel ist nur erlaubt, wenn kein genauerer Maßstab möglich ist, etwa die Fläche bei Gebäuden (§ 15 Abs. 4 Satz 3 UStG).</Muted>
    </Split>
  )
}
