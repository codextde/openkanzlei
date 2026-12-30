import { Pencil } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Card, Empty, Field, Fields, MoneyInput, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { Whole } from '../costing/shared.tsx'
import { Export, FormDialog, type TownScope } from './shared.tsx'

type Data = Out<'public', 'annexes'>
type Loan = Data['loans'][number]
const heads = { assets: ['Kosten 1.1.', 'Zugänge', 'Abgänge', 'Umbuchungen', 'Kosten 31.12.', 'Abschreibungen bis 1.1.', 'Abschreibung im Jahr', 'auf Abgänge', 'Abschreibungen gesamt', 'Buchwert', 'Vorjahr'], equity: ['Vorjahr', 'Verwendung des Vorjahresergebnisses', 'Direkt verrechnet', 'Veränderung im Jahr', 'Stand 31.12.'] }

export function Annexes({ clientId, year }: TownScope) {
  const { data } = api.public.annexes.use({ clientId, year })
  const [loan, setLoan] = useState<Loan | null>(null)
  const mayWrite = useCan('abschluss:write')
  if (!data) return <Spinner />
  const some = (values: number[]) => values.some(Boolean)
  return (
    <>
      <Toolbar><span className="text-muted">Übersichten zum Jahresabschluss {year} in Euro. Alle Spalten des Musters stehen in der Datei.</span><Spacer /><Export kind="annexes" /></Toolbar>
      <Grid title="Anlagenspiegel" heads={heads.assets} narrow={[9]} hide={[4, 5, 7]} rows={data.assets.filter((r) => some(r.values)).map((r) => ({ key: r.id, label: `${r.id} ${r.label}`, bold: r.id === '1', values: r.values }))} empty="Noch keine Anlagen im Verzeichnis." />
      <Grid title="Forderungsspiegel" heads={['Gesamt', 'Bis 1 Jahr', '1 bis 5 Jahre', 'Über 5 Jahre', 'Vorjahr']} narrow={[0]} rows={data.claims.filter((r) => some([r.total, r.before])).map(termRow)} empty="Keine Forderungen." />
      <Grid title="Verbindlichkeitenspiegel" heads={['Gesamt', 'Bis 1 Jahr', '1 bis 5 Jahre', 'Über 5 Jahre', 'Vorjahr']} narrow={[0]} rows={data.debts.filter((r) => some([r.total, r.before])).map(termRow)} empty="Keine Verbindlichkeiten." />
      {data.loans.length > 0 && (
        <Card title="Restlaufzeiten der Kredite" flush>
          <Table<Loan> rows={data.loans} rowKey={(l) => l.account} columns={[{ key: 'name', label: 'Kredit', render: (l) => <span><span className="tabular-nums text-muted mr-2">{l.account}</span>{l.name}</span> }, { key: 'total', label: 'Stand', type: 'money' }, { key: 'five', label: '1 bis 5 Jahre', type: 'money', wide: true }, { key: 'more', label: 'Über 5 Jahre', type: 'money', wide: true }, { key: 'x', label: '', width: 60, sortable: false, render: (l) => mayWrite && <Button size="sm" look="quiet" icon={Pencil} aria-label="Restlaufzeit eintragen" onClick={() => setLoan(l)} /> }]} />
        </Card>
      )}
      <Grid title="Eigenkapitalspiegel" heads={heads.equity} narrow={[4]} rows={data.equity.map((r, k) => ({ key: r.id, label: r.label, bold: k === data.equity.length - 1, values: r.values }))} empty="" />
      {data.grants.length > 0 && <Grid title="Sonderposten" heads={['Erhalten', 'Aufgelöst', 'Bestand']} narrow={[2]} rows={data.grants.map((g) => ({ key: g.account, label: `${g.account} ${g.name}`, values: [g.amount, g.released, g.value] }))} empty="" />}
      {data.carried.length > 0 && <Grid title={`In das Jahr ${year + 1} übertragene Ermächtigungen`} heads={['Betrag']} narrow={[0]} rows={data.carried.map((c) => ({ key: String(c.id), label: `${c.product}, ${c.account} ${c.name}${c.measure ? ` (${c.measure})` : ''}`, note: c.reason, values: [c.amount] }))} empty="" />}
      {data.commitments.length > 0 && <Grid title="Verpflichtungen künftiger Jahre" heads={['Ermächtigt', 'Verpflichtet']} narrow={[1]} rows={data.commitments.map((c) => ({ key: `${c.product}${c.account}${c.measure}${c.year}`, label: `${c.year}: ${c.product}, ${c.account} ${c.name}`, values: [c.planned, c.used] }))} empty="" />}
      {loan && <LoanDialog clientId={clientId} year={year} loan={loan} onClose={() => setLoan(null)} />}
    </>
  )
}
const termRow = (r: Data['claims'][number]) => ({ key: r.id, label: `${r.id} ${r.label}`, bold: !r.id.includes('.'), values: [r.total, r.one, r.five, r.more, r.before] })

interface GridRow {
  key: string
  label: string
  note?: ReactNode
  bold?: boolean
  values: number[]
}
function Grid({ title, heads, rows, narrow, hide = [], empty }: { title: string; heads: string[]; rows: GridRow[]; narrow: number[]; hide?: number[]; empty: string }) {
  return (
    <Card title={title} flush>
      <Table<GridRow>
        rows={rows} rowKey={(r) => r.key} rowClass={(r) => (r.bold ? 'font-semibold' : undefined)}
        columns={[{ key: 'label', label: 'Posten', sortable: false, render: (r) => <span className="block py-1">{r.label}{r.note && <span className="block text-sm text-muted">{r.note}</span>}</span> }, ...heads.flatMap((label, k) => (hide.includes(k) ? [] : [{ key: `v${k}`, label, type: 'number' as const, sortable: false, wide: !narrow.includes(k), render: (r: GridRow) => <Whole cents={r.values[k]} /> }]))]}
        empty={<Empty title="Nichts auszuweisen">{empty}</Empty>}
      />
    </Card>
  )
}

function LoanDialog({ clientId, year, loan, onClose }: { clientId: number; year: number; loan: Loan; onClose: () => void }) {
  const [form, setForm] = useState({ five: loan.five as number | null, more: loan.more as number | null })
  const save = api.public.saveText.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const left = loan.total - (form.five ?? 0) - (form.more ?? 0)
  return (
    <FormDialog size="sm" title={loan.name} hint="Tilgungen laut Tilgungsplan nach dem Bilanzstichtag" action="Speichern" busy={save.isPending} disabled={left < 0} onClose={onClose} onSubmit={() => save.mutate({ clientId, year, key: `loan:${loan.account}`, text: JSON.stringify({ five: form.five ?? 0, more: form.more ?? 0 }) })}>
      <Fields>
        <Field label="In 1 bis 5 Jahren"><MoneyInput value={form.five} onChange={(five) => setForm({ ...form, five })} /></Field>
        <Field label="Nach mehr als 5 Jahren"><MoneyInput value={form.more} onChange={(more) => setForm({ ...form, more })} /></Field>
      </Fields>
      <p className="text-muted">{left < 0 ? 'Die Teile sind höher als der Kredit.' : <>Im nächsten Jahr fällig: <Whole cents={left} /> Euro</>}</p>
    </FormDialog>
  )
}
