import { useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'wouter'
import { today, year } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { type AssessmentKind, assessmentKinds } from '~/server/modules/taxes/states.ts'
import { api, documentUrl, type Out, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, cx, DateInput, Details, DropZone, Empty, Field, Fields, Form, Money, MoneyInput, NumberInput, Page, Preview, Select, Spinner, Split, Switch, TextArea, TextInput, toast } from '../../kit/index.ts'
import { SumRow } from './shared.tsx'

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
      kind: asked && asked in assessmentKinds ? (asked as AssessmentKind) : usual, year: Number(params.get('jahr')) || (first?.year ?? year(today()) - 1), date: null, delivery: 'post', received: null, missingInstruction: false, main: null, soli: null, church: null, credited: null, interest: null, provisional: '', reserved: false, basis: '', amends: null, note: '',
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
  const [message, setMessage] = useState<string | null>(null)
  const [filledFor, setFilledFor] = useState(id ? `${initial.kind}:${initial.year}` : '')
  const template = api.taxes.assessmentTemplate.use({ clientId: client.id, kind: draft.kind, year: draft.year }, { keepPrevious: false })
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

  const readFile = async (file: File) => {
    setDocument(file)
    setBusy(true)
    setMessage(null)
    try {
      const { read: r, lines: found, found: count } = await read.mutateAsync({ clientId: client.id, documentId: file.id })
      if (r.kind && r.year) {
        setFilledFor(`${r.kind}:${r.year}`)
        setLines(found)
        const t = await api.taxes.assessmentTemplate.call({ clientId: client.id, kind: r.kind, year: r.year })
        set({ kind: r.kind, year: r.year, date: r.date ?? draft.date, main: r.main ?? t.main, soli: r.soli ?? t.soli, church: r.church ?? t.church, credited: t.credited, reserved: r.reserved, amends: t.last?.id ?? null, provisional: r.provisional ? 'Teilweise vorläufig nach § 165 Abs. 1 Satz 2 AO.' : '' })
        setMessage(`${count} Werte gelesen. Bitte mit dem Bescheid vergleichen.`)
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
  const total = (draft.main ?? 0) + (draft.soli ?? 0) + (draft.church ?? 0)
  const stored = (documents.data ?? []).filter((d) => d.kind === 'assessment').slice(0, 5)
  const submit = () => draft.date && save.mutate({
    ...draft, clientId: client.id, id, lines, date: draft.date, main: draft.main ?? 0, soli: draft.soli ?? 0, church: draft.church ?? 0, credited: draft.credited ?? 0, interest: draft.interest ?? 0, provisional: draft.provisional || null, basis: draft.basis || null, note: draft.note || null, documentId: document?.id ?? null,
  })
  const last = template.data?.last
  return (
    <Page title={id ? 'Bescheid ändern' : 'Bescheid erfassen'} actions={<><Button href={id ? `/bescheide/${id}` : '/bescheide'}>Abbrechen</Button><Button look="primary" disabled={!draft.date} busy={save.isPending} onClick={submit}>Speichern</Button></>}>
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
              <Field label="Datum des Bescheids"><DateInput value={draft.date} onChange={(date) => set({ date })} /></Field>
              <Field label="Bekanntgabe"><Select value={draft.delivery} onChange={(delivery) => set({ delivery })} options={{ post: 'Mit der Post', electronic: 'Elektronisch', served: 'Förmlich zugestellt', abroad: 'Ins Ausland' }} /></Field>
              <Field label="Tatsächlich angekommen" hint="Nur eintragen, wenn später als vier Tage nach dem Datum"><DateInput value={draft.received} onChange={(received) => set({ received })} /></Field>
            </Fields>
            {last && last.id !== id && <Callout>Zu diesem Jahr gibt es schon einen Bescheid. Dieser neue ersetzt ihn.<Field label="Rechtsgrundlage der Änderung" className="mt-2"><TextInput value={draft.basis} onChange={(basis) => set({ basis })} placeholder="§ 172 Abs. 1 Satz 1 Nr. 2 Buchst. a AO" /></Field></Callout>}
          </Form>
        </Card>
        {taxed && (
          <Card title="Festsetzung">
            <Fields columns={3}>
              <Field label={draft.kind === 'gewst' ? 'Gewerbesteuer' : assessmentKinds[draft.kind]}><MoneyInput value={draft.main} onChange={(main) => set({ main })} /></Field>
              {draft.kind !== 'gewst' && <Field label="Solidaritätszuschlag"><MoneyInput value={draft.soli} onChange={(soli) => set({ soli })} /></Field>}
              {draft.kind === 'est' && <Field label="Kirchensteuer"><MoneyInput value={draft.church} onChange={(church) => set({ church })} /></Field>}
              <Field label="Schon gezahlt"><MoneyInput value={draft.credited} onChange={(credited) => set({ credited })} /></Field>
              <Field label="Zinsen"><MoneyInput value={draft.interest} onChange={(interest) => set({ interest })} /></Field>
            </Fields>
            <div className="mt-3"><SumRow strong label={total - (draft.credited ?? 0) < 0 ? 'Erstattung' : 'Zu zahlen'}>{formatEuro(Math.abs(total - (draft.credited ?? 0) + (draft.interest ?? 0)))}</SumRow></div>
          </Card>
        )}
        <Card title={loss ? 'Festgestellter Betrag' : 'Vergleich mit der Erklärung'}>
          {template.data && !template.data.returnId && !loss && <Empty title={`Für ${draft.year} gibt es hier keine Erklärung`}>Der Bescheid lässt sich trotzdem mit Frist und Beträgen erfassen.</Empty>}
          {lines.length > 0 && <p className="text-muted mb-2">Es steht überall der erklärte Betrag. Ändern Sie nur, was im Bescheid anders ist.</p>}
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
