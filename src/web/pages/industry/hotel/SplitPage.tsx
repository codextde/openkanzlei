import { useState } from 'react'
import { Split as SplitIcon, Undo2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { type SplitInput, type SplitKind, splitKinds } from '~/core/industry/hotel/split.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { AccountInput, Button, Card, Checkbox, confirm, DateInput, Empty, Field, Fields, Form, Money, MoneyInput, NumberInput, Segmented, Spacer, Split, Table, TextInput, Toolbar } from '../../../kit/index.ts'
import { Tools, useHotel } from './shared.tsx'

type Booked = Out<'industry', 'hotelSplits'>[number]
type Line = Out<'industry', 'hotelSplitPreview'>['lines'][number]

const hints: Record<SplitKind, string> = {
  takings: 'Bruttobeträge vom Kassenbericht. Speisen im Haus sind ab 2026 mit 7 % zu versteuern, Getränke immer mit 19 %.',
  breakfast: 'Ein Preis für Speisen und Getränke. Ohne eigene Kalkulation gelten 30 % als Getränke (Abschnitt 10.1 Abs. 12 UStAE).',
  inclusive: 'Buffet, Brunch oder All-inclusive zu einem Preis. Ohne eigene Kalkulation gelten 30 % als Getränke (Abschnitt 10.1 Abs. 12 UStAE).',
  package: 'Zimmer mit Frühstück und Extras zu einem Preis. Ohne eigene Kalkulation gelten 15 % als Leistungen zu 19 % (Abschnitt 12.16 Abs. 12 UStAE). Mittag- und Abendessen gehören nicht dazu und stehen gesondert.',
}
const empty = { food: null as number | null, away: null as number | null, drinks: null as number | null, gross: null as number | null, meals: null as number | null, share: null as number | null, newYearsEve: false }

export default function SplitPage() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const period = usePeriod()
  const { data: hotel, lodging } = useHotel()
  const [kind, setKind] = useState<SplitKind>('takings')
  const [date, setDate] = useState<string | null>(() => [today(), period.to].sort()[0]!)
  const [v, setV] = useState(empty)
  const [money, setMoney] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [doc1, setDoc1] = useState('')
  const set = (change: Partial<typeof empty>) => setV({ ...v, ...change })
  const common = { date: date ?? today(), gross: v.gross ?? 0, share: v.share }
  const input: SplitInput = kind === 'takings' ? { kind, date: common.date, food: v.food ?? 0, away: v.away ?? 0, drinks: v.drinks ?? 0, newYearsEve: v.newYearsEve && common.date === '2026-01-01' } : kind === 'package' ? { kind, ...common, meals: v.meals ?? 0 } : { kind, ...common }
  const filled = kind === 'takings' ? Boolean(v.food || v.away || v.drinks) : Boolean(v.gross)
  const preview = api.industry.hotelSplitPreview.use(date && filled ? { clientId: client.id, input } : false)
  const { data: booked } = api.industry.hotelSplits.use({ clientId: client.id, fiscalYearId: period.year.id })
  const book = api.industry.hotelSplitBook.useMutation({
    success: (r) => (r.cash ? 'Als eine Zeile ins Kassenbuch eingetragen' : 'Gebucht'),
    onSuccess: () => (setV(empty), setText(''), setDoc1('')),
  })
  const undo = api.industry.hotelSplitUndo.useMutation({ success: 'Zurückgenommen' })
  const account = money ?? hotel?.money ?? ''
  const rows = filled ? (preview.data?.lines ?? []) : []
  const takeBack = async (b: Booked) => {
    if (await confirm({ title: 'Aufteilung zurücknehmen?', text: 'Offene Buchungen werden gelöscht, festgeschriebene storniert.', action: 'Zurücknehmen' })) undo.mutate({ clientId: client.id, id: b.id })
  }
  const amount = (key: 'food' | 'away' | 'drinks' | 'gross' | 'meals', label: string, hint?: string) => <Field label={label} hint={hint}><MoneyInput value={v[key]} onChange={(n) => set({ [key]: n })} /></Field>
  return (
    <>
      <Toolbar>
        <Segmented<SplitKind> label="Art" value={kind} onChange={setKind} items={(Object.keys(splitKinds) as SplitKind[]).filter((k) => lodging || k !== 'package').map((k) => ({ value: k, label: { takings: 'Tag', breakfast: 'Frühstück', inclusive: 'Buffet', package: 'Paket' }[k] }))} />
        <Spacer /><Tools />
      </Toolbar>
      <Split wide side={
        <Card flush title="So wird gebucht">
          <Table<Line>
            rows={rows} rowKey={(l) => l.role} empty={<Empty icon={SplitIcon} title="Noch kein Betrag">Tragen Sie links einen Betrag ein.</Empty>}
            columns={[
              { key: 'account', label: 'Konto', sortable: false, render: (l) => <span className="block py-1">{l.account}<span className="block text-sm text-muted">{l.name}</span></span>, total: rows.length ? 'Summe' : undefined },
              { key: 'rate', label: 'Satz', type: 'number', sortable: false, render: (l) => `${l.rate} %` },
              { key: 'net', label: 'Netto', type: 'money', wide: true, sortable: false, total: rows.length > 0 },
              { key: 'tax', label: 'Steuer', type: 'money', sortable: false, total: rows.length > 0 },
              { key: 'gross', label: 'Brutto', type: 'money', sortable: false, total: rows.length > 0 },
            ]}
          />
        </Card>
      }>
        <Card>
          <Form className="grid gap-4" onSubmit={() => date && mayWrite && filled && book.mutate({ clientId: client.id, input, money: account, text: text || splitKinds[kind], doc1: doc1 || null })}>
            <p className="text-muted">{hints[kind]}</p>
            <Fields>
              <Field label="Datum"><DateInput value={date} onChange={setDate} reference={period.to} /></Field>
              {kind === 'takings' ? (<>{amount('food', 'Speisen im Haus')}{amount('away', 'Speisen zum Mitnehmen')}{amount('drinks', 'Getränke')}</>) : (
                <>
                  {amount('gross', kind === 'package' ? 'Paketpreis' : 'Gesamtpreis')}
                  {kind === 'package' && amount('meals', 'Davon Mittag- oder Abendessen', 'Zum üblichen Einzelpreis')}
                  <Field label="Eigener Anteil zu 19 %" hint={`Leer: ${kind === 'package' ? '15' : '30'} %`}><NumberInput value={v.share} onChange={(share) => set({ share })} /></Field>
                </>
              )}
            </Fields>
            {kind === 'takings' && date === '2026-01-01' && <Checkbox checked={v.newYearsEve} onChange={(newYearsEve) => set({ newYearsEve })} label="In der Silvesternacht serviert, noch mit 19 % (BMF vom 22.12.2025)" />}
            <Fields columns={3}>
              <Field label="Geld ging an"><AccountInput only="ledger" value={account} onChange={setMoney} /></Field>
              <Field label="Beleg"><TextInput value={doc1} maxLength={36} onChange={setDoc1} /></Field>
              <Field label="Text"><TextInput value={text} maxLength={60} placeholder={splitKinds[kind]} onChange={setText} /></Field>
            </Fields>
            {mayWrite && <div><Button look="primary" type="submit" disabled={!filled || !date || !rows.length} busy={book.isPending}>Buchen</Button></div>}
          </Form>
        </Card>
      </Split>
      {booked && booked.length > 0 && (
        <Card flush title={`Aufgeteilt in ${period.year.name}`}>
          <Table<Booked>
            rows={booked} rowKey={(b) => b.id}
            columns={[
              { key: 'date', label: 'Datum', type: 'date', width: 110 },
              { key: 'kind', label: 'Art', wide: true, render: (b) => splitKinds[b.kind] },
              { key: 'text', label: 'Text' },
              { key: 'doc1', label: 'Beleg', wide: true },
              { key: 'money', label: 'Geldkonto', wide: true },
              { key: 'gross', label: 'Brutto', type: 'money', render: (b) => <Money cents={b.gross} /> },
              { key: 'undo', label: '', sortable: false, className: 'text-right', render: (b) => mayWrite && <Button size="sm" look="quiet" icon={Undo2} aria-label={`Aufteilung vom ${formatDate(b.date)} über ${formatEuro(b.gross)} zurücknehmen`} onClick={() => void takeBack(b)} /> },
            ]}
          />
        </Card>
      )}
    </>
  )
}
