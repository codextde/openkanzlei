import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, percentOf } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Card, Empty, Facts, Money, NumberInput, Page, Select, Spinner, Table, TextInput } from '../../kit/index.ts'

type Data = Out<'opos', 'allowances'>
type Target = Data['single']

export default function Allowances() {
  const client = useClient()
  const { year } = usePeriod()
  const may = useCan('abschluss:write')
  const [book, setBook] = useState<'all' | 'hgb'>('all')
  const applies = client.profitMethod === 'bilanz'
  const { data, error } = api.opos.allowances.use(applies ? { clientId: client.id, fiscalYearId: year.id } : false)
  const save = api.opos.saveAllowances.useMutation()
  const post = api.opos.bookAllowances.useMutation({ success: 'Die Wertberichtigungen sind gebucht.' })
  if (!applies) return <Page title="Wertberichtigungen"><Empty title="Nur bei Bilanzierung">Bei der Einnahmenüberschussrechnung zählt erst die Zahlung, eine Wertberichtigung gibt es dort nicht. Verlorene Forderungen lassen sich unter Offene Posten ausbuchen.</Empty></Page>
  if (error) return <Page title="Wertberichtigungen"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  const put = (rows: { id: number; percent: number; reason?: string | null }[]) => save.mutate({ clientId: client.id, fiscalYearId: year.id, rows })
  const nothing = data.single.change === 0 && data.general.change === 0
  const open = year.status === 'open'
  return (
    <Page title="Wertberichtigungen" hint={`Forderungen am ${formatDate(year.end)}`}
      actions={may && open && <>
        <Button onClick={() => put(data.rows.map((r) => ({ id: r.id, percent: r.suggested, reason: r.reason })))} disabled={data.rows.every((r) => r.percent === r.suggested)}>Vorschläge übernehmen</Button>
        <Button look="primary" disabled={nothing} busy={post.isPending} onClick={() => post.mutate({ clientId: client.id, fiscalYearId: year.id, book })}>{nothing ? 'Ist gebucht' : 'Wertberichtigungen buchen'}</Button>
      </>}>
      <Card title="Einzelwertberichtigung" flush className="overflow-hidden">
        <Table rows={data.rows} rowKey={(r) => r.id} empty={<Empty title="Keine überfälligen Forderungen">Am Jahresende war kein Kunde im Rückstand.</Empty>} columns={[
          { key: 'name', label: 'Kunde' }, { key: 'doc1', label: 'Rechnung', width: 110, wide: true }, { key: 'days', label: 'Tage', type: 'number', width: 66 }, { key: 'level', label: 'Mahnstufe', type: 'number', width: 90, wide: true },
          { key: 'net', label: 'Netto', type: 'money', width: 110, total: true },
          { key: 'suggested', label: 'Vorschlag', type: 'number', width: 90, wide: true, render: (r) => <span className="text-muted">{r.suggested} %</span> },
          { key: 'percent', label: 'Ausfall in %', width: 120, sortable: false, render: (r) => <NumberInput aria-label={`Ausfall in Prozent ${r.name}`} disabled={!may || !open} digits={0} min={0} max={100} value={r.percent} onChange={() => {}} onBlur={(e) => { const v = typed(e.target.value, 100); if (v !== null && v !== r.percent) put([{ id: r.id, percent: v, reason: r.reason }]) }} className="h-7!" /> },
          { key: 'reason', label: 'Begründung', width: 230, wide: true, sortable: false, render: (r) => <ReasonInput value={r.reason ?? ''} disabled={!may || !open} onSave={(reason) => put([{ id: r.id, percent: r.percent, reason }])} /> },
          { key: 'amount', label: 'Berichtigung', type: 'money', width: 116, render: (r) => <Money cents={r.amount} blankZero />, total: true },
        ]} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Card title="Pauschalwertberichtigung">
          <div className="grid gap-3">
            <Facts items={[['Forderungen ohne Einzelwertberichtigung, netto', formatEuro(data.base)], ['Satz', <NumberInput key="p" aria-label="Satz in Prozent" className="h-7! w-20!" disabled={!may || !open} digits={2} min={0} max={20} value={data.generalPercent} onChange={() => {}} onBlur={(e) => { const v = typed(e.target.value, 20); if (v !== null && v !== data.generalPercent) save.mutate({ clientId: client.id, fiscalYearId: year.id, generalPercent: v }) }} />], ['Berichtigung', formatEuro(percentOf(data.base, data.generalPercent))]]} />
            <p className="text-sm text-muted">Bis 1 % beanstandet die Betriebsprüfung meist nicht. Höhere Sätze brauchen Zahlen aus den letzten Jahren.</p>
          </div>
        </Card>
        <Card title="Was gebucht wird">
          <div className="grid gap-3">
            <TargetFacts label="Einzelwertberichtigung" t={data.single} />
            <TargetFacts label="Pauschalwertberichtigung" t={data.general} />
            {data.carriedFrom && <p className="text-sm text-muted">„Schon gebucht“ enthält den Stand vom Ende des Jahres {data.carriedFrom}. Die Eröffnung für {year.name} ist noch nicht gebucht.</p>}
            {may && open && <Select aria-label="Gilt für" value={book} onChange={setBook} options={[{ value: 'all', label: 'Handels- und Steuerbilanz' }, { value: 'hgb', label: 'Nur Handelsbilanz' }]} />}
            <p className="text-sm text-muted">In der Steuerbilanz zählt nur eine voraussichtlich dauernde Wertminderung (§ 6 Abs. 1 Nr. 2 EStG). Die Umsatzsteuer wird erst berichtigt, wenn die Forderung uneinbringlich ist und ausgebucht wird.</p>
          </div>
        </Card>
      </div>
    </Page>
  )
}

/** Saved when the field is left, not with every digit. */
function typed(text: string, most: number): number | null {
  const value = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(value) ? Math.min(most, Math.max(0, value)) : null
}

const TargetFacts = ({ label, t }: { label: string; t: Target }) => (
  <Facts items={[[<span key="l" className="text-text font-medium">{label}</span>, `Konto ${t.account}`], ['Soll am Jahresende', formatEuro(t.target)], ['Schon gebucht', formatEuro(t.current)], [t.change < 0 ? 'Auflösung' : 'Zuführung', formatEuro(Math.abs(t.change))]]} />
)

function ReasonInput({ value, disabled, onSave }: { value: string; disabled: boolean; onSave: (value: string) => void }) {
  const [text, setText] = useState(value)
  return <TextInput aria-label="Begründung" className="h-7!" maxLength={200} disabled={disabled} value={text} onChange={setText} onBlur={() => text !== value && onSave(text)} />
}
