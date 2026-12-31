import { useRef, useState } from 'react'
import { Camera, FileText, Plus, Trash2, Undo2 } from 'lucide-react'
import { cashLimit } from '~/core/cash/limit.ts'
import { addDays, diffDays, formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type ApiError, documentUrl, upload } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, Combobox, confirm, CostInput, cx, DateInput, Details, Dialog, Facts, Field, Fields, Form, MoneyInput, Segmented, Select, Sheet, TaxKeyInput, TextInput, toast } from '../../kit/index.ts'
import { useSettled } from '../booking/useLineHelp.ts'
import type { Book, Line, Template } from './shared.ts'

type Way = 'in' | 'out'
interface Part {
  template: number | null
  account: string | null
  taxKey: string | null
  text: string
  /** null on the first part: it takes the rest. */
  amount: number | null
}
const firstPart: Part = { template: null, account: null, taxKey: null, text: '', amount: null }

/** New lines and lines of an open day. After saving it can stay open for the next receipt. */
export function EntrySheet({ book, line, way: startWay = 'out', onClose }: { book: Book; line?: Line; way?: Way; onClose: () => void }) {
  const client = useClient()
  const accountant = useCan('rewe:read')
  const templates = api.cash.templates.use({ clientId: client.id }).data ?? []
  const [way, setWay] = useState<Way>(line ? (line.amount > 0 ? 'in' : 'out') : startWay)
  const [amount, setAmount] = useState<number | null>(line ? Math.abs(line.amount) : null)
  const [text, setText] = useState(line?.text ?? '')
  const [date, setDate] = useState<string | null>(line?.date ?? today())
  const [receipt, setReceipt] = useState(line?.receipt ?? '')
  const [costCenter, setCostCenter] = useState(line?.costCenter ?? null)
  const [parts, setParts] = useState<Part[]>(() => line?.splits.map((s, i) => ({ template: null, account: s.account, taxKey: s.taxKey, text: s.text ?? '', amount: i === 0 ? null : Math.abs(s.amount) })) ?? [firstPart])
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const stay = useRef(false)
  const amountInput = useRef<HTMLDivElement>(null)
  const invoices = api.cash.openInvoices.use(way === 'in' ? { clientId: client.id } : false)

  const sign = way === 'in' ? 1 : -1
  const others = parts.slice(1).reduce((n, p) => n + (p.amount ?? 0), 0)
  const first = (amount ?? 0) - others
  const own = templates.filter((t) => t.direction === way)
  const change = (index: number, part: Partial<Part>) => (setParts(parts.map((p, i) => (i === index ? { ...p, ...part } : p))), setError(null))
  const names = new Set(templates.map((t) => t.name))
  const choose = (t: Template) => {
    change(0, { template: t.id, account: t.account, taxKey: t.taxKey })
    if (!text || names.has(text)) setText(t.name)
    if (t.costCenter) setCostCenter(t.costCenter)
    amountInput.current?.querySelector('input')?.focus()
  }
  const turn = (next: Way) => {
    setWay(next)
    setParts([firstPart])
    if (names.has(text)) setText('')
  }

  const typed = date && date >= cashLimit.from && first > 0 ? JSON.stringify({ date, text, receipt: receipt || null, documentId: line?.documentId ?? null, splits: parts.map((p, i) => ({ account: p.account, taxKey: p.taxKey, amount: sign * (i === 0 ? first : (p.amount ?? 0)) })) }) : ''
  const settled = useSettled(typed)
  const limit = api.cash.limitCheck.use(settled ? { clientId: client.id, bookId: book.id, id: line?.id, entry: JSON.parse(settled) } : false).data

  const save = api.cash.saveEntry.useMutation({
    success: line ? 'Geändert' : 'Eingetragen',
    onError: (e) => (setError(e), true),
    onSuccess: async (id) => {
      if (file) await upload(`cash/${client.id}/entries/${id}/receipt`, [file]).catch((e: Error) => toast(`Der Eintrag ist gespeichert, der Beleg nicht: ${e.message}`, 'bad'))
      if (!stay.current) return onClose()
      stay.current = false
      setAmount(null); setText(''); setReceipt(''); setFile(null); setParts([firstPart]); setError(null)
      amountInput.current?.querySelector('input')?.focus()
    },
  })
  const submit = () => {
    if (!amount || !date) return toast(amount ? 'Das Datum fehlt.' : 'Der Betrag fehlt.', 'bad')
    if (first <= 0) return toast('Die Teilbeträge sind höher als der ganze Betrag.', 'bad')
    const splits = parts.map((p, i) => ({ account: p.account, taxKey: p.taxKey, amount: sign * (i === 0 ? first : (p.amount ?? 0)), ...(p.text || (parts.length > 1 && p.template) ? { text: p.text || own.find((t) => t.id === p.template)?.name } : {}) }))
    save.mutate({ clientId: client.id, id: line?.id, bookId: book.id, entry: { date, amount: sign * amount, text, receipt: receipt || null, splits, costCenter, documentId: line?.documentId ?? null } })
  }
  const remove = api.cash.removeEntry.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const late = !line && date && diffDays(date, today()) > 1
  const problem = (field: string) => error?.field === field && error.message

  return (
    <Sheet open onClose={onClose} title={line ? 'Eintrag ändern' : way === 'in' ? 'Einnahme' : 'Ausgabe'} hint={`${book.name}, Bestand ${formatEuro(book.balance)}`} footer={<>
      {line && <Button look="danger" icon={Trash2} aria-label="Eintrag löschen" className="mr-auto" onClick={async () => { if (await confirm({ title: 'Eintrag löschen?', text: 'Der Tag ist noch offen. Im Protokoll bleibt vermerkt, was hier stand.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: line.id }) }} />}
      {!line && <Button onClick={() => (stay.current = true, submit())} busy={save.isPending && stay.current}>Speichern und nächster</Button>}
      <Button look="primary" type="submit" form="cash-entry" busy={save.isPending && !stay.current}>Speichern</Button></>}>
      <Form id="cash-entry" className="grid gap-4" onSubmit={submit}>
        <div><Segmented value={way} onChange={turn} items={[{ value: 'in', label: 'Einnahme' }, { value: 'out', label: 'Ausgabe' }]} /></div>
        <div ref={amountInput}><Field label="Betrag in Euro" error={problem('amount')}><MoneyInput autoFocus className="h-14! text-2xl! font-semibold" value={amount} onChange={(v) => (setAmount(v), setError(null))} /></Field></div>
        {typed && limit && <Callout tone="warn" title="Mehr als 10.000 € in bar">{limit}</Callout>}
        <div className="flex flex-wrap gap-2" role="group" aria-label="Wofür">
          {own.map((t) => <button key={t.id} type="button" aria-pressed={parts[0]!.template === t.id} onClick={() => choose(t)} className={cx('h-[34px] pointer-coarse:h-[42px] px-3 rounded-full border font-medium transition-colors', parts[0]!.template === t.id ? 'bg-accent-soft border-accent text-accent' : 'border-line-strong hover:bg-hover')}>{t.name}</button>)}
        </div>
        <Field label="Wofür" error={problem('text')}><TextInput value={text} onChange={setText} placeholder={way === 'in' ? 'Tageseinnahme' : 'Zum Beispiel: Blumen für die Tische'} /></Field>
        {way === 'in' && Boolean(invoices.data?.length) && <Field label="Kunde zahlt eine Rechnung">
          <Combobox value="" placeholder="Name oder Rechnungsnummer" options={invoices.data!.map((o, i) => ({ value: String(i), label: `${o.doc1 ?? 'ohne Nummer'} ${o.name}`, note: formatEuro(o.open) }))} onChange={(v) => {
            const item = invoices.data![Number(v)]
            if (!item || v === '') return
            setAmount(item.open); setText(`Rechnung ${item.doc1 ?? ''} bar bezahlt, ${item.name}`.replace('  ', ' ')); setReceipt(item.doc1 ?? '')
            setParts([{ ...firstPart, account: item.account }])
          }} />
        </Field>}
        <Fields>
          <Field label="Datum" error={problem('date')} hint={late ? 'Bitte künftig am selben Tag eintragen: Bargeld ist täglich festzuhalten (§ 146 Abs. 1 AO).' : undefined}><DateInput value={date} onChange={(v) => (setDate(v), setError(null))} /></Field>
          <Field label="Belegnummer" hint="Leer: die laufende Nummer der Kasse."><TextInput value={receipt} onChange={setReceipt} /></Field>
        </Fields>
        {line?.documentId ? <div><Button icon={FileText} href={documentUrl(client.id, line.documentId)}>Beleg ansehen</Button></div> : <ReceiptPicker file={file} onFile={setFile} />}

        {parts.length > 1 && (
          <div className="grid gap-2">
            <div className="text-sm font-medium text-muted">Aufteilung</div>
            {parts.map((p, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1fr)_110px_34px] gap-2 items-center">
                {own.some((t) => t.id === p.template) || !p.account ? <Select aria-label="Wofür" value={p.template} empty="Die Kanzlei ordnet zu" options={own.map((t) => ({ value: t.id, label: t.name }))} onChange={(id) => { const t = own.find((x) => x.id === Number(id)); change(i, { template: t?.id ?? null, account: t?.account ?? null, taxKey: t?.taxKey ?? null, text: t?.name ?? '' }) }} /> : <span className="truncate">Konto {p.account}</span>}
                {i === 0 ? <span className="text-right pr-3">{formatCents(first)}</span> : <MoneyInput aria-label="Teilbetrag" value={p.amount} onChange={(v) => change(i, { amount: v })} />}
                {i > 0 && <Button look="quiet" icon={Trash2} aria-label="Teil entfernen" onClick={() => setParts(parts.filter((_, k) => k !== i))} />}
              </div>
            ))}
          </div>
        )}
        <div><Button size="sm" icon={Plus} onClick={() => setParts([...parts, { ...firstPart }])}>Betrag aufteilen, zum Beispiel 7 % und 19 %</Button></div>

        {accountant ? (
          <Details label="Konto und Steuer" open={Boolean(line) || !own.some((t) => t.id === parts[0]!.template)}>
            <div className="grid gap-3">
              {parts.map((p, i) => <Fields key={i} columns={2}>
                <Field label={parts.length > 1 ? `Gegenkonto für ${formatCents(i === 0 ? first : (p.amount ?? 0))}` : 'Gegenkonto'} error={i === 0 && (problem('account') || problem('contra'))}><AccountInput value={p.account} onChange={(v) => change(i, { account: v || null, template: null })} /></Field>
                <Field label="Steuerschlüssel" error={i === 0 && problem('taxKey')}><TaxKeyInput value={p.taxKey} onChange={(v) => change(i, { taxKey: v || null })} /></Field>
              </Fields>)}
              <Fields><Field label="Kostenstelle"><CostInput dimension={1} value={costCenter} onChange={(v) => setCostCenter(v || null)} /></Field></Fields>
              {!parts[0]!.account && <p className="text-muted">Ohne Konto wartet die Zeile nach dem Abschluss, bis jemand sie zuordnet.</p>}
            </div>
          </Details>
        ) : !parts[0]!.account && text && <p className="text-muted">Nichts Passendes dabei? Einfach beschreiben, die Kanzlei ordnet es zu.</p>}
        {error && !['amount', 'text', 'date', 'account', 'contra', 'taxKey'].includes(error.field ?? '') && <Callout tone="bad" title={error.message} />}
        {way === 'in' && (amount ?? 0) >= 10_000_00 && !(typed && limit) && <Callout tone="warn" title="Bargeld ab 10.000 €">Wer mit Waren handelt, muss den Zahler jetzt feststellen: Ausweis zeigen lassen und Kopie aufbewahren (§§ 8, 10 bis 12 GwG).</Callout>}
      </Form>
    </Sheet>
  )
}

function ReceiptPicker({ file, onFile }: { file: File | null; onFile: (file: File | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="flex items-center gap-2 min-w-0">
      <Button icon={Camera} onClick={() => input.current?.click()}>{file ? 'Anderer Beleg' : 'Beleg fotografieren oder anhängen'}</Button>
      {file && <><span className="truncate text-muted">{file.name}</span><Button look="quiet" icon={Trash2} aria-label="Beleg entfernen" onClick={() => onFile(null)} /></>}
      <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" onChange={(e) => (onFile(e.target.files?.[0] ?? null), (e.target.value = ''))} />
    </div>
  )
}

/** A line that can no longer be edited: what it was, its account, taking it back. */
export function LineSheet({ book, line, onClose }: { book: Book; line: Line; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const accountant = useCan('rewe:read')
  const [splits, setSplits] = useState(line.splits.map(({ name: _, ...s }) => s))
  const [costCenter, setCostCenter] = useState(line.costCenter)
  const [reversing, setReversing] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const assign = api.cash.assign.useMutation({ success: (r) => (r?.lines ? 'Zugeordnet und gebucht' : 'Zugeordnet'), onSuccess: (r) => (r?.error && toast(r.error, 'bad'), onClose()) })
  const remove = api.cash.removeEntry.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const mayAssign = mayWrite && accountant && !line.transferredAt && line.kind !== 'reversal' && Boolean(line.closingId)
  const open = !line.closingId
  const attach = async () => {
    setBusy(true)
    await upload(`cash/${client.id}/entries/${line.id}/receipt`, [file!]).then(() => (toast('Beleg angehängt'), onClose())).catch((e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <Sheet open onClose={onClose} title={line.text} hint={`${line.number ? `Nr. ${line.number}, ` : ''}${formatDate(line.date)}, ${formatEuro(Math.abs(line.amount))} ${line.amount < 0 ? 'Ausgabe' : 'Einnahme'}`} footer={mayWrite && <>
      {open ? <Button look="danger" icon={Trash2} onClick={async () => { if (await confirm({ title: 'Eintrag löschen?', text: line.kind === 'report' ? 'Der Z-Bericht wird mit gelöscht und kann neu erfasst werden.' : 'Der Tag ist noch offen, die Zeile kann neu erfasst werden.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: line.id }) }}>Löschen</Button> : !line.reversed && line.kind !== 'reversal' && <Button icon={Undo2} onClick={() => setReversing(true)}>Stornieren</Button>}
      {mayAssign && <Button look="primary" busy={assign.isPending} onClick={() => assign.mutate({ clientId: client.id, bookId: book.id, id: line.id, splits, costCenter })}>Zuordnung speichern</Button>}
    </>}>
      <div className="grid gap-5">
        {line.reversed && <Callout title="Diese Zeile ist storniert">Die Gegenzeile steht weiter unten im Kassenbuch.</Callout>}
        <Facts items={[['Bestand danach', formatEuro(line.balance)], ['Belegnummer', line.receipt], ['Grund', line.reason], ['Buchführung', line.transferredAt ? <Badge key="b" tone="good">gebucht</Badge> : line.closingId ? <Badge key="b" tone="warn">{line.splits.some((s) => !s.account) ? 'Konto fehlt' : 'wartet'}</Badge> : 'nach dem Tagesabschluss']]} />
        {mayAssign ? (
          <div className="grid gap-3">
            {splits.map((s, i) => <Fields key={i}>
              <Field label={`${s.text ?? 'Gegenkonto'}, ${formatEuro(s.amount)}`}><AccountInput value={s.account} onChange={(v) => setSplits(splits.map((x, k) => (k === i ? { ...x, account: v || null } : x)))} /></Field>
              <Field label="Steuerschlüssel"><TaxKeyInput value={s.taxKey} onChange={(v) => setSplits(splits.map((x, k) => (k === i ? { ...x, taxKey: v || null } : x)))} /></Field>
            </Fields>)}
            <Fields><Field label="Kostenstelle"><CostInput dimension={1} value={costCenter} onChange={(v) => setCostCenter(v || null)} /></Field></Fields>
          </div>
        ) : <Facts items={line.splits.map((s) => [s.text ?? s.name ?? 'Noch nicht zugeordnet', <span key="a" className="flex justify-between gap-4"><span className="text-muted">{s.account} {s.text ? s.name : ''}</span><span>{formatCents(s.amount)}</span></span>])} />}
        {line.documentId ? <div><Button icon={FileText} href={documentUrl(client.id, line.documentId)}>{line.kind === 'report' ? 'Kassendaten herunterladen' : 'Beleg ansehen'}</Button></div> : mayWrite && line.kind !== 'reversal' && <div className="grid gap-2 justify-items-start"><ReceiptPicker file={file} onFile={setFile} />{file && <Button look="primary" busy={busy} onClick={() => void attach()}>Beleg anhängen</Button>}</div>}
      </div>
      {reversing && <ReverseDialog book={book} line={line} onClose={() => setReversing(false)} onDone={onClose} />}
    </Sheet>
  )
}

function ReverseDialog({ book, line, onClose, onDone }: { book: Book; line: Line; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(() => (book.closedTo && book.closedTo >= today() ? addDays(book.closedTo, 1) : today()))
  const [reason, setReason] = useState('')
  const reverse = api.cash.reverseEntry.useMutation({ success: 'Storniert', onSuccess: onDone })
  return (
    <Dialog open size="sm" title={`Nr. ${line.number} stornieren`} hint="Die alte Zeile bleibt stehen, eine Gegenzeile hebt sie auf. Danach erfassen Sie den richtigen Betrag neu." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="reverse" busy={reverse.isPending}>Stornieren</Button></>}>
      <Form id="reverse" className="grid gap-3.5" onSubmit={() => date && reverse.mutate({ clientId: client.id, bookId: book.id, id: line.id, date, reason })}>
        <Field label="Grund"><TextInput autoFocus placeholder="Betrag falsch abgelesen" value={reason} onChange={setReason} /></Field>
        <Field label="Datum der Gegenzeile"><DateInput value={date} onChange={setDate} /></Field>
      </Form>
    </Dialog>
  )
}
