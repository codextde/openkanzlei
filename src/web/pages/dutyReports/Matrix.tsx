import { useState } from 'react'
import { BookOpen, FileDown, FileText, Plus } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { emptyRow, matrixDue, type MatrixRow, methods, rowGaps, subjects, takeOver } from '~/core/tax/reliefs/matrix.ts'
import { fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, DateInput, Dialog, Empty, Field, Fields, MoneyInput, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { Cash } from '../advisory/shared.tsx'
import { TwoLine } from '../reliefs/shared.tsx'
import { Choice, Editor, Missing, newId, type Report, State, stateName, Text, useReport, type View } from './shared.tsx'

export default function MatrixPage({ year, mayWrite }: View) {
  const client = useClient()
  const { report, data, save, busy } = useReport('matrix', year)
  const [row, setRow] = useState<MatrixRow | null>(null)
  const [books, setBooks] = useState(false)
  if (!report || !data) return <Spinner />
  const keep = (rows: MatrixRow[]) => save({ ...data, rows }, () => { setRow(null); setBooks(false) })
  const known = data.rows.some((r) => r.id === row?.id)
  const gaps = data.rows.filter((r) => rowGaps(r).length).length
  const total = (side: MatrixRow['side']) => formatEuro(sum(data.rows.filter((r) => r.side === side).map((r) => r.price)))
  const add = mayWrite && <><Button icon={BookOpen} look={data.rows.length ? 'plain' : 'primary'} onClick={() => setBooks(true)}>Aus den Büchern</Button><Button icon={Plus} onClick={() => setRow(emptyRow(newId()))}>Geschäft</Button></>
  return (
    <>
      <Toolbar>
        {data.rows.length > 0 && add}
        <Spacer />
        <Button icon={FileDown} disabled={!data.rows.length} href={fileUrl(`reliefs/${client.id}/duty-sheets/matrix/${year}/matrix.csv`)}>CSV</Button>
        <Button icon={FileText} look="primary" disabled={!data.rows.length} href={fileUrl(`reliefs/${client.id}/duty-sheets/matrix/${year}/sheet.pdf`)}>PDF</Button>
      </Toolbar>
      {gaps > 0 && <Missing items={[`Bei ${gaps === 1 ? 'einem Geschäft' : `${gaps} Geschäften`} sind Angaben offen, die das Merkblatt des BMF verlangt.`]} />}
      <Stats>
        <Stat label="Leistungen an Nahestehende" value={total('renders')} />
        <Stat label="Leistungen von Nahestehenden" value={total('receives')} />
        <Stat label="Vorlage nach Prüfungsanordnung" value={data.ordered ? formatDate(matrixDue(data.ordered, report.place)) : '30 Tage'} delta="Sonst 5.000 € Zuschlag" />
      </Stats>
      <Card flush title={`Geschäfte im Wirtschaftsjahr bis ${formatDate(report.period.end)}`}>
        {data.rows.length === 0 ? <Empty title="Noch keine Geschäfte" action={<span className="inline-flex flex-wrap justify-center gap-2">{add}</span>}>Übernehmen Sie Umsätze und Aufwand mit nahestehenden Partnern im Ausland aus der Buchführung. Danach ergänzen Sie Vertrag und Methode.</Empty> : (
          <Table rows={data.rows} rowKey={(r) => r.id} onRow={setRow} columns={[
            { key: 'partner', label: 'Partner', render: (r) => <TwoLine title={r.partner || 'Ohne Namen'} note={stateName(r.state)} /> },
            { key: 'subject', label: 'Gegenstand', wide: true, value: (r) => subjects[r.subject], render: (r) => <TwoLine title={subjects[r.subject]} note={r.detail} /> },
            { key: 'side', label: 'Mandant', wide: true, value: (r) => (r.side === 'renders' ? 'leistet' : 'empfängt') },
            { key: 'price', label: 'Entgelt', type: 'money', total: false },
            { key: 'gaps', label: 'Stand', sortable: false, render: (r) => { const open = rowGaps(r); return open.length ? <Badge tone="warn">{open[0]}{open.length > 1 ? ` und ${open.length - 1} mehr` : ''}</Badge> : <Badge tone="good">Vollständig</Badge> } },
          ]} />
        )}
      </Card>
      <Card title="Prüfungsanordnung">
        <Field className="max-w-96" label="Bekannt gegeben am" hint="Die Matrix ist dann innerhalb von 30 Tagen ohne Aufforderung vorzulegen."><DateInput disabled={!mayWrite || busy} value={data.ordered} onChange={(ordered) => ordered !== data.ordered && save({ ...data, ordered })} /></Field>
      </Card>
      {row && <RowEditor row={row} busy={busy} onClose={() => setRow(null)} onSave={mayWrite ? (r) => keep(known ? data.rows.map((x) => (x.id === r.id ? r : x)) : [...data.rows, r]) : undefined} onRemove={known ? () => keep(data.rows.filter((x) => x.id !== row.id)) : undefined} />}
      {books && <FromBooks partners={report.partners} used={data.rows} busy={busy} onClose={() => setBooks(false)} onTake={(found) => keep(takeOver(data.rows, found, newId))} />}
    </>
  )
}

const RowEditor = ({ row, busy, onSave, onRemove, onClose }: { row: MatrixRow; busy: boolean; onSave?: (r: MatrixRow) => void; onRemove?: () => void; onClose: () => void }) => (
  <Editor start={row} title={row.partner || 'Geschäft'} hint="Vergleichbare Geschäfte mit demselben Partner dürfen eine Zeile sein." busy={busy} onSave={onSave} onRemove={onRemove} onClose={onClose}>
    {(r, set) => <>
      <Fields>
        <Text label="Partner" value={r.partner} onChange={(partner) => set({ partner })} />
        <State label="Steuerhoheitsgebiet" value={r.state} onChange={(state) => set({ state })} />
        <Choice label="Gegenstand" value={r.subject} onChange={(subject) => set({ subject })} options={subjects} />
        <Text label="Beschreibung" value={r.detail} onChange={(detail) => set({ detail })} />
        <Choice label="Wer leistet" value={r.side} onChange={(side) => set({ side })} options={{ renders: 'Der Mandant leistet', receives: 'Der Mandant empfängt' }} />
        <Cash label="Entgelt im Jahr" value={r.price} onChange={(price) => set({ price })} />
        <Field label="Volumen" hint="Nur wenn es vom Entgelt abweicht, zum Beispiel die Darlehenssumme"><MoneyInput value={r.volume} onChange={(volume) => set({ volume })} /></Field>
        <Choice label="Verrechnungspreismethode" value={r.method} onChange={(method) => set({ method })} options={{ '': 'Bitte wählen', ...methods }} />
      </Fields>
      <Text label="Vertragliche Grundlage" value={r.contract} onChange={(contract) => set({ contract })} hint="Nur benennen, nicht beifügen" />
      <Checkbox checked={r.special} onChange={(special) => set({ special })} label="Beim Partner nicht regelbesteuert, zum Beispiel wegen einer Lizenzbox" />
      {r.special && <Text label="Erläuterung" value={r.specialNote} onChange={(specialNote) => set({ specialNote })} />}
    </>}
  </Editor>
)

function FromBooks({ partners, used, busy, onTake, onClose }: { partners: Report['partners']; used: MatrixRow[]; busy: boolean; onTake: (rows: Report['partners'][number]['rows']) => void; onClose: () => void }) {
  const [chosen, setChosen] = useState(() => new Set(used.map((r) => r.partnerId)))
  const toggle = (id: number, on: boolean) => setChosen((old) => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next })
  return (
    <Dialog open size="md" onClose={onClose} title="Welche Partner sind nahestehend?" hint="Ab 25 % Beteiligung, Schwester- und Tochterfirmen, Personen mit beherrschendem Einfluss (§ 1 Abs. 2 AStG)"
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={busy} disabled={!partners.some((p) => chosen.has(p.id))} onClick={() => onTake(partners.filter((p) => chosen.has(p.id)).flatMap((p) => p.rows))}>Übernehmen</Button></>}>
      {partners.length === 0 ? <Callout>In diesem Jahr gibt es keine Buchungen mit Partnern im Ausland. Das Land steht beim Kunden oder Lieferanten.</Callout> : (
        <ul className="grid gap-3">
          {partners.map((p) => (
            <li key={p.id} className="flex items-start justify-between gap-4">
              <Checkbox checked={chosen.has(p.id)} onChange={(on) => toggle(p.id, on)} label={<TwoLine title={p.name} note={`${stateName(p.state)}, ${p.rows.map((r) => r.detail).join(', ')}`} />} />
              <span className="tabular-nums whitespace-nowrap">{formatEuro(sum(p.rows.map((r) => r.price)))}</span>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
