import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'wouter'
import { formatDate, today, year } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { papers } from '~/core/tax/notices/paper.ts'
import { type AssessmentKind, assessmentKinds, dueTitle } from '~/server/modules/taxes/states.ts'
import { api, documentUrl, type Out, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, Checkbox, cx, DateInput, Details, DropZone, Empty, Field, Fields, Form, Money, MoneyInput, NumberInput, Page, Preview, Select, Spinner, Split, Switch, TextArea, TextInput, toast } from '../../kit/index.ts'
import { SumRow } from './shared.tsx'
import { TownField, UnnamedQuestion } from './StatementDialog.tsx'

type Line = Out<'taxes', 'assessmentTemplate'>['lines'][number]
interface Draft {
  kind: AssessmentKind
  year: number
  date: string | null
  delivery: 'post' | 'electronic' | 'abroad' | 'served'
  received: string | null
  missingInstruction: boolean
  main: number | null
  soli: number | null
  church: number | null
  credited: number | null
  interest: number | null
  provisional: string
  reserved: boolean
  basis: string
  amends: number | null
  note: string
  /** Trade tax: who sent it. */
  town: string
  townSure?: boolean
  /** Whether what stands here without a town is of this one. */
  unnamed?: 'same' | 'other'
}
type Extra = { line: Out<'taxes', 'readAssessment'>['read']['account'][number]; take: boolean }
const accountTitle = (l: Extra['line'], town: string) => {
  const quarter = Number(l.period.match(/Q(\d)/)?.[1]) || null
  return dueTitle({ ...l, kind: quarter ? 'prepayment' : l.kind, quarter, year: Number(l.period.slice(0, 4)), period: null, town })
}
interface File {
  id: number
  name: string
  mime: string
}
const kindOf = { est: 'est', kst: 'kst', gewst: 'gewstm', fest: 'fest' } as const

/** Upload or pick the assessment, let it be read, correct what differs. */
export default function AssessmentForm() {
  const client = useClient()
  const [params] = useSearchParams()
  const known = Number(params.get('bescheid')) || null
  const saved = api.taxes.assessment.use(known ? { clientId: client.id, id: known } : false)
  const returns = api.taxes.returns.use({ clientId: client.id })
  if (!returns.data || (known && !saved.data)) return <Spinner />
  if (known && saved.data) {
    const { id, lines, document, ...a } = saved.data
    return <Editor id={id} lines={lines} document={document} draft={{ ...a, provisional: a.provisional ?? '', basis: a.basis ?? '', note: a.note ?? '' }} />
  }
  const own = returns.data.rows.filter((r) => r.kind !== 'other')
  const first = own.find((r) => r.status === 'filed') ?? own[0]
  // A municipality gets assessments for its businesses only (§ 4 KStG).
  const usual = kindOf[(first?.kind ?? returns.data.kinds[0] ?? 'kst') as keyof typeof kindOf]
  // Links from a filing name kind, year and the file that was stored there.
  const asked = params.get('art')
  return (
    <Editor lines={[]} document={null} stored={Number(params.get('dokument')) || null} draft={{
      kind: asked && asked in assessmentKinds ? (asked as AssessmentKind) : usual, year: Number(params.get('jahr')) || (first?.year ?? year(today()) - 1), date: null, delivery: 'post', received: null, missingInstruction: false, main: null, soli: null, church: null, credited: null, interest: null, provisional: '', reserved: false, basis: '', amends: null, note: '', town: client.city ?? '',
    }} />
  )
}

function Editor({ id, draft: initial, lines: initialLines, document: initialDocument, stored: wanted = null }: { id?: number; draft: Draft; lines: Line[]; document: File | null; stored?: number | null }) {
  const client = useClient()
  const [, navigate] = useLocation()
  const [draft, setDraft] = useState(initial)
  const [lines, setLines] = useState(initialLines)
  const [document, setDocument] = useState(initialDocument)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<ReactNode>(null)
  /** Prepayments and surcharges the notice names, for the tax account. */
  const [account, setAccount] = useState<Extra[]>([])
  /** Amounts come from a file: what it does not say for sure stays empty and has to be typed. */
  const [asked, setAsked] = useState(false)
  const [filledFor, setFilledFor] = useState(id ? `${initial.kind}:${initial.year}` : '')
  const template = api.taxes.assessmentTemplate.use({ clientId: client.id, kind: draft.kind, year: draft.year, town: draft.town }, { keepPrevious: false })
  const documents = api.taxes.documents.use(id ? false : { clientId: client.id })
  const read = api.taxes.readAssessment.useMutation()
  const save = api.taxes.saveAssessment.useMutation({ success: 'Bescheid gespeichert', onSuccess: (o) => navigate(`/bescheide/${o.id}`) })
  const set = (change: Partial<Draft>) => setDraft((old) => ({ ...old, ...change }))

  // A new kind or year starts with the figures of the return; only what differs has to be typed.
  useEffect(() => {
    const key = `${draft.kind}:${draft.year}`
    if (!template.data || filledFor === key) return
    const t = template.data
    setFilledFor(key)
    setLines(t.lines)
    set({ main: t.main, soli: t.soli, church: t.church, credited: t.credited, amends: t.last?.id ?? null })
  }, [template.data, draft.kind, draft.year, filledFor])

  const readFile = async (file: File, inYear?: number) => {
    setDocument(file)
    setBusy(true)
    setMessage(null)
    try {
      const { read: r, lines: found, found: count, paper, mismatch } = await read.mutateAsync({ clientId: client.id, documentId: file.id, year: inYear })
      if (paper !== null && paper !== 'assessment') {
        setMessage(<>{papers[paper]} erkannt. Das gehört in das Steuerkonto. <Link className="text-accent hover:underline" href={`/steuerkonto?dokument=${file.id}`}>Dort einlesen</Link></>)
      } else if (r.kind && r.year) {
        // Everything after this is set at once: in between, the figures of the return would be filled in over the reading.
        const t = await api.taxes.assessmentTemplate.call({ clientId: client.id, kind: r.kind, year: r.year, town: r.town ?? '' })
        setFilledFor(`${r.kind}:${r.year}`)
        setLines(found)
        setAccount(r.account.map((line) => ({ line, take: true })))
        const money = r.kind === 'est' || r.kind === 'kst' || r.kind === 'gewst'
        // A tax the notice does not name is none, unless the return expects one.
        const beside = (theirs: number | null, ours: number | null) => theirs ?? (r.main === null || ours ? null : 0)
        setAsked(money)
        set({ kind: r.kind, year: r.year, town: r.town ?? '', townSure: false, unnamed: undefined, date: r.date ?? draft.date, ...(money ? { main: r.main, soli: beside(r.soli, t.soli), church: beside(r.church, t.church), credited: r.credited } : { main: r.main ?? t.main, soli: r.soli ?? t.soli, church: r.church ?? t.church, credited: r.credited ?? t.credited }), interest: r.interest ?? draft.interest, reserved: r.reserved, amends: t.last?.id ?? null, provisional: r.provisional ? 'Teilweise vorläufig nach § 165 Abs. 1 Satz 2 AO.' : '' })
        const others = r.years.filter((y) => y !== r.year)
        setMessage(
          <div className="grid gap-2">
            <p>{count > 0 && `${count} Werte gelesen. `}Bitte mit dem Bescheid vergleichen.</p>
            {r.credited !== null && r.credited !== t.credited && t.returnId !== null && t.credited !== null && <p>Der Bescheid rechnet {formatEuro(r.credited)} an, nach Ihrer Erklärung sind {formatEuro(t.credited)} gezahlt.</p>}
            {mismatch && <p className="text-bad">Gedruckt sind {formatEuro(mismatch.printed)}, in den Daten der Datei stehen {formatEuro(mismatch.data)}. Es gilt der gedruckte Bescheid.</p>}
            {r.doubt.length > 0 && <div><p>Diese Zeilen sind nicht eindeutig oder widersprechen sich:</p><ul className="mt-1 grid gap-0.5">{r.doubt.map((text) => <li key={text} className="break-words">{text}</li>)}</ul></div>}
            {r.unclear.length > 0 && <p>Nicht sicher gelesen: {r.unclear.join(', ')}</p>}
            {others.length > 0 && <p className="flex flex-wrap items-center gap-2">Der Bescheid gilt auch für {others.join(', ')}. Bitte jedes Jahr eigens speichern. {others.map((y) => <Button key={y} size="sm" onClick={() => void readFile(file, y)}>{y} einlesen</Button>)}</p>}
          </div>,
        )
      } else setMessage('Art und Jahr waren im Bescheid nicht zu erkennen. Bitte unten wählen.')
    } catch (e) {
      setMessage((e as Error).message)
    }
    setBusy(false)
  }
  // Reads the file named in the address once, as if it had been picked from the list.
  const given = documents.data?.find((d) => d.id === wanted)
  const begun = useRef(false)
  useEffect(() => {
    if (!given || begun.current) return
    begun.current = true
    void readFile(given)
  })
  const send = async (files: globalThis.File[]) => {
    setBusy(true)
    try {
      const { id: stored } = await upload<{ id: number }>(`taxes/${client.id}/assessment-file`, files.slice(0, 1))
      await readFile({ id: stored, name: files[0]!.name, mime: files[0]!.type })
    } catch (e) {
      toast((e as Error).message, 'bad')
      setBusy(false)
    }
  }
  const loss = draft.kind.startsWith('v')
  const taxed = draft.kind === 'est' || draft.kind === 'kst' || draft.kind === 'gewst'
  const open = !asked || !taxed ? [] : [
    draft.main === null && (draft.kind === 'gewst' ? 'Gewerbesteuer' : assessmentKinds[draft.kind]), draft.kind !== 'gewst' && draft.soli === null && 'Solidaritätszuschlag', draft.kind === 'est' && draft.church === null && 'Kirchensteuer', draft.credited === null && 'Schon gezahlt',
  ].filter(Boolean)
  const complete = Boolean(draft.date && template.data) && !open.length
  const total = (draft.main ?? 0) + (draft.soli ?? 0) + (draft.church ?? 0)
  const stored = (documents.data ?? []).filter((d) => d.kind === 'assessment').slice(0, 5)
  const further = account.flatMap(({ line: { due, amount, ...l }, take }) => (take && amount !== null && (due ?? draft.date) ? [{ ...l, amount, due: (due ?? draft.date)!, town: draft.town, townSure: draft.townSure, unnamed: draft.unnamed }] : []))
  const beside = api.taxes.compareStatement.use(draft.kind === 'gewst' && further.length && draft.date ? { clientId: client.id, lines: further, open: false, whole: false, date: draft.date } : false)
  /** An earlier notice and amounts without a town; the same tax and the same amounts belong to this one without a question. */
  const former = draft.kind === 'gewst' && !id ? template.data?.unnamed : null
  const unnamed = draft.unnamed || draft.kind !== 'gewst' ? [] : [
    ...(former && former.main !== draft.main ? [`Bescheid für ${draft.year} vom ${formatDate(former.date)}: ${formatEuro(former.main)}`] : []),
    ...further.flatMap((l, n) => (beside.data?.lines[n]?.state === 'unnamed' ? [`${accountTitle(l, '')}: ${formatEuro(beside.data.lines[n].amount ?? 0)}`] : [])),
  ]
  const submit = () => complete && draft.date && save.mutate({
    ...draft, clientId: client.id, id, lines, date: draft.date, amends: id ? draft.amends : (template.data?.last?.id ?? null), main: draft.main ?? 0, soli: draft.soli ?? 0, church: draft.church ?? 0, credited: draft.credited ?? 0, interest: draft.interest ?? 0, provisional: draft.provisional || null, basis: draft.basis || null, note: draft.note || null, documentId: document?.id ?? null,
    account: further,
  })
  const last = template.data?.last ?? (draft.unnamed === 'same' || (!draft.unnamed && former?.main === draft.main) ? former : null)
  return (
    <Page title={id ? 'Bescheid ändern' : 'Bescheid erfassen'} actions={<><Button href={id ? `/bescheide/${id}` : '/bescheide'}>Abbrechen</Button><Button look="primary" disabled={!complete} busy={save.isPending} onClick={submit}>Speichern</Button></>}>
      <Split wide side={document ? <Preview url={documentUrl(client.id, document.id)} mime={document.mime} name={document.name} className="min-h-[70vh]! lg:sticky lg:top-4 lg:h-[calc(100dvh-140px)]" /> : (
        <Card title="Bescheid als Datei">
          <DropZone busy={busy} multiple={false} accept="application/pdf,image/*" onFiles={(f) => void send(f)}>Bescheid hierher ziehen oder auswählen</DropZone>
          {stored.length > 0 && <div className="mt-4 grid gap-1"><p className="text-muted">Schon in den Dokumenten</p>{stored.map((d) => <button key={d.id} type="button" className="text-left text-accent hover:underline" onClick={() => void readFile(d)}>{d.title ?? d.name}</button>)}</div>}
          <p className="mt-4 text-sm text-muted">Die Datei bleibt auf Ihrem Server. Sie können die Werte auch ohne Datei eintragen.</p>
        </Card>
      )}>
        {busy && <Spinner label="Liest den Bescheid" />}
        {message && <Callout>{message}</Callout>}
        <Card title="Bescheid">
          <Form onSubmit={submit} className="grid gap-4">
            <Fields columns={3}>
              <Field label="Art"><Select value={draft.kind} onChange={(kind) => set({ kind })} options={assessmentKinds} disabled={Boolean(id)} /></Field>
              <Field label="Jahr"><NumberInput digits={0} value={draft.year} onChange={(y) => y && y > 2000 && set({ year: y })} disabled={Boolean(id)} /></Field>
              {draft.kind === 'gewst' && <TownField value={draft.town} sure={draft.townSure} onChange={(town, townSure) => set({ town, townSure, unnamed: undefined })} />}
              <Field label="Datum des Bescheids"><DateInput value={draft.date} onChange={(date) => set({ date })} /></Field>
              <Field label="Bekanntgabe"><Select value={draft.delivery} onChange={(delivery) => set({ delivery })} options={{ post: 'Mit der Post', electronic: 'Elektronisch', served: 'Förmlich zugestellt', abroad: 'Ins Ausland' }} /></Field>
              <Field label="Tatsächlich angekommen" hint="Nur eintragen, wenn später als vier Tage nach dem Datum"><DateInput value={draft.received} onChange={(received) => set({ received })} /></Field>
            </Fields>
            <UnnamedQuestion town={draft.town} items={unnamed} onAnswer={(answer) => set({ unnamed: answer })} />
            {last && last.id !== id && <Callout>Zu diesem Jahr gibt es schon einen Bescheid. Dieser neue ersetzt ihn.<Field label="Rechtsgrundlage der Änderung" className="mt-2"><TextInput value={draft.basis} onChange={(basis) => set({ basis })} placeholder="§ 172 Abs. 1 Satz 1 Nr. 2 Buchst. a AO" /></Field></Callout>}
          </Form>
        </Card>
        {taxed && (
          <Card title="Festsetzung">
            {open.length > 0 && <div className="mb-4"><Callout tone="warn">Das war im Bescheid nicht sicher zu lesen. Bitte eintragen: {open.join(', ')}</Callout></div>}
            <Fields columns={3}>
              <Field label={draft.kind === 'gewst' ? 'Gewerbesteuer' : assessmentKinds[draft.kind]}><MoneyInput value={draft.main} onChange={(main) => set({ main })} /></Field>
              {draft.kind !== 'gewst' && <Field label="Solidaritätszuschlag"><MoneyInput value={draft.soli} onChange={(soli) => set({ soli })} /></Field>}
              {draft.kind === 'est' && <Field label="Kirchensteuer"><MoneyInput value={draft.church} onChange={(church) => set({ church })} /></Field>}
              <Field label="Schon gezahlt"><MoneyInput value={draft.credited} onChange={(credited) => set({ credited })} /></Field>
              <Field label="Zinsen"><MoneyInput value={draft.interest} onChange={(interest) => set({ interest })} /></Field>
            </Fields>
            {open.length === 0 && <div className="mt-3"><SumRow strong label={total - (draft.credited ?? 0) < 0 ? 'Erstattung' : 'Zu zahlen'}>{formatEuro(Math.abs(total - (draft.credited ?? 0) + (draft.interest ?? 0)))}</SumRow></div>}
          </Card>
        )}
        {account.length > 0 && (
          <Card title="Weitere Beträge für das Steuerkonto">
            <p className="text-muted mb-3">Der Bescheid setzt sie ebenfalls fest. Beim Speichern kommen sie in das Steuerkonto.</p>
            <ul className="grid gap-1.5">
              {account.map(({ line: l, take }, n) => (
                <li key={n} className="flex items-center justify-between gap-4">
                  <Checkbox checked={take} onChange={(on) => setAccount(account.map((a, i) => (i === n ? { ...a, take: on } : a)))} label={`${accountTitle(l, draft.town)}${l.due ? `, fällig ${formatDate(l.due)}` : ''}`} />
                  <span className="tabular-nums">{formatEuro(l.amount ?? 0)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card title={loss ? 'Festgestellter Betrag' : 'Vergleich mit der Erklärung'}>
          {template.data && !template.data.returnId && !loss && <Empty title={`Für ${draft.year} gibt es hier keine Erklärung`}>Der Bescheid lässt sich trotzdem mit Frist und Beträgen erfassen.</Empty>}
          {lines.length > 0 && <p className="text-muted mb-2">Wo nichts gelesen wurde, steht der erklärte Betrag. Ändern Sie nur, was im Bescheid anders ist.</p>}
          {lines.map((l, i) => (
            <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_130px] xl:grid-cols-[minmax(0,1fr)_96px_130px] items-center gap-x-3 gap-y-1 py-0.5">
              <label htmlFor={`line${i}`} className={cx('max-xl:col-span-2 leading-snug', l.ours !== null && l.ours !== l.theirs && 'font-medium')}>{l.label}</label>
              <Money cents={l.ours} className="text-right text-muted" />
              <MoneyInput id={`line${i}`} value={l.theirs} onChange={(v) => setLines((old) => old.map((x, n) => (n === i ? { ...x, theirs: v ?? 0 } : x)))} className={cx(l.ours !== null && l.ours !== l.theirs && 'text-bad')} />
            </div>
          ))}
        </Card>
        <Card>
          <div className="grid gap-3">
            <Switch checked={draft.reserved} onChange={(reserved) => set({ reserved })} label="Unter Vorbehalt der Nachprüfung (§ 164 AO)" />
            <Field label="Vorläufig (§ 165 AO)"><TextArea rows={2} value={draft.provisional} onChange={(provisional) => set({ provisional })} placeholder="Welche Punkte offen bleiben" /></Field>
            <Details label="Weitere Angaben">
              <Switch checked={draft.missingInstruction} onChange={(missingInstruction) => set({ missingInstruction })} label="Rechtsbehelfsbelehrung fehlt oder ist falsch" hint="Dann beträgt die Frist ein Jahr" />
              <Field label="Notiz"><TextArea rows={2} value={draft.note} onChange={(note) => set({ note })} /></Field>
            </Details>
          </div>
        </Card>
      </Split>
    </Page>
  )
}
