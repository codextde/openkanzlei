import { useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, FileText, Plus, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { activities, activityLabel, computeLine, editionOf, type FeeLineInput, findActivity, lawLabel, lineKinds, type LineKind, postage, timeFee, totals } from '~/core/practice/fee.ts'
import { formatMinutes, parseMinutes } from '~/core/practice/schedule.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Button, Callout, Checkbox, Combobox, confirm, cx, DateInput, Dialog, Facts, Field, Fields, Form, Menu, Money, MoneyInput, NumberInput, Select, Sheet, Spinner, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { InvoiceState } from './Fees.tsx'
import { Actions, Heading } from './parts.tsx'

type Detail = Out<'practice', 'invoice'>
const methods = { transfer: 'Überweisung', debit: 'Lastschrift', cash: 'Bar', setoff: 'Verrechnung', writeoff: 'Ausbuchen' } as const
const methodName = (m: string) => (m === 'books' ? 'Buchhaltung' : (methods[m as keyof typeof methods] ?? m))

export function InvoiceSheet({ id, onClose, onOpen }: { id: number; onClose: () => void; onOpen: (id: number) => void }) {
  const { data, error } = api.practice.invoice.use({ id }, { keepPrevious: false })
  if (!data) return <Sheet open size="xl" onClose={onClose} title="Rechnung">{error ? error.message : <Spinner />}</Sheet>
  return data.row.status === 'draft' ? <Draft key={id} data={data} onClose={onClose} /> : <Issued data={data} onClose={onClose} onOpen={onOpen} />
}

function Issued({ data, onClose, onOpen }: { data: Detail; onClose: () => void; onOpen: (id: number) => void }) {
  const { row: r } = data
  const me = useMe()
  const mayWrite = useCan('kanzlei:write')
  const [dialog, setDialog] = useState<'pay' | 'mail' | 'correct' | null>(null)
  const file = fileUrl(`/practice/invoices/${r.id}/file`)
  const block = api.practice.blockDunning.useMutation({ success: (_, i) => (i.blocked ? 'Wird nicht gemahnt.' : 'Wird wieder gemahnt.') })
  const sent = api.practice.markSent.useMutation({ success: 'Als verschickt eingetragen.' })
  const undo = api.practice.undoPayment.useMutation({ success: 'Zahlung zurückgenommen.' })
  return (
    <>
      <Sheet open size="lg" onClose={onClose} title={`${r.kind === 'invoice' ? r.title : r.kind === 'advance' ? 'Vorschussrechnung' : 'Rechnungskorrektur'} ${r.number}`} hint={`${r.clientNumber} ${r.clientName}`}
        footer={<Actions>
          {mayWrite && r.kind !== 'credit' && !r.cancelledBy && <Menu trigger={(p) => <Button {...p}>Weitere Schritte</Button>} items={[{ label: 'Korrigieren oder stornieren', onSelect: () => setDialog('correct') }, { label: r.dunningBlocked ? 'Wieder mahnen' : 'Nicht mahnen', onSelect: () => block.mutate({ id: r.id, blocked: !r.dunningBlocked }) }, !r.sentAt && { label: 'Per Post verschickt', onSelect: () => sent.mutate({ ids: [r.id] }) }, r.eFormat && { label: 'E-Rechnung (XML)', href: `${file}?xml=1` }]} />}
          {mayWrite && <Button onClick={() => setDialog('mail')}>{r.sentAt ? 'Noch einmal mailen' : 'Per E-Mail senden'}</Button>}
          <Button icon={FileText} href={file}>PDF</Button>
          {mayWrite && r.open > 0 && r.kind !== 'credit' && <Button look="primary" onClick={() => setDialog('pay')}>Zahlung eintragen</Button>}
        </Actions>}>
        <div className="grid gap-5">
          <div className="flex flex-wrap items-center gap-3"><InvoiceState row={r} />{r.dunningBlocked ? <span className="text-sm text-muted">Mahnsperre</span> : null}{!r.sentAt && r.kind !== 'credit' && <span className="text-sm text-warn">Noch nicht verschickt. Erst mit der Berechnung wird die Vergütung einforderbar (§ 9 StBVV).</span>}</div>
          {r.cancelsNumber && <Callout actions={<Button size="sm" onClick={() => onOpen(r.cancels!)}>Öffnen</Button>}>Korrigiert die Rechnung {r.cancelsNumber}.</Callout>}
          <div className="border border-line rounded-lg overflow-hidden">
            <table className="grid-table"><tbody>
              {data.lines.map((l) => <tr key={l.id}><td className="py-1.5!">{l.text}{(l.law || l.detail) && <div className="text-sm text-muted">{[l.law, l.detail].filter(Boolean).join(' · ')}</div>}</td><td className="text-right whitespace-nowrap align-top pt-2!"><Money cents={l.amount} signed /></td></tr>)}
            </tbody><tfoot>
              <tr><td>Rechnungsbetrag<span className="font-normal text-muted ml-2">netto {formatCents(r.net)}, Umsatzsteuer {formatCents(r.vat)}</span></td><td className="text-right"><Money cents={r.gross} signed /></td></tr>
            </tfoot></table>
          </div>
          <Facts columns={2} items={[['Datum', formatDate(r.date)], ['Fällig', r.kind === 'credit' ? null : formatDate(r.due)], ['Verschickt', r.sentAt && `${formatDate(r.sentAt.slice(0, 10))}, ${r.sentTo ?? ''}`], ['Zahlweise', r.kind === 'credit' ? null : r.payment === 'debit' ? 'Lastschrift' : 'Überweisung'], ['Vorschüsse', r.deducted ? formatEuro(r.deducted) : null], ['Noch offen', r.kind === 'credit' ? null : formatEuro(Math.max(0, r.open))], ['Guthaben', r.open < 0 && r.kind !== 'credit' ? formatEuro(-r.open) : null]]} />
        </div>
        {data.corrections.length > 0 && <><Heading>Korrekturen</Heading>{data.corrections.map((x) => <button key={x.id} type="button" className="flex w-full justify-between py-1.5 hover:text-accent" onClick={() => onOpen(x.id)}><span>{x.number}<span className="text-muted ml-2">{formatDate(x.date)}</span></span><Money cents={x.gross} signed /></button>)}</>}
        {data.payments.length > 0 && (
          <><Heading>Zahlungen</Heading>
            <ul>{data.payments.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-1 border-b border-line last:border-0 min-h-9"><span>{formatDate(p.date)}<span className="text-muted ml-2">{methodName(p.method)}{p.note ? `, ${p.note}` : ''}</span></span><span className="flex items-center gap-2"><Money cents={p.amount} signed />{mayWrite && p.amount > 0 && <Button size="sm" look="quiet" onClick={async () => (await confirm({ title: 'Zahlung zurücknehmen?', text: `${formatEuro(p.amount)} vom ${formatDate(p.date)}. Der Betrag ist danach wieder offen.`, action: 'Zurücknehmen', danger: true })) && undo.mutate({ paymentId: p.id, note: p.method === 'debit' ? 'Lastschrift zurückgegeben' : 'Eintrag war falsch' })}>Zurücknehmen</Button>}</span></li>)}</ul></>
        )}
      </Sheet>
      {dialog === 'pay' && <PayDialog id={r.id} open={r.open} chief={me.chief} onClose={() => setDialog(null)} />}
      {dialog === 'mail' && <MailDialog id={r.id} to={data.client.billEmail ?? ''} onClose={() => setDialog(null)} />}
      {dialog === 'correct' && <CorrectDialog id={r.id} number={r.number!} onClose={() => setDialog(null)} onDone={onOpen} />}
    </>
  )
}

function PayDialog({ id, open, chief, onClose }: { id: number; open: number; chief: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ date: today() as string | null, amount: open as number | null, method: 'transfer' as keyof typeof methods, note: '' })
  const save = api.practice.payInvoice.useMutation({ success: (o) => (o.open > 0 ? `Gespeichert. Noch offen: ${formatEuro(o.open)}` : 'Rechnung ist bezahlt.'), onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Zahlung eintragen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="pay" look="primary" busy={save.isPending} disabled={!form.amount || !form.date}>Eintragen</Button></>}>
      <Form id="pay" className="grid gap-3.5" onSubmit={() => form.amount && form.date && save.mutate({ id, date: form.date, amount: form.amount, method: form.method, note: form.note || null })}>
        <Field label="Betrag"><MoneyInput autoFocus value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field>
        <Field label="Eingang am"><DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} /></Field>
        <Field label="Weg"><Select value={form.method} onChange={(method) => setForm({ ...form, method })} options={Object.entries(methods).filter(([m]) => chief || m !== 'writeoff').map(([value, label]) => ({ value: value as keyof typeof methods, label }))} /></Field>
        <Field label="Notiz"><TextInput value={form.note} onChange={(note) => setForm({ ...form, note })} /></Field>
      </Form>
    </Dialog>
  )
}
function MailDialog({ id, to: initial, onClose }: { id: number; to: string; onClose: () => void }) {
  const [to, setTo] = useState(initial)
  const [error, setError] = useState('')
  const send = api.practice.mailInvoice.useMutation({ success: 'Rechnung verschickt.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Rechnung per E-Mail" footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="mail" look="primary" busy={send.isPending}>Senden</Button></>}>
      <Form id="mail" onSubmit={() => send.mutate({ id, to })}><Field label="An" error={error}><TextInput autoFocus type="email" value={to} onChange={(v) => (setTo(v), setError(''))} /></Field></Form>
    </Dialog>
  )
}
function CorrectDialog({ id, number, onClose, onDone }: { id: number; number: string; onClose: () => void; onDone: (id: number) => void }) {
  const [whole, setWhole] = useState(true)
  const [net, setNet] = useState<number | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const save = api.practice.correctInvoice.useMutation({ success: 'Korrektur ausgestellt.', onSuccess: (o) => (onClose(), onDone(o.id)), onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open onClose={onClose} title={`Rechnung ${number} korrigieren`} hint="Es entsteht eine eigene Rechnungskorrektur mit fortlaufender Nummer." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="correct" look="primary" busy={save.isPending} disabled={!whole && !net}>Korrektur ausstellen</Button></>}>
      <Form id="correct" className="grid gap-3.5" onSubmit={() => save.mutate({ id, net: whole ? null : net, text })}>
        {error && <Callout tone="bad">{error}</Callout>}
        <Switch checked={whole} onChange={setWhole} label="Vollständig stornieren" hint="Zeiten und Auslagen sind danach wieder offen und lassen sich neu abrechnen." />
        {!whole && <Field label="Gutschrift netto"><MoneyInput value={net} onChange={setNet} /></Field>}
        <Field label="Grund"><TextInput value={text} onChange={(v) => (setText(v), setError(''))} placeholder="Gegenstandswert war zu hoch angesetzt" /></Field>
      </Form>
    </Dialog>
  )
}

interface EditLine extends FeeLineInput {
  key: number
}
let nextKey = 1
function Draft({ data, onClose }: { data: Detail; onClose: () => void }) {
  const { row: r } = data
  const mayWrite = useCan('kanzlei:write')
  const [form, setForm] = useState({ title: r.title, date: r.date as string | null, due: r.due as string | null, serviceFrom: r.serviceFrom, serviceTo: r.serviceTo, intro: r.intro ?? '', closing: r.closing ?? '', postage: Boolean(r.postage), timesheet: Boolean(r.timesheet), payment: r.payment })
  const [lines, setLines] = useState<EditLine[]>(() => data.lines.filter((l) => l.kind !== 'postage').map((l) => ({ key: nextKey++, engagementId: l.engagementId, kind: l.kind as LineKind, service: l.service, text: l.text, value: l.value, rate: l.rate, hectares: l.hectares, quantity: l.quantity, minutes: l.minutes, period: l.period, ordered: l.ordered })))
  const [advanceIds, setAdvanceIds] = useState(data.deductions.map((d) => d.id))
  const [editing, setEditing] = useState<number | null>(null)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const problems = api.practice.invoiceProblems.use({ id: r.id })
  const computed = useMemo(() => lines.map((l) => computeLine(l)), [lines])
  const extra = form.postage && r.kind === 'invoice' ? postage(computed) : { amount: 0, matters: 0 }
  const sums = totals([...computed.map((l) => l.amount), extra.amount], r.vatRate)
  // Paid advances taken off by this draft are no longer in the list of open ones.
  const advances = [...data.advances, ...data.deductions.filter((d) => !data.advances.some((a) => a.id === d.id)).map((d) => ({ id: d.id, number: d.number, gross: d.net + d.vat }))]
  const taken = advances.filter((a) => advanceIds.includes(a.id)).reduce((n, a) => n + a.gross, 0)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setDirty(true), setError(''))
  const change = (key: number, next: Partial<EditLine>) => (setLines(lines.map((l) => (l.key === key ? { ...l, ...next } : l))), setDirty(true), setError(''))
  const fail = { onError: (e: Error) => (setError(e.message), true) }
  const save = api.practice.saveInvoice.useMutation({ onSuccess: () => setDirty(false), ...fail })
  const issue = api.practice.issueInvoices.useMutation({ success: 'Rechnung ausgestellt.', ...fail })
  const remove = api.practice.removeInvoices.useMutation({ success: 'Entwurf gelöscht. Zeiten und Auslagen sind wieder offen.', onSuccess: onClose })
  const input = () => ({ id: r.id, ...form, date: form.date ?? today(), due: form.due ?? today(), serviceFrom: form.serviceFrom ?? form.date ?? today(), serviceTo: form.serviceTo ?? form.date ?? today(), lines: lines.map(({ key: _, ...l }) => l), advanceIds })
  const add = (kind: LineKind) => {
    const key = nextKey++
    const engagementId = lines.at(-1)?.engagementId ?? data.client.engagements[0]?.id ?? null
    setLines([...lines, { key, kind, engagementId, ordered: data.client.engagements.find((e) => e.id === engagementId)?.ordered ?? form.serviceFrom, text: '', quantity: 1, value: null, rate: null, minutes: kind === 'hours' ? 60 : null }])
    setEditing(key)
    setDirty(true)
  }
  const move = (index: number, by: number) => {
    const next = [...lines]
    const [line] = next.splice(index, 1)
    next.splice(index + by, 0, line!)
    setLines(next)
    setDirty(true)
  }
  const send = async () => {
    try {
      if (dirty) await save.mutateAsync(input())
      if (await confirm({ title: 'Rechnung ausstellen?', text: `${formatEuro(sums.gross - taken)} an ${r.clientName}. Danach ändert nur noch eine Korrektur etwas.`, action: 'Ausstellen' })) issue.mutate({ ids: [r.id] })
    } catch {
      // The message is already in the callout.
    }
  }
  useEffect(() => setError(''), [lines.length])
  const warnings = [...new Set(computed.flatMap((l) => l.warnings.map((w) => `${l.text || 'Position'}: ${w}`)))]
  return (
    <Sheet open size="xl" onClose={async () => (!dirty || (await confirm({ title: 'Änderungen verwerfen?', text: 'Der Entwurf bleibt, wie er zuletzt gespeichert wurde.', action: 'Verwerfen', danger: true }))) && onClose()} title={`Entwurf für ${r.clientName}`} hint={r.kind === 'advance' ? 'Vorschussrechnung' : 'Die Nummer kommt beim Ausstellen.'}
      footer={<Actions><Button look="quiet" icon={Trash2} aria-label="Entwurf löschen" onClick={async () => (await confirm({ title: 'Entwurf löschen?', text: 'Zeiten und Auslagen sind danach wieder offen.', action: 'Löschen', danger: true })) && remove.mutate({ ids: [r.id] })} /><Button icon={FileText} onClick={async () => (dirty && (await save.mutateAsync(input()).catch(() => null)), window.open(fileUrl(`/practice/invoices/${r.id}/file`), '_blank'))}>Vorschau</Button>{mayWrite && <Button disabled={!dirty} busy={save.isPending} onClick={() => save.mutate(input())}>Speichern</Button>}{mayWrite && <Button look="primary" busy={issue.isPending} disabled={lines.length === 0} onClick={send}>Ausstellen</Button>}</Actions>}>
      <div className="grid grid-cols-1 gap-5">
        {error && <Callout tone="bad">{error}</Callout>}
        {!dirty && (problems.data?.length ?? 0) > 0 && <Callout tone="warn" title="So lässt sich die Rechnung noch nicht ausstellen">{problems.data!.map((p) => <div key={p}>{p}</div>)}</Callout>}
        {warnings.length > 0 && <Callout tone="warn">{warnings.map((w) => <div key={w}>{w}</div>)}</Callout>}
        <Fields columns={4}>
          <Field label="Rechnungsdatum"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
          <Field label="Fällig am"><DateInput value={form.due} onChange={(due) => set({ due })} /></Field>
          <Field label="Leistung von"><DateInput value={form.serviceFrom} onChange={(serviceFrom) => set({ serviceFrom })} /></Field>
          <Field label="Leistung bis"><DateInput value={form.serviceTo} onChange={(serviceTo) => set({ serviceTo })} /></Field>
        </Fields>
        <div className="border border-line rounded-lg">
          <table className="grid-table"><tbody>
            {lines.map((l, n) => {
              const c = computed[n]!
              return editing === l.key ? (
                <tr key={l.key}><td colSpan={3} className="p-3! h-auto!"><LineEditor line={l} engagements={data.client.engagements} onChange={(next) => change(l.key, next)} onDone={() => setEditing(null)} /></td></tr>
              ) : (
                <tr key={l.key} tabIndex={0} className="is-row cursor-pointer" onClick={(e) => !(e.target as HTMLElement).closest('button') && setEditing(l.key)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && setEditing(l.key)}>
                  <td className="py-1.5!">{l.text || <span className="text-faint">Ohne Text</span>}<div className={cx('text-sm', c.warnings.length ? 'text-warn' : 'text-muted')}>{[c.law, c.detail].filter(Boolean).join(' · ')}</div></td>
                  <td className="text-right whitespace-nowrap sm:w-28"><Money cents={c.amount} /></td>
                  <td className="sm:w-28"><div className="flex justify-end"><Button className="max-sm:hidden" look="quiet" size="sm" icon={ArrowUp} aria-label="Nach oben" disabled={n === 0} onClick={() => move(n, -1)} /><Button className="max-sm:hidden" look="quiet" size="sm" icon={ArrowDown} aria-label="Nach unten" disabled={n === lines.length - 1} onClick={() => move(n, 1)} /><Button look="quiet" size="sm" icon={Trash2} aria-label="Position entfernen" onClick={() => (setLines(lines.filter((x) => x.key !== l.key)), setDirty(true))} /></div></td>
                </tr>
              )
            })}
            {extra.amount > 0 && <tr><td className="text-muted">Post- und Telekommunikation, pauschal (§ 16 StBVV){extra.matters > 1 ? `, ${extra.matters} Angelegenheiten` : ''}</td><td className="text-right"><Money cents={extra.amount} /></td><td /></tr>}
            {lines.length === 0 && <tr><td colSpan={3} className="text-muted">Noch keine Position.</td></tr>}
          </tbody></table>
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-t border-line">
            {(Object.keys(lineKinds) as LineKind[]).map((k) => <Button key={k} size="sm" icon={Plus} onClick={() => add(k)}>{lineKinds[k]}</Button>)}
          </div>
        </div>
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid gap-3.5 content-start">
            <Field label="Anfang"><TextArea rows={2} value={form.intro} onChange={(intro) => set({ intro })} /></Field>
            <Field label="Schluss"><TextArea rows={2} value={form.closing} onChange={(closing) => set({ closing })} /></Field>
            <div>
              {r.kind === 'invoice' && <Checkbox label="Pauschale für Post und Telekommunikation" checked={form.postage} onChange={(v) => set({ postage: v })} />}
              {data.times.length > 0 && <Checkbox label={`Leistungsnachweis anhängen (${data.times.length} Zeiten, ${formatMinutes(data.times.reduce((n, t) => n + t.minutes, 0))} Stunden)`} checked={form.timesheet} onChange={(v) => set({ timesheet: v })} />}
              <Checkbox label={`Per Lastschrift einziehen${data.client.mandateRef ? '' : ' (Mandat fehlt)'}`} disabled={!data.client.mandateRef} checked={form.payment === 'debit'} onChange={(v) => set({ payment: v ? 'debit' : 'transfer' })} />
            </div>
          </div>
          <div className="grid gap-3 content-start">
            {advances.length > 0 && r.kind === 'invoice' && <div><div className="text-sm font-medium text-muted">Bezahlte Vorschüsse abziehen</div>{advances.map((a) => <Checkbox key={a.id} label={`${a.number}, ${formatEuro(a.gross)}`} checked={advanceIds.includes(a.id)} onChange={(on) => (setAdvanceIds(on ? [...advanceIds, a.id] : advanceIds.filter((x) => x !== a.id)), setDirty(true))} />)}</div>}
            <Facts items={[['Netto', formatEuro(sums.net)], [`Umsatzsteuer ${r.vatRate} %`, formatEuro(sums.vat)], ['Rechnungsbetrag', <b key="g" className="font-semibold">{formatEuro(sums.gross)}</b>], ['Vorschüsse', taken ? `−${formatEuro(taken)}` : null], ['Zu zahlen', taken ? <b key="z" className="font-semibold">{formatEuro(sums.gross - taken)}</b> : null]]} />
          </div>
        </div>
      </div>
    </Sheet>
  )
}

const options = activities.map((a) => ({ value: a.id, label: a.label, note: `${lawLabel(a.id)}${a.table ? `, Tabelle ${a.table === 'Da' ? 'D' : a.table}` : ''}` }))
function LineEditor({ line: l, engagements, onChange, onDone }: { line: EditLine; engagements: Detail['client']['engagements']; onChange: (next: Partial<EditLine>) => void; onDone: () => void }) {
  const edition = editionOf(l.ordered, l.period)
  const a = l.service ? findActivity(l.service, edition) : undefined
  const time = timeFee(edition)
  const unit = time.minutes === 30 ? 'halbe Stunde' : 'Viertelstunde'
  const [duration, setDuration] = useState(l.minutes ? formatMinutes(l.minutes) : '')
  const c = computeLine(l)
  const long = (text: string) => parseMinutes(text) ?? (/^\d+:\d\d$/.test(text) ? Number(text.split(':')[0]) * 60 + Number(text.split(':')[1]) : /^\d+([.,]\d+)?$/.test(text) ? Math.round(Number(text.replace(',', '.')) * 60) : null)
  const range = a?.time ? `${formatCents(time.min)} bis ${formatCents(time.max)} € je ${unit}` : a?.per ? `${formatCents(a.min!)} bis ${formatCents(a.max!)} € je ${a.per}` : a ? `Rahmen ${a.min!.toLocaleString('de-DE')} bis ${a.max!.toLocaleString('de-DE')} Zehntel` : undefined
  return (
    <Form className="grid gap-3" onSubmit={onDone}>
      <Fields columns={2}>
        {l.kind === 'stbvv' && <Field label="Gebühr"><Combobox options={options} value={l.service} placeholder="Paragraf oder Wort" onChange={(service) => onChange({ service, rate: null, text: l.text && l.text !== activityLabel(l.service ?? '') ? l.text : activityLabel(service), minutes: activities.find((x) => x.id === service)?.time ? (l.minutes ?? 60) : null })} /></Field>}
        <Field label="Text auf der Rechnung" className={l.kind === 'stbvv' ? '' : 'sm:col-span-2'}><TextInput autoFocus={l.kind !== 'stbvv'} value={l.text} onChange={(text) => onChange({ text })} /></Field>
      </Fields>
      <Fields columns={4}>
        {l.kind === 'stbvv' && a?.table && a.table !== 'Da' && <Field label="Gegenstandswert" hint={a.value}><MoneyInput value={l.value} onChange={(value) => onChange({ value })} /></Field>}
        {l.kind === 'stbvv' && (a?.table === 'D' || a?.table === 'Da') && <Field label="Hektar"><NumberInput value={l.hectares} onChange={(hectares) => onChange({ hectares })} /></Field>}
        {l.kind === 'stbvv' && a && (a.table ? <Field label="Zehntel" hint={range}><NumberInput value={l.rate} placeholder={`Mitte ${((a.min! + a.max!) / 2).toLocaleString('de-DE')}`} onChange={(rate) => onChange({ rate })} /></Field> : <Field label={a.time ? `Je ${unit}` : 'Betrag'} hint={range}><MoneyInput value={l.rate} onChange={(rate) => onChange({ rate })} /></Field>)}
        {(l.kind === 'hours' || a?.time) && <Field label="Stunden"><TextInput className="text-right" value={duration} placeholder="1:30" onChange={(v) => (setDuration(v), onChange({ minutes: long(v.trim()) ?? 0 }))} /></Field>}
        {l.kind === 'hours' && <Field label="Stundensatz"><MoneyInput value={l.rate} onChange={(rate) => onChange({ rate })} /></Field>}
        {(l.kind === 'flat' || l.kind === 'expense') && <Field label="Betrag netto"><MoneyInput value={l.rate} onChange={(rate) => onChange({ rate })} /></Field>}
        {l.kind !== 'hours' && !a?.time && <Field label={a?.per ? `Anzahl` : 'Menge'}><NumberInput value={l.quantity} onChange={(q) => onChange({ quantity: q ?? 1 })} /></Field>}
        <Field label="Auftrag"><Select value={l.engagementId ?? undefined} empty="Kein Auftrag" options={engagements.map((e) => ({ value: e.id, label: e.title }))} onChange={(id) => onChange({ engagementId: Number(id) || null, ordered: engagements.find((e) => e.id === Number(id))?.ordered ?? l.ordered })} /></Field>
        {l.kind === 'stbvv' && <Field label="Auftrag vom" hint={edition === '2025-07-01' ? 'StBVV seit 01.07.2025' : 'StBVV bis 30.06.2025 (§ 41)'}><DateInput value={l.ordered ?? null} onChange={(ordered) => onChange({ ordered })} /></Field>}
      </Fields>
      <div className="flex flex-wrap items-center justify-between gap-3"><span className="text-sm text-muted">{[c.law, c.detail].filter(Boolean).join(' · ')}</span><span className="flex items-center gap-3"><b className="font-semibold">{formatEuro(c.amount)}</b><Button type="submit" size="sm">Fertig</Button></span></div>
    </Form>
  )
}
