import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, FileText, LayoutTemplate, Lock, Plus, Settings2, Split as SplitIcon, X } from 'lucide-react'
import { flushSync } from 'react-dom'
import { useLocation, useSearchParams } from 'wouter'
import { formatMonth, today } from '~/core/dates.ts'
import type { EntryInput } from '~/core/ledger/types.ts'
import { formatCents, sum } from '~/core/money.ts'
import { api, type ApiError } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, cx, Menu, Page, Saldo, Split, stopAtUnread, toast } from '../../kit/index.ts'
import { BatchEntries, type RowActions } from './BatchEntries.tsx'
import { askCommit, BatchSheet } from './BatchSheet.tsx'
import { ControlTotal } from './ControlTotal.tsx'
import { DocumentPane, DocumentPicker } from './DocumentPicker.tsx'
import { EntryLine, type LineField, type LineHandle } from './EntryLine.tsx'
import { EntrySheet } from './EntrySheet.tsx'
import { Extras, useAbroad } from './Extras.tsx'
import { emptyLine, type EntryRow, fromEntry, hasExtras, isTouched, type Line, nextLine, type Suggestion, toEntry, withTemplate } from './line.ts'
import { useBookingOptions } from './options.ts'
import { alt, OptionsDialog } from './OptionsDialog.tsx'
import { Outcome } from './Outcome.tsx'
import { ReverseDialog } from './ReverseDialog.tsx'
import { DocumentSheet, entryCount } from './shared.tsx'
import { SplitDialog } from './SplitDialog.tsx'
import { TemplatePicker } from './TemplatePicker.tsx'
import { type UnknownPartner, useLineHelp } from './useLineHelp.ts'

type Open = 'batches' | 'options' | 'split' | 'template' | 'documents' | null

export default function Entry() {
  const client = useClient()
  const period = usePeriod()
  const mayCommit = useCan('rewe:commit')
  const [, navigate] = useLocation()
  const [params, setParams] = useSearchParams()
  const [options, setOptions] = useBookingOptions()
  const line = useRef<Line>(null!)
  line.current ??= emptyLine(period.month ? `${period.month}-01` : today() > period.year.end ? period.year.end : today() < period.year.start ? period.year.start : today())
  const [, render] = useState(0)
  /** Another line: its fields start afresh, without the text of the one before. */
  const [round, setRound] = useState(0)
  const set = useCallback((change: Partial<Line>) => {
    line.current = { ...line.current, ...change }
    render((n) => n + 1)
  }, [])
  const handle = useRef<LineHandle>(null)
  const list = useRef<HTMLDivElement>(null)
  const editing = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<Open>(null)
  const [extras, setExtras] = useState(false)
  const [detail, setDetail] = useState<number | null>(null)
  const [reversing, setReversing] = useState<EntryRow | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const [refused, setRefused] = useState<{ message: string; field?: string } | null>(null)
  const [unknown, setUnknown] = useState<UnknownPartner | null>(null)
  const [hint, setHint] = useState<string | null>(null)
  /** Parts of a document with several tax rates or accounts. */
  const [proposed, setProposed] = useState<Line[] | undefined>()
  const [lastId, setLastId] = useState<number | null>(null)

  // The batch: the one picked, or the newest open one of the month in view.
  const batches = api.ledger.batches.use({ clientId: client.id, fiscalYearId: period.year.id })
  const [picked, setPicked] = useState<number | null>(null)
  const wantedMonth = period.month ?? null
  const batch = useMemo(() => {
    const all = batches.data ?? []
    const byHand = all.filter((b) => b.status === 'open' && b.origin === 'manual' && (!wantedMonth || b.start.startsWith(wantedMonth)))
    return all.find((b) => b.id === picked) ?? byHand[0] ?? null
  }, [batches.data, picked, wantedMonth])
  useEffect(() => setPicked(null), [period.year.id, wantedMonth])
  const content = api.booking.batch.use(batch ? { clientId: client.id, id: batch.id } : false, { keepPrevious: false })
  const month = batch?.start.slice(0, 7) ?? wantedMonth
  const locked = batch?.status === 'committed'

  // A fresh line starts where the last entry of the batch stopped.
  const started = useRef<string | null>(null)
  useEffect(() => {
    const key = `${batch?.id ?? month}`
    if (started.current === key || batches.isPending || (batch && !content.data) || isTouched(line.current)) return
    started.current = key
    const last = content.data?.rows.find((r) => r.phase === 'run')
    const inMonth = month && !line.current.date.startsWith(month)
    set({ date: last?.date ?? (inMonth ? `${month}-01` : line.current.date), account: options.keepAccount ? (last?.account ?? '') : '', side: last?.side ?? 'S' })
  }, [batch, content.data, batches.isPending, month, options.keepAccount, set])

  useEffect(() => {
    if (matchMedia('(pointer: fine)').matches) handle.current?.focus('amount')
  }, [])

  const help = useLineHelp(line, set, options.autoFill)
  const problem = refused ?? help.preview?.problem ?? null

  const reset = (next?: Line) => {
    line.current = next ?? { ...emptyLine(line.current.date), account: options.keepAccount ? line.current.account : '', side: line.current.side }
    setRefused(null)
    setExtras(false)
    setUnknown(null)
    setHint(null)
    setProposed(undefined)
    help.reset()
    // Focus at once: whoever types blind must not lose a digit of the next amount.
    flushSync(() => setRound((n) => n + 1))
    handle.current?.focus('amount')
  }

  // Documents: ?beleg= puts the picture beside the line, booking goes on to the next one.
  const waiting = api.booking.waitingDocuments.use({ clientId: client.id })
  const documentId = line.current.documentId
  const position = waiting.data?.findIndex((d) => d.id === documentId) ?? -1
  const openDocument = useCallback((id: number | null) => setParams(id ? { beleg: String(id) } : {}, { replace: true }), [setParams])
  const stepDocument = (step: 1 | -1) => {
    const next = waiting.data?.[position + step]
    if (next) openDocument(next.id)
  }
  /** Settles now which document is next, because the list has lost the booked one by then. */
  const afterDocument = (id: number) => {
    const next = waiting.data?.[position + 1] ?? waiting.data?.find((d) => d.id !== id)
    return () => {
      openDocument(next?.id ?? null)
      if (!next) toast('Alle Belege sind gebucht')
    }
  }
  const wantedDocument = Number(params.get('beleg')) || null
  useEffect(() => {
    if (!wantedDocument || line.current.documentId === wantedDocument) return
    void help.fromDocument(wantedDocument).then(({ lines, unknown, hint }) => {
      const parts = lines.length > 1 ? lines : undefined
      const filled = parts ? { ...parts[0]!, amount: sum(parts.map((p) => p.amount ?? 0)), contra: '', taxKey: '', cost1: '', cost2: '' } : lines[0]!
      load(filled)
      setUnknown(unknown)
      setHint(hint)
      setProposed(parts)
      if (parts && !unknown) return setOpen('split')
      if (!unknown) handle.current?.focus(!filled.amount ? 'amount' : !filled.account ? 'account' : !filled.contra ? 'contra' : 'text')
    }, (e: Error) => (toast(e.message, 'bad'), openDocument(null)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedDocument])

  // ?buchung= opens an entry for changing, ?kopie= takes it as a pattern.
  const wantedEntry = Number(params.get('buchung') ?? params.get('kopie')) || null
  useEffect(() => {
    if (!wantedEntry) return
    const copy = params.has('kopie')
    void api.ledger.entry.call({ clientId: client.id, id: wantedEntry }).then(({ entry }) => {
      if (!copy) setPicked(entry.batchId)
      load(fromEntry(entry, copy || entry.journalNo !== null))
      setParams({}, { replace: true })
    }, (e: ApiError) => toast(e.message, 'bad'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedEntry])
  const backToLine = () => {
    setOpen(null)
    requestAnimationFrame(() => handle.current?.focus('amount'))
  }
  const load = (next: Line) => {
    reset(next)
    setExtras(hasExtras(next))
  }

  const savePartner = api.ledger.savePartner.useMutation()
  const partnerFromDocument = api.booking.partnerFromDocument.useMutation()
  const addPartner = async ({ name, kind }: UnknownPartner) => {
    let account: string
    if (documentId) account = await partnerFromDocument.mutateAsync({ clientId: client.id, id: documentId })
    else {
      account = await api.ledger.nextPartnerAccount.call({ clientId: client.id, kind })
      await savePartner.mutateAsync({ clientId: client.id, partner: { kind, name, account } })
    }
    set({ account })
    setUnknown(null)
    if (proposed) return setOpen('split')
    handle.current?.focus('contra')
  }

  const createBatch = api.ledger.createBatch.useMutation()
  const post = api.ledger.post.useMutation({ onError: () => true })
  const update = api.ledger.update.useMutation({ onError: () => true })
  const remove = api.ledger.remove.useMutation({ success: 'Buchung gelöscht' })
  const commit = api.ledger.commitBatch.useMutation({ success: (r) => `${entryCount(r.entries)} festgeschrieben`, onSuccess: () => setPicked(null) })

  /** Books entries into the current batch, or into a new one of the month of the first entry. */
  const book = async (entries: EntryInput[]): Promise<number> => {
    const target = month ?? entries[0]!.date.slice(0, 7)
    const batchId = batch && !locked ? batch.id : (await createBatch.mutateAsync({ clientId: client.id, month: target, name: `Buchungen ${formatMonth(target)}` })).id
    const { ids } = await post.mutateAsync({ clientId: client.id, batchId, entries })
    setPicked(batchId)
    return ids.at(-1)!
  }

  const focusProblem = (field = 'amount') => requestAnimationFrame(() => handle.current?.focus(field === 'dueDate' || field === 'doc2' ? 'second' : (field as LineField)))

  const submit = () => {
    if (stopAtUnread(editing.current)) return
    const typed = line.current
    const entry = toEntry(typed)
    if (!entry) {
      if (typed.currency && !typed.fxRate) return setRefused({ field: 'amount', message: `Der Kurs für ${typed.currency} fehlt noch.` })
      const missing: LineField = !typed.amount && !typed.discount ? 'amount' : !/^\d{4,9}$/.test(typed.contra) ? 'contra' : 'account'
      setRefused({ field: missing, message: { amount: 'Der Umsatz fehlt.', contra: 'Das Gegenkonto fehlt.', account: 'Das Konto fehlt.' }[missing as 'amount' | 'contra' | 'account'] })
      handle.current?.focus(missing)
      return
    }
    const known = help.knownProblem()
    if (known) {
      setRefused(known)
      focusProblem(known.field)
      return
    }
    // The line is free at once, so that nobody waits for the server; a refusal brings the text back.
    const send = typed.id ? update.mutateAsync({ clientId: client.id, id: typed.id, entry }).then(() => typed.id!) : book([{ ...entry, vatId: entry.vatId ?? help.vatId() }])
    const goOn = typed.documentId && !typed.id ? afterDocument(typed.documentId) : null
    reset(typed.id ? undefined : nextLine(typed, options))
    send.then(
      (id) => {
        setLastId(id)
        goOn?.()
      },
      (error: ApiError) => {
        line.current = typed
        setRound((n) => n + 1)
        setExtras(hasExtras(typed))
        setRefused({ message: error.message, field: error.field })
        focusProblem(error.field)
      },
    )
  }

  const clear = () => {
    if (wantedDocument) openDocument(null)
    reset()
  }
  const toList = () => list.current?.querySelector<HTMLElement>('tbody tr[tabindex="0"]')?.focus()
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return e.preventDefault(), submit()
    if (e.key === 'Escape' && isTouched(line.current)) return e.preventDefault(), clear()
    if (!e.altKey || e.ctrlKey || e.metaKey) return
    const run: Record<string, () => void> = { KeyV: () => setOpen('template'), KeyA: () => setOpen('split'), KeyW: () => setExtras((x) => !x), KeyB: () => setOpen('documents'), KeyS: () => handle.current?.focus('discount'), KeyL: toList }
    if (run[e.code]) (e.preventDefault(), run[e.code]!())
  }

  const actions = useMemo<RowActions>(
    () => ({
      edit: (e) => load(fromEntry(e)),
      copy: (e) => load(fromEntry(e, true)),
      reverse: setReversing,
      details: (e) => setDetail(e.id),
      document: (e) => setViewing(e.documentId),
      accrue: (e) => navigate(`/wiederkehrend?abgrenzen=${e.id}`),
      remove: (e) => void confirm({ title: 'Buchung löschen?', text: `${formatCents(e.amount)} ${e.side}, ${e.account} an ${e.contra}${e.text ? `, ${e.text}` : ''}`, action: 'Löschen', danger: true }).then((yes) => yes && remove.mutate({ clientId: client.id, id: e.id })),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client.id],
  )

  const l = line.current
  const abroad = useAbroad(l)
  const editor = locked ? (
    <Callout tone="plain" title={`„${batch.name}“ ist festgeschrieben`} actions={<Button icon={Plus} onClick={() => setPicked(null)}>Weiter buchen</Button>}>Diese Buchungen lassen sich ansehen, kopieren und stornieren, aber nicht mehr ändern.</Callout>
  ) : (
    <Card className="@container shrink-0">
      <div key={round} ref={editing} onKeyDown={onKeyDown}>
        <EntryLine ref={handle} line={l} set={(change) => (setRefused(null), set(change))} skip={options.skip} problem={problem} onSubmit={submit} onDone={help.onDone}
          onAmountFocus={help.setChoosing} onAmountKey={(key) => help.onKey(key, () => handle.current?.focus('doc1'))} />
        {(extras || abroad || hasExtras(l)) && <Extras line={l} set={set} onDone={() => handle.current?.focus('taxKey')} />}
        <Outcome line={l} preview={help.preview} suggestions={help.suggestions} active={help.active} onTake={(s: Suggestion) => (help.take(s), handle.current?.focus('doc1'))} month={month} />
        {hint && <p className="mt-3 text-sm text-muted">{hint}</p>}
        {unknown && (
          <div className="flex flex-wrap items-center gap-3 mt-3 text-sm">
            <span className="text-warn">„{unknown.name}“ hat noch kein {unknown.kind === 'customer' ? 'Debitorenkonto' : 'Kreditorenkonto'}.</span>
            <Button size="sm" autoFocus busy={savePartner.isPending || partnerFromDocument.isPending} onClick={() => void addPartner(unknown)}>Anlegen</Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <Button size="sm" look="quiet" icon={LayoutTemplate} title={`${alt} V`} onClick={() => setOpen('template')}>Vorlage</Button>
          <Button size="sm" look="quiet" icon={SplitIcon} title={`${alt} A`} onClick={() => setOpen('split')}>Aufteilen</Button>
          <Button size="sm" look="quiet" title={`${alt} W`} onClick={() => setExtras(!extras)}>{extras || abroad || hasExtras(l) ? 'Weniger Angaben' : 'Währung und mehr'}</Button>
          {!documentId && <Button size="sm" look="quiet" icon={FileText} title={`${alt} B`} onClick={() => setOpen('documents')}>Beleg{waiting.data?.length ? ` (${waiting.data.length} offen)` : ''}</Button>}
          <span className={cx('flex-1 min-w-0 truncate text-sm', refused ? 'text-bad' : 'text-muted')} role="status">{refused?.message ?? (l.id ? 'Sie ändern eine gebuchte Zeile.' : '')}</span>
          <span className="ml-auto flex items-center gap-2">
            {isTouched(l) && <Button size="sm" look="quiet" icon={X} onClick={clear}>{l.id ? 'Abbrechen' : 'Leeren'}</Button>}
            <Button look="primary" onClick={submit}>{l.id ? 'Änderung speichern' : 'Buchen'}</Button>
          </span>
        </div>
      </div>
    </Card>
  )
  const sums = content.data
  const table = (
    <Card flush className="flex-1 min-h-[260px] overflow-hidden" title={<span className="flex items-center gap-2 font-semibold whitespace-nowrap">{batch?.name ?? `Buchungen ${month ? formatMonth(month) : ''}`}{batch && <Badge tone={locked ? 'plain' : 'accent'}>{locked ? 'festgeschrieben' : 'offen'}</Badge>}</span>}
      actions={sums && sums.count > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-1 text-sm">
          <span className="text-muted">{entryCount(sums.count)}</span>
          <span><span className="text-muted">Soll</span> {formatCents(sums.debit)}</span>
          <span><span className="text-muted">Haben</span> {formatCents(sums.credit)}</span>
          <span><span className="text-muted">Saldo</span> <Saldo cents={sums.debit - sums.credit} className="font-medium" /></span>
          {!locked && !documentId && <ControlTotal key={batch!.id} batchId={batch!.id} total={sums.batch.controlTotal} saldo={sums.debit - sums.credit} />}
        </div>
      )}>
      <div ref={list}><BatchEntries rows={batch ? sums?.rows : batches.data ? [] : undefined} current={l.id ?? lastId} actions={actions} mayWrite compact={Boolean(documentId) && !locked} onLeave={() => handle.current?.focus('amount')} height={documentId ? '38vh' : 'max(260px, calc(100dvh - 500px))'} /></div>
    </Card>
  )

  return (
    <Page title="Buchen" fill={Boolean(documentId)} actions={
      <>
        <Menu trigger={(p) => <Button {...p}>{batch?.name ?? 'Stapel wählen'}<ChevronDown size={14} className="text-faint" /></Button>} items={[
          ...(batches.data ?? []).filter((b) => b.status === 'open').slice(0, 12).map((b) => ({ label: <span className="flex-1 flex justify-between gap-6">{b.name}<span className="text-faint">{b.entries}</span></span>, onSelect: () => (setPicked(b.id), backToLine()) })),
          { label: 'Alle Stapel und neuer Stapel', onSelect: () => setOpen('batches') },
        ]} />
        {mayCommit && batch && !locked && batch.entries > 0 && <Button icon={Lock} busy={commit.isPending} onClick={() => void askCommit(batch).then((yes) => yes && commit.mutate({ clientId: client.id, id: batch.id }))}>Festschreiben</Button>}
        <Button look="quiet" icon={Settings2} aria-label="Erfassung einstellen, Tasten" onClick={() => setOpen('options')} />
      </>
    }>
      {documentId && !locked ? (
        <Split wide side={<DocumentPane id={documentId} position={position >= 0 ? `${position + 1} von ${waiting.data!.length}` : ''} onStep={position >= 0 && waiting.data!.length > 1 ? stepDocument : null} onClose={() => (openDocument(null), set({ documentId: null }))} />}>{editor}{table}</Split>
      ) : <>{editor}{table}</>}

      {open === 'batches' && <BatchSheet current={batch?.id ?? null} onPick={(id) => (setPicked(id), backToLine())} onClose={backToLine} />}
      {open === 'options' && <OptionsDialog options={options} onChange={setOptions} onClose={backToLine} />}
      {open === 'documents' && <DocumentPicker onClose={backToLine} onPick={(id) => (setOpen(null), openDocument(id))} />}
      {open === 'template' && <TemplatePicker onClose={backToLine} onPick={(t) => (setOpen(null), load(withTemplate(line.current, t.entry)))} />}
      {open === 'split' && <SplitDialog line={l} proposed={proposed} busy={post.isPending} onClose={backToLine} onBook={(entries) => {
        const goOn = l.documentId ? afterDocument(l.documentId) : null
        void book(entries).then((id) => {
          setLastId(id)
          setOpen(null)
          reset(nextLine(line.current, options))
          toast(`${entries.length} Buchungen angelegt`)
          goOn?.()
        }, (e: ApiError) => toast(e.message, 'bad'))
      }} />}
      {detail !== null && <EntrySheet id={detail} onClose={() => setDetail(null)} />}
      {reversing && <ReverseDialog entry={reversing} onClose={() => setReversing(null)} />}
      <DocumentSheet id={viewing} onClose={() => setViewing(null)} />
    </Page>
  )
}
