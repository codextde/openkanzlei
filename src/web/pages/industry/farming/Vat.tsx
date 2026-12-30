import { Wheat } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatCents, formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Card, Dialog, Empty, Facts, Field, Form, Money, MoneyInput, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../../kit/index.ts'
import { CopyButton, Notices, num, Tools, useYear } from './shared.tsx'

type View = Out<'industry', 'farmVat'>
type Period = View['periods'][number]
const euro = (cents: number) => `${formatWhole(cents)} €`

export default function Vat() {
  const { clientId, fiscalYearId } = useYear()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.farmVat.use({ clientId, fiscalYearId })
  const book = api.industry.farmBookVat.useMutation({ success: 'Steuer gebucht' })
  if (!data) return <Spinner />
  const { comparison: c, settings, limit } = data
  const flat = settings.vat === 'flat'
  const next = data.periods.find((p) => p.finished && p.open !== 0)?.period
  const total = (key: 'other' | 'forest' | 'drinks' | 'base' | 'tax') => data.periods.reduce((n, p) => n + p[key], 0)
  return (
    <>
      <Toolbar>
        <p className="text-muted">{flat ? 'Durchschnittssätze nach § 24 UStG' : `Regelbesteuerung${data.boundUntil ? `, gebunden bis Ende ${data.boundUntil}` : ''}`}</p>
        <Spacer /><Tools report="umsatzsteuer" />
      </Toolbar>
      <Notices tab="umsatzsteuer" />
      {c.sales && (
        <Stats>
          <Stat label={flat ? 'Umsatz zum Durchschnittssatz' : 'Umsatz mit Steuer'} value={euro(c.gross)} delta="Preise mit Steuer" />
          {flat && <Stat label="An das Finanzamt" value={euro(c.declared)} delta="nur auf Getränke und Sägewerk" />}
          <Stat label={c.advantage >= 0 ? 'Durchschnittssätze bringen mehr' : 'Regelbesteuerung bringt mehr'} value={euro(Math.abs(c.advantage))} delta="im Wirtschaftsjahr" tone={(c.advantage >= 0) === flat ? 'good' : 'warn'} />
          <Stat label={`Umsatz ${limit.year}`} value={euro(limit.turnover)} delta={`Grenze ${euro(limit.limit)}`} tone={limit.over ? 'bad' : 'plain'} />
        </Stats>
      )}
      {flat && (
        <Card flush title={c.sales ? 'Umsätze je Voranmeldung' : undefined}>
          {c.sales ? (
            <Table<Period>
              rows={data.periods} rowKey={(p) => p.period}
              columns={[
                { key: 'label', label: 'Zeitraum', sortable: false, className: 'whitespace-nowrap', total: 'Summe' },
                { key: 'other', label: 'Erzeugnisse, Dienste', type: 'money', wide: true, render: (p) => <Money cents={p.other} blankZero />, sortable: false, total: <Money cents={total('other')} /> },
                { key: 'forest', label: 'Forst', type: 'money', render: (p) => <Money cents={p.forest} blankZero />, wide: true, sortable: false, total: <Money cents={total('forest')} /> },
                { key: 'drinks', label: 'Getränke, Sägewerk', type: 'money', render: (p) => <Money cents={p.drinks} blankZero />, wide: true, sortable: false, total: <Money cents={total('drinks')} /> },
                { key: 'base', label: 'Netto (Kz 76)', type: 'money', render: (p) => <Money cents={p.base} blankZero />, wide: true, sortable: false, total: <Money cents={total('base')} /> },
                { key: 'tax', label: 'Steuer (Kz 80)', type: 'money', render: (p) => <Money cents={p.tax} blankZero />, sortable: false, total: <Money cents={total('tax')} /> },
                { key: 'state', label: '', sortable: false, className: 'text-right', render: (p) => (!p.finished ? <Badge>Läuft noch</Badge> : p.open === 0 ? p.tax !== 0 && <Badge tone="good">Gebucht</Badge> : mayWrite && <Button size="sm" look={p.period === next ? 'primary' : 'plain'} busy={book.isPending && book.variables?.period === p.period} onClick={() => book.mutate({ clientId, period: p.period })}>Steuer buchen</Button>) },
              ]}
            />
          ) : <Empty icon={Wheat} title="Noch keine Umsätze zum Durchschnittssatz">Buchen Sie Verkäufe eigener Erzeugnisse mit dem vollen Preis auf die Konten mit dem Zusatz „(§ 24)“. Die Nummern stehen unter „Konten und Sätze“.</Empty>}
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Rates data={data} />
        {c.sales && <Compare data={data} mayWrite={mayWrite} />}
      </div>
    </>
  )
}

const Rates = ({ data }: { data: View }) => (
  <Card title={`Sätze am ${formatDate(data.day)}`}>
    <ul className="grid gap-3">
      {data.rates.map((r) => (
        <li key={r.group} className="grid gap-0.5">
          <div className="flex justify-between gap-4"><span>{r.label}</span><b className="tabular-nums whitespace-nowrap">{num(r.rate)} %</b></div>
          <div className="flex items-center justify-between gap-2 text-sm text-muted">
            <span>{r.pay ? `Davon gehen ${num(r.pay)} % an das Finanzamt.` : 'Die Steuer bleibt im Betrieb.'}</span>
            <CopyButton text={r.text} label="Text für die Rechnung kopieren">Rechnungstext</CopyButton>
          </div>
        </li>
      ))}
    </ul>
    <p className="text-sm text-muted mt-3">Der Satz gehört mit dem Nettobetrag und der Steuer auf jede Rechnung an Unternehmer. Vorsteuer aus Einkäufen wird nicht abgezogen.</p>
    {data.annual.some((a) => a.base > 0) && (
      <div className="border-t border-line mt-3 pt-3">
        <Facts items={data.annual.filter((a) => a.base > 0).map((a) => [`Jahreserklärung ${a.year}, Kz 361`, <span className="inline-flex items-center gap-1"><Money cents={a.base} /><CopyButton text={formatCents(a.base)} label={`Betrag für ${a.year} kopieren`} /></span>])} />
        <p className="text-sm text-muted mt-1">Umsätze ohne Steuerzahlung stehen nur in der Jahreserklärung. Bitte dort von Hand eintragen.</p>
      </div>
    )}
  </Card>
)

function Compare({ data, mayWrite }: { data: View; mayWrite: boolean }) {
  const { comparison: c, settings } = data
  const [open, setOpen] = useState(false)
  const line = (label: string, cents: number, strong = false) => [strong ? <b className="text-text">{label}</b> : label, strong ? <b><Money cents={cents} /></b> : <Money cents={cents} />] as [React.ReactNode, React.ReactNode]
  return (
    <Card title="Vergleich mit der Regelbesteuerung" actions={mayWrite && <Button size="sm" look="quiet" onClick={() => setOpen(true)}>Vorsteuer ändern</Button>}>
      <Facts items={[
        line('Verkäufe mit Steuer', c.gross), line('Steuer auf Getränke', -c.declared), line('Es bleiben mit Durchschnittssätzen', c.flat, true),
        line('Verkäufe ohne Steuer', c.regularNet), line('Vorsteuer aus den Kosten', c.inputTax), line('Es bleiben bei Regelbesteuerung', c.regular, true),
      ]} />
      <p className="text-sm text-muted mt-3">Annahme: {num(settings.consumers, 0)} % der Verkäufe gehen an Verbraucher, die den gleichen Endpreis zahlen. Alle anderen zahlen den gleichen Preis ohne Steuer. Größere Anschaffungen sprechen für die Regelbesteuerung. Der Wechsel gilt mindestens fünf Kalenderjahre.</p>
      {open && <InputTax data={data} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function InputTax({ data, onClose }: { data: View; onClose: () => void }) {
  const { clientId, fiscalYearId } = useYear()
  const [value, setValue] = useState<number | null>(data.settings.inputTax[fiscalYearId] ?? null)
  const save = api.industry.farmSaveSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const submit = () => {
    const { [fiscalYearId]: _, ...rest } = data.settings.inputTax
    save.mutate({ clientId, settings: { ...data.settings, inputTax: value === null ? rest : { ...rest, [fiscalYearId]: value } } })
  }
  return (
    <Dialog open size="sm" title="Vorsteuer des Jahres" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="farm-input-tax" busy={save.isPending}>Speichern</Button></>}>
      <Form id="farm-input-tax" onSubmit={submit}>
        <Field label="Vorsteuer in Euro" hint={`Leer: ${formatCents(data.comparison.inputTaxFromBooks)} € aus den Kostenkonten der Landwirtschaft. Tragen Sie mehr ein, wenn Maschinen oder Bauten dazukommen.`}><MoneyInput value={value} onChange={setValue} /></Field>
      </Form>
    </Dialog>
  )
}
