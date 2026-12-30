import { useEffect, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate, makeDate, today, year } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { papers } from '~/core/tax/notices/paper.ts'
import { periodLabel, periodsOf } from '~/core/vat/periods.ts'
import { dueTitle, taxNames } from '~/server/modules/taxes/states.ts'
import { api, type Out, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, cx, DateInput, Details, Dialog, DropZone, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput, toast } from '../../kit/index.ts'
import type { Due } from './Account.tsx'

type Kind = 'assessment' | 'interest' | 'fee'
const kinds = { assessment: 'Steuer', interest: 'Zinsen', fee: 'Säumnis- oder Verspätungszuschlag' } as const
const firstTax = (client: ReturnType<typeof useClient>): Due['tax'] => (client.corporation ? 'kst' : client.legalForm === 'privat' ? 'est' : 'gewst')

/** Months, quarters and the special prepayment of a year; '' is the whole year. */
const periods = (inYear: number, tax: Due['tax']) => [
  { value: '', label: 'Ganzes Jahr' },
  ...(tax === 'ust' ? [{ value: `${inYear}-S`, label: 'Sondervorauszahlung' }] : []),
  ...[...periodsOf(inYear, 'quarter'), ...(tax === 'ust' || tax === 'lsta' ? periodsOf(inYear, 'month') : [])].map((p) => ({ value: p, label: periodLabel(p) })),
]

/** `charge`: the row a late payment penalty is entered for. */
export function DueDialog({ charge, onClose }: { charge?: Due; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({
    tax: charge?.tax ?? firstTax(client), kind: (charge ? 'fee' : 'assessment') as Kind, year: charge?.year ?? year(today()) - 1, period: charge ? (charge.period ?? (charge.quarter ? `${charge.year}-Q${charge.quarter}` : '')) : '',
    due: (charge ? today() : makeDate(year(today()), 12, 31)) as string | null, main: charge?.charge ?? (null as number | null), note: '', town: (charge ? charge.town : client.city) ?? '', townSure: Boolean(charge),
  })
  const save = api.taxes.saveDue.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={charge ? 'Säumniszuschlag eintragen' : 'Einzelnen Betrag erfassen'} hint={charge ? `${charge.title}. Vorgeschlagen ist der errechnete Betrag, es zählt der des Finanzamts.` : 'Für Beträge ohne Bescheid und Anmeldung in diesem Programm'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="due" busy={save.isPending}>Speichern</Button></>}>
      <Form id="due" className="grid gap-4" onSubmit={() => form.due && save.mutate({ clientId: client.id, ...form, period: form.period || null, due: form.due, main: form.main ?? 0, note: form.note || null })}>
        <Fields>
          <Field label="Steuer"><Select value={form.tax} onChange={(tax) => setForm({ ...form, tax, period: '' })} options={taxNames} /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => setForm({ ...form, kind })} options={kinds} /></Field>
          <Field label="Jahr"><NumberInput digits={0} value={form.year} onChange={(y) => y && setForm({ ...form, year: y, period: '' })} /></Field>
          <Field label="Zeitraum"><Select value={form.period} onChange={(period) => setForm({ ...form, period })} options={periods(form.year, form.tax)} /></Field>
          <Field label="Fällig am"><DateInput value={form.due} onChange={(due) => setForm({ ...form, due })} /></Field>
          <Field label="Betrag" hint="Erstattung mit Minus"><MoneyInput value={form.main} onChange={(main) => setForm({ ...form, main })} /></Field>
          {form.tax === 'gewst' && <TownField value={form.town} sure={form.townSure} onChange={(town, townSure) => setForm({ ...form, town, townSure })} />}
          <Field label="Notiz"><TextInput value={form.note} onChange={(note) => setForm({ ...form, note })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

interface Line {
  tax: Due['tax']
  kind: Kind
  year: number
  period: string
  due: string | null
  amount: number | null
  soli?: number
  church?: number
  paid: number | null
  paidOn: string | null
  /** Trade tax: who asks for it. */
  town: string
  townSure?: boolean
  /** Whether amounts without a town are those of this one. */
  unnamed?: 'same' | 'other'
}
const titleOf = (l: Line) => dueTitle({ ...l, quarter: null, period: l.period || null, town: l.tax === 'gewst' ? l.town : '' })
type Read = Out<'taxes', 'readStatement'>
type Compared = Out<'taxes', 'compareStatement'>['lines'][number]
const kindName = (paper: Read['paper']) => (paper ? papers[paper] : null)

/** The statement, a reminder or a notice of the tax office, read from the file or typed in, and laid beside what is known here. */
export function StatementDialog({ documentId = null, onClose }: { documentId?: number | null; onClose: () => void }) {
  const client = useClient()
  const empty = (before?: Line): Line => ({ tax: before?.tax ?? (client.vatPeriod === 'none' ? firstTax(client) : 'ust'), kind: 'assessment', year: before?.year ?? year(today()), period: '', due: null, amount: null, paid: null, paidOn: null, town: before?.town ?? client.city ?? '', townSure: before?.townSure })
  const [date, setDate] = useState<string | null>(today())
  const [lines, setLines] = useState<Line[]>([])
  const [opened, setOpened] = useState<number | null>(null)
  const [read, setRead] = useState<Read | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const change = (n: number, part: Partial<Line>) => setLines(lines.map((l, i) => (i === n ? { ...l, ...part } : l)))
  const parse = api.taxes.readStatement.useMutation()
  const stored = (api.taxes.documents.use({ clientId: client.id }).data ?? []).filter((d) => d.kind === 'assessment').slice(0, 5)
  const open = async (id: number) => {
    setBusy(true)
    setProblem(null)
    try {
      const r = await parse.mutateAsync({ clientId: client.id, documentId: id })
      setRead(r)
      setDate(r.date)
      setLines(r.lines.map((l) => ({ ...l, town: l.town ?? '', year: Number(l.period.slice(0, 4)), period: l.period.length === 4 ? '' : l.period })))
    } catch (e) {
      setProblem((e as Error).message)
    }
    setBusy(false)
  }
  const begun = useRef(false)
  useEffect(() => {
    if (!documentId || begun.current) return
    begun.current = true
    void open(documentId)
  })
  const send = async (files: File[]) => {
    setBusy(true)
    try {
      await open((await upload<{ id: number }>(`taxes/${client.id}/assessment-file`, files.slice(0, 1))).id)
    } catch (e) {
      toast((e as Error).message, 'bad')
      setBusy(false)
    }
  }
  const complete = lines.flatMap((l, n) => (l.due !== null && l.amount !== null ? [{ n, line: { ...l, due: l.due, amount: l.amount, paid: l.paid ?? 0, period: l.period || String(l.year) } }] : []))
  const ready = complete.map(({ line: { year: _, ...l } }) => l)
  const compared = api.taxes.compareStatement.use(ready.length && date ? { clientId: client.id, lines: ready, open: read?.open ?? false, whole: read?.paper === 'statement', date } : false, { keepPrevious: true })
  const besideOf = (n: number): Compared | undefined => compared.data?.lines[complete.findIndex((c) => c.n === n)]
  const towns = [...new Set(lines.flatMap((l) => (l.tax === 'gewst' && l.town ? [l.town] : [])))]
  const setTown = (town: string, part: Partial<Line>) => setLines(lines.map((l) => (l.tax === 'gewst' && l.town === town ? { ...l, ...part } : l)))
  const unnamedOf = (town: string) => lines.flatMap((l, n) => (l.town === town && besideOf(n)?.state === 'unnamed' ? [`${titleOf({ ...l, town: '' })}: ${formatEuro(besideOf(n)!.amount ?? 0)}`] : []))
  const save = api.taxes.saveStatement.useMutation({
    success: (r) => [r.added && `${r.added} neu`, r.changed && `${r.changed} abweichend`, r.same && `${r.same} stimmen überein`, r.payments && `${r.payments} Zahlungen`].filter(Boolean).join(', ') || 'Gespeichert', onSuccess: onClose,
  })
  const notice = read?.paper === 'prepayment' || read?.paper === 'interest' ? read.paper : null
  const submit = () => date && save.mutate({ clientId: client.id, date, lines: ready, open: read?.open ?? false, paper: notice })
  const turn = () => setLines(lines.map((l) => ({ ...l, amount: l.amount === null ? null : -l.amount || 0, ...(l.soli !== undefined && { soli: -l.soli || 0 }), ...(l.church !== undefined && { church: -l.church || 0 }), paid: l.paid === null ? null : -l.paid || 0 })))
  return (
    <Dialog open size="lg" onClose={onClose} title="Schreiben des Finanzamts eintragen" hint="Kontoauszug, Mahnung, Vorauszahlungs- oder Zinsbescheid. Was hier fehlt, kommt dazu. Ein anderer Betrag wird als Abweichung eingetragen."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="statement" disabled={!ready.length || !date} busy={save.isPending}>{ready.length ? `${ready.length} ${ready.length === 1 ? 'Zeile' : 'Zeilen'} speichern` : 'Speichern'}</Button></>}>
      <Form id="statement" className="grid gap-4" onSubmit={submit}>
        {!read && <DropZone compact busy={busy} multiple={false} accept="application/pdf,image/*" onFiles={(files) => void send(files)}>PDF oder Scan hierher ziehen oder auswählen</DropZone>}
        {!read && !busy && stored.length > 0 && <Details label="Schon in den Dokumenten"><div className="grid gap-1">{stored.map((d) => <button key={d.id} type="button" className="text-left text-accent hover:underline" onClick={() => void open(d.id)}>{d.title ?? d.name}{d.date && <span className="text-muted">, {formatDate(d.date)}</span>}</button>)}</div></Details>}
        {problem && <Callout tone="warn">{problem}</Callout>}
        {read && <ReadHint read={read} clientId={client.id} />}
        <Field label={read && read.paper !== 'statement' ? 'Datum des Schreibens' : 'Stand des Auszugs'} className="max-w-60" hint={date ? undefined : 'Nicht sicher zu lesen, bitte eintragen'}><DateInput value={date} onChange={setDate} /></Field>
        {towns.map((town) => (
          <div key={town} className="grid gap-4">
            {!lines.find((l) => l.town === town)?.townSure && <TownDoubt name={town} onPick={(name) => setTown(town, { town: name, townSure: true })} />}
            <UnnamedQuestion town={town} items={unnamedOf(town)} onAnswer={(unnamed) => setTown(town, { unnamed })} />
          </div>
        ))}
        {lines.length > 0 && (
          <ul className="border-t border-line">
            {lines.map((l, n) => (
              <li key={n} className="border-b border-line">
                <div className="flex items-start gap-1">
                  <button type="button" className="flex-1 min-w-0 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_110px_110px] gap-x-4 py-2 text-left" aria-expanded={opened === n} onClick={() => setOpened(opened === n ? null : n)}>
                    <span className="min-w-0"><span className="font-medium">{titleOf(l)}</span><Beside line={l} own={besideOf(n)} unpaid={read?.open ?? false} /></span>
                    <span className="max-md:hidden text-muted">{l.due ? formatDate(l.due) : 'ohne Datum'}</span>
                    <span className="text-right tabular-nums">{l.amount === null ? <span className="text-bad">Betrag fehlt</span> : formatEuro(l.amount)}</span>
                  </button>
                  <Button size="sm" look="quiet" icon={X} aria-label="Zeile entfernen" onClick={() => (setLines(lines.filter((_, i) => i !== n)), setOpened(null))} />
                </div>
                {opened === n && <LineFields line={l} onChange={(part) => change(n, part)} />}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <Button icon={Plus} onClick={() => (setLines([...lines, empty(lines.at(-1))]), setOpened(lines.length))}>Zeile</Button>
          {read && lines.some((l) => (l.amount ?? 0) < 0) && <Button onClick={turn}>Vorzeichen umkehren</Button>}
        </div>
        {compared.data && compared.data.missing.length > 0 && (
          <Callout tone="warn" title="Nur in Ihrem Steuerkonto">
            <p>Diese Beträge stehen hier, aber nicht im Auszug. Bitte klären Sie sie mit dem Finanzamt.</p>
            <ul className="mt-2 grid gap-1">{compared.data.missing.map((m, i) => <li key={i} className="flex justify-between gap-4"><span>{m.title}, fällig {formatDate(m.due)}</span><span className="tabular-nums">{formatEuro(m.amount)}</span></li>)}</ul>
          </Callout>
        )}
        {read && read.unclear.length > 0 && <Callout title="Nicht zugeordnet"><ul className="grid gap-1">{read.unclear.map((text, i) => <li key={i} className="break-words">{text}</li>)}</ul></Callout>}
      </Form>
    </Dialog>
  )
}

function ReadHint({ read: r, clientId }: { read: Read; clientId: number }) {
  if (r.paper === 'assessment') return <Callout tone="warn" title="Das ist ein Steuerbescheid">Er gehört zu den Bescheiden. Dort prüft das Programm ihn gegen die Erklärung und trägt die Frist ein. <Link className="text-accent hover:underline" href={`~/m/${clientId}/bescheide/neu`}>Bescheide öffnen</Link></Callout>
  if (!r.lines.length) return <Callout tone="warn">{r.paper ? `Erkannt als ${kindName(r.paper)}, aber keine Zeile war sicher zu lesen.` : 'Die Art des Schreibens war nicht zu erkennen.'} Bitte tragen Sie die Zeilen von Hand ein.</Callout>
  return (
    <>
      <Callout title={`${kindName(r.paper)}: ${r.lines.length} ${r.lines.length === 1 ? 'Zeile' : 'Zeilen'} gelesen`}>
        Bitte mit dem Schreiben vergleichen. Zum Ändern eine Zeile anklicken.
        {r.turned && ' Im Schreiben steht Minus für Beträge, die zu zahlen sind. Das zeigt der Vergleich mit Ihrem Konto, die Vorzeichen sind deshalb umgekehrt.'}
        {r.open && ' Das Schreiben nennt nur, was offen ist. Zahlungen, die hier schon stehen, bleiben unverändert.'}
      </Callout>
      {r.difference !== null && r.difference !== 0 && <Callout tone="warn">Die Summe im Schreiben weicht um {formatEuro(Math.abs(r.difference))} von den gelesenen Zeilen ab. Es fehlt eine Zeile, oder ein Betrag ist falsch gelesen.</Callout>}
    </>
  )
}

/** What the own account says to a line. */
function Beside({ line, own, unpaid }: { line: Line; own: Compared | undefined; unpaid: boolean }) {
  if (!own) return null
  const settled = own.open === 0 && own.paidOn ? `, hier bezahlt am ${formatDate(own.paidOn)}` : ''
  const [tone, words] = own.state === 'town' ? ['text-bad', 'Hier steht schon ein Betrag einer Gemeinde. Bitte tragen Sie die Gemeinde ein.'] : own.state === 'unnamed' ? ['text-bad', `Hier ohne Gemeinde: ${formatEuro(own.amount ?? 0)}`] : own.state === 'same' ? ['text-good', 'Stimmt mit Ihrem Konto überein'] : own.state === 'new' ? ['text-muted', own.charge === null ? 'Neu' : `Neu, hier errechnet: ${formatEuro(own.charge)}`]
    : unpaid ? ['text-bad', `Hier offen: ${formatEuro(own.open)}${settled}`] : own.amount !== line.amount ? ['text-bad', `Hier: ${formatEuro(own.amount ?? 0)}`] : ['text-bad', `Hier gezahlt: ${formatEuro(own.paid)}`]
  return <span className={cx('block text-sm', tone)}>{words}</span>
}

const TownInput = ({ value, onChange }: { value: string; onChange: (town: string) => void }) => <Field label="Gemeinde" hint={value ? undefined : 'Wer die Gewerbesteuer verlangt'}><TextInput value={value} maxLength={80} onChange={onChange} /></Field>

/** Who asks for the trade tax. `sure`: chosen from those the name can mean. */
export function TownField({ value, sure, onChange }: { value: string; sure?: boolean; onChange: (town: string, sure: boolean) => void }) {
  return (
    <div className="grid gap-2 content-start">
      <TownInput value={value} onChange={(town) => onChange(town, false)} />
      {!sure && value && <TownDoubt name={value} onPick={(town) => onChange(town, true)} />}
    </div>
  )
}
/** "Halle" can be several towns: asks which one, and shows nothing for a name that is clear. */
export function TownDoubt({ name, onPick }: { name: string; onPick: (town: string) => void }) {
  const { data } = api.taxes.town.use({ clientId: useClient().id, name }, { keepPrevious: false })
  if (!data?.choices.length) return null
  return <Field label={`Welche Gemeinde ist mit „${name}“ gemeint?`}><Select value={null} onChange={onPick} options={data.choices.map((value) => ({ value, label: value }))} /></Field>
}
/** Amounts that got onto the tax account without a town: are they those of the one that writes now? */
export function UnnamedQuestion({ town, items, onAnswer }: { town: string; items: string[]; onAnswer: (answer: 'same' | 'other') => void }) {
  if (!items.length) return null
  return (
    <Callout tone="warn" title={`Gehört das zu ${town}?`} actions={<><Button size="sm" onClick={() => onAnswer('same')}>Ja</Button><Button size="sm" onClick={() => onAnswer('other')}>Nein, zu einer anderen Gemeinde</Button></>}>
      <p>Das ist hier ohne Gemeinde eingetragen:</p>
      <ul className="mt-1 grid gap-0.5">{items.map((text) => <li key={text}>{text}</li>)}</ul>
    </Callout>
  )
}

function LineFields({ line: l, onChange }: { line: Line; onChange: (part: Partial<Line>) => void }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pb-4">
      <Field label="Steuer"><Select value={l.tax} onChange={(tax) => onChange({ tax, period: '', soli: undefined, church: undefined })} options={taxNames} /></Field>
      <Field label="Art"><Select value={l.kind} onChange={(kind) => onChange({ kind })} options={kinds} /></Field>
      <Field label="Jahr"><NumberInput digits={0} value={l.year} onChange={(y) => y && y > 2014 && y < 2100 && onChange({ year: y, period: '' })} /></Field>
      <Field label="Zeitraum"><Select value={l.period} onChange={(period) => onChange({ period })} options={periods(l.year, l.tax)} /></Field>
      <Field label="Fällig am"><DateInput value={l.due} onChange={(due) => onChange({ due })} /></Field>
      <Field label="Betrag" hint={l.soli || l.church ? `Darin Solidaritätszuschlag ${formatEuro(l.soli ?? 0)}, Kirchensteuer ${formatEuro(l.church ?? 0)}` : undefined}><MoneyInput value={l.amount} onChange={(amount) => onChange({ amount })} /></Field>
      <Field label="Davon gezahlt"><MoneyInput value={l.paid} onChange={(paid) => onChange({ paid })} /></Field>
      <Field label="Gezahlt am"><DateInput value={l.paidOn} onChange={(paidOn) => onChange({ paidOn })} /></Field>
      {l.tax === 'gewst' && <TownInput value={l.town} onChange={(town) => onChange({ town, townSure: false, unnamed: undefined })} />}
    </div>
  )
}
