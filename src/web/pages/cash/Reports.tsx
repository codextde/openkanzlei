import { useState } from 'react'
import { FileUp, Plus, ReceiptEuro } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { type CaseType, caseLabel, paymentTypes, type PaymentType } from '~/core/cash/report.ts'
import { api, type ApiError, documentUrl } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, cx, DateInput, Details, Dialog, Empty, Facts, Field, Fields, Form, MoneyInput, Sheet, Table, TextInput } from '../../kit/index.ts'
import { ImportDialog } from './Import.tsx'
import { type Book, formats, type Report } from './shared.ts'

export function Reports({ book }: { book: Book }) {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('bank:write')
  const { data } = api.cash.reports.use({ clientId: client.id, bookId: book.id, from: period.from, to: period.to })
  const [open, setOpen] = useState<Report | null>(null)
  const [dialog, setDialog] = useState<'typed' | 'import' | null>(null)
  const add = mayWrite && <><Button icon={FileUp} onClick={() => setDialog('import')}>Kassendaten einlesen</Button><Button icon={Plus} onClick={() => setDialog('typed')}>Z-Bericht eintragen</Button></>
  return (
    <>
      {data?.gaps.map((g) => <Callout key={g.register} tone="warn" title={`Es fehlen Z-Berichte${g.register ? ` der Kasse ${g.register}` : ''}`}>Nummer {g.missing.join(', ')}. Das Finanzamt prüft, ob die Nummern lückenlos sind.</Callout>)}
      <Card flush title="Z-Berichte" actions={data?.rows.length ? add : undefined}>
        <Table rows={data?.rows} rowKey={(r) => r.id} onRow={setOpen} empty={<Empty icon={ReceiptEuro} title="Noch kein Z-Bericht" action={add && <span className="flex flex-wrap justify-center gap-2">{add}</span>}>Den Tagesabschluss Ihrer Registrierkasse tippen Sie vom Bon ab oder lesen die Kassendaten ein.</Empty>} columns={[
          { key: 'date', label: 'Tag', type: 'date', width: 110 }, { key: 'number', label: 'Nummer', render: (r) => <>Z {r.number}{r.cancelled ? <span className="ml-2"><Badge>storniert</Badge></span> : null}</> }, { key: 'register', label: 'Kasse', wide: true }, { key: 'source', label: 'Herkunft', wide: true, render: (r) => <span className="text-muted">{r.source === 'typed' ? 'eingetragen' : formats[r.source]}</span> },
          { key: 'cards', label: 'Nicht bar', type: 'money', wide: true, width: 120, value: (r) => r.payments.filter((p) => p.type !== 'Bar').reduce((n, p) => n + p.amount, 0) }, { key: 'total', label: 'Gesamt', type: 'money', width: 120, total: true },
        ]} />
      </Card>
      {open && <Sheet open title={`Z-Bericht ${open.number}`} hint={`${formatDate(open.date)}${open.register ? `, ${open.register}` : ''}`} onClose={() => setOpen(null)}>
        <div className="grid gap-5">
          <Facts items={open.cases.map((c, i) => [caseLabel(c), <span key={i} className="block text-right tabular-nums">{formatEuro(c.gross)}</span>])} />
          <div><h3 className="font-semibold mb-1">Zahlungen</h3><Facts items={open.payments.map((p, i) => [p.name || paymentTypes[p.type], <span key={i} className="block text-right tabular-nums">{formatEuro(p.amount)}</span>])} /></div>
          {open.documentId && <div><Button href={documentUrl(client.id, open.documentId, true)}>Kassendaten herunterladen</Button></div>}
        </div>
      </Sheet>}
      {dialog === 'typed' && <ReportDialog book={book} next={data?.rows.find((r) => !r.cancelled)} onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog book={book} onClose={() => setDialog(null)} />}
    </>
  )
}

const cases: { key: string; type: CaseType; rate: number; label: string; more?: true; out?: true }[] = [
  { key: 'full', type: 'Umsatz', rate: 19, label: 'Umsatz 19 %' }, { key: 'reduced', type: 'Umsatz', rate: 7, label: 'Umsatz 7 %' },
  { key: 'tips', type: 'TrinkgeldAN', rate: 0, label: 'Trinkgeld für das Personal', more: true }, { key: 'free', type: 'Umsatz', rate: 0, label: 'Umsatz ohne Steuer', more: true },
  { key: 'sold', type: 'MehrzweckgutscheinKauf', rate: 0, label: 'Gutscheine verkauft', more: true }, { key: 'used', type: 'MehrzweckgutscheinEinloesung', rate: 0, label: 'Gutscheine eingelöst', more: true, out: true },
]
const cardKinds: { type: PaymentType; label: string }[] = [{ type: 'ECKarte', label: 'EC-Karte' }, { type: 'Kreditkarte', label: 'Kreditkarte' }, { type: 'ElZahlungsdienstleister', label: 'Zahlungsdienst' }]

/** The figures of the paper strip. Cash is what is left after the cards, and can be corrected. */
function ReportDialog({ book, next, onClose }: { book: Book; next?: Report; onClose: () => void }) {
  const client = useClient()
  const [register, setRegister] = useState(next?.register ?? '')
  const [number, setNumber] = useState(next && /^\d+$/.test(next.number) ? String(Number(next.number) + 1) : '')
  const [date, setDate] = useState<string | null>(today())
  const [amounts, setAmounts] = useState<Record<string, number | null>>({})
  const [cards, setCards] = useState<Partial<Record<PaymentType, number | null>>>({})
  const [typedCash, setCash] = useState<number | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.cash.saveReport.useMutation({ success: 'Z-Bericht eingetragen', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const total = cases.reduce((n, c) => n + (amounts[c.key] ?? 0) * (c.out ? -1 : 1), 0)
  const card = Object.values(cards).reduce<number>((n, a) => n + (a ?? 0), 0)
  const cash = typedCash ?? total - card
  const set = (key: string) => (v: number | null) => (setAmounts({ ...amounts, [key]: v }), setError(null))
  const field = (c: (typeof cases)[number]) => <Field key={c.key} label={c.label}><MoneyInput value={amounts[c.key]} onChange={set(c.key)} /></Field>
  return (
    <Dialog open title="Z-Bericht eintragen" hint="Die Beträge stehen auf dem Tagesabschluss Ihrer Kasse." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="report" busy={save.isPending}>Eintragen</Button></>}>
      <Form id="report" className="grid gap-4" onSubmit={() => date && save.mutate({ clientId: client.id, bookId: book.id, report: { register, number, date, cases: cases.map((c) => ({ type: c.type, rate: c.rate, gross: (amounts[c.key] ?? 0) * (c.out ? -1 : 1) })), payments: [{ type: 'Bar', name: 'Bar', amount: cash }, ...cardKinds.map((k) => ({ type: k.type, name: k.label, amount: cards[k.type] ?? 0 }))] } })}>
        <Fields columns={3}>
          <Field label="Nummer (Z)" error={error?.field === 'number' && error.message}><TextInput autoFocus={!number} inputMode="numeric" value={number} onChange={(v) => (setNumber(v), setError(null))} /></Field>
          <Field label="Tag" error={error?.field === 'date' && error.message}><DateInput value={date} onChange={(v) => (setDate(v), setError(null))} /></Field>
          <Field label="Name der Kasse"><TextInput placeholder="nur bei mehreren" value={register} onChange={setRegister} /></Field>
        </Fields>
        <Fields>{cases.filter((c) => !c.more).map(field)}</Fields>
        <Details label="Trinkgeld, Gutscheine, steuerfreie Umsätze"><Fields>{cases.filter((c) => c.more).map(field)}</Fields></Details>
        <Fields>
          {cardKinds.map((k) => <Field key={k.type} label={`Bezahlt mit ${k.label}`}><MoneyInput value={cards[k.type]} onChange={(v) => (setCards({ ...cards, [k.type]: v }), setError(null))} /></Field>)}
          <Field label="Bar" hint="Ergibt sich aus Umsatz minus Karten."><MoneyInput value={cash} onChange={(v) => (setCash(v), setError(null))} /></Field>
        </Fields>
        <div className="flex justify-between rounded-lg bg-sunken px-4 py-3 font-semibold"><span>Summe</span><span className={cx('tabular-nums', cash + card !== total && 'text-bad')}>{formatEuro(total)}</span></div>
        {error && !['number', 'date'].includes(error.field ?? '') && <Callout tone="bad" title={error.message} />}
      </Form>
    </Dialog>
  )
}
