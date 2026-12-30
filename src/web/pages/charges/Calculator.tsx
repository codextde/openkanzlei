import { useState } from 'react'
import { ChevronLeft, FileDown } from 'lucide-react'
import { useLocation, useParams, useSearchParams } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { type ChargeKind, chargeKinds, type LetterKind, letterKinds, mayWrite as fits } from '~/server/modules/charges/kinds.ts'
import { api, documentUrl, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, Card, DateInput, Empty, Facts, Field, Fields, Form, MoneyInput, Page, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { KindForm } from './Forms.tsx'
import { type Draft, draftOf, emptyDraft, inputOf } from './input.ts'
import { LetterDialog } from './LetterDialog.tsx'

type Saved = Out<'charges', 'get'>
type Report = Out<'charges', 'calculate'>
const LIST = '/weitere-steuern?ansicht=zinsen'

export default function Calculator() {
  const client = useClient()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const kind = params.get('art') as ChargeKind | null
  const known = id !== 'neu'
  const { data, error } = api.charges.get.use(known ? { clientId: client.id, id: Number(id) } : false, { keepPrevious: false })
  if (error || (!known && !(kind && kind in chargeKinds))) return <Page title="Zinsen und Zuschläge"><Card><Empty title={error?.message ?? 'Bitte wählen Sie eine Art der Berechnung.'} action={<Button href={LIST}>Zur Übersicht</Button>} /></Card></Page>
  if (known && !data) return <Spinner />
  return <Editor key={id} saved={data ?? null} kind={data?.kind ?? kind!} />
}

function Editor({ saved, kind }: { saved: Saved | null; kind: ChargeKind }) {
  const client = useClient()
  const [, go] = useLocation()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const [draft, setDraft] = useState<Draft>(() => (saved ? draftOf(saved.input) : emptyDraft(kind)))
  const [meta, setMeta] = useState({ title: saved?.title ?? '', assessed: saved?.assessed ?? null as number | null, assessedOn: saved?.assessedOn ?? null as string | null, note: saved?.note ?? '' })
  const [dirty, setDirty] = useState(!saved)
  const set = (change: Partial<Draft>) => (setDirty(true), setDraft((d) => ({ ...d, ...change })))
  const note = (change: Partial<typeof meta>) => (setDirty(true), setMeta((m) => ({ ...m, ...change })))
  const { data: sources } = api.charges.sources.use({ clientId: client.id })
  const input = inputOf(draft)
  const { data: report, error } = api.charges.calculate.use(input ? { clientId: client.id, input, assessedOn: meta.assessedOn } : false)
  const save = api.charges.save.useMutation({ success: 'Berechnung gespeichert', onSuccess: ({ id }) => (setDirty(false), !saved && go(`/weitere-steuern/zinsen/${id}`, { replace: true })) })
  const [letter, setLetter] = useState<LetterKind | null>(null)
  const submit = () => input && save.mutate({ clientId: client.id, id: saved?.id, ...meta, note: meta.note || null, input })
  const { label, law } = chargeKinds[kind]
  return (
    <Page title={<span className="flex items-center gap-1"><Button look="quiet" size="sm" icon={ChevronLeft} aria-label="Zur Übersicht" href={LIST} />{saved?.title ?? label}</span>} hint={saved ? `${label}, ${law}` : law}
      actions={
        <>
          {saved && !dirty && <Button icon={FileDown} href={fileUrl(`charges/${client.id}/${saved.id}/report.pdf`)}>PDF</Button>}
          {mayWrite && <Button look="primary" type="submit" form="charge" disabled={!input || !dirty} busy={save.isPending}>Speichern</Button>}
        </>
      }>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Form id="charge" onSubmit={submit} className="grid gap-4 min-w-0">
          <Card title="Angaben"><div className="grid gap-4"><KindForm d={draft} set={set} sources={sources?.assessments ?? []} /></div></Card>
          <Card title="Bescheid">
            <div className="grid gap-4">
              <Fields>
                <Field label="Festgesetzter Betrag" hint={kind === 'full' || kind === 'litigation' ? 'Zinsen zugunsten des Mandanten mit Minus.' : undefined}><MoneyInput value={meta.assessed} onChange={(assessed) => note({ assessed })} /></Field>
                <Field label="Bescheid vom" hint={meta.assessedOn && report?.objectionEnd && kind !== 'latePayment' ? `Einspruch in der Regel bis ${formatDate(report.objectionEnd)}` : undefined}><DateInput value={meta.assessedOn} onChange={(assessedOn) => note({ assessedOn })} /></Field>
              </Fields>
              <Field label="Bezeichnung"><TextInput value={meta.title} placeholder={label} onChange={(title) => note({ title })} /></Field>
              <Field label="Notiz"><TextArea rows={2} value={meta.note} onChange={(text) => note({ note: text })} /></Field>
            </div>
          </Card>
        </Form>
        <div className="grid gap-4 min-w-0">
          {input && error ? <Callout tone="bad">{error.message}</Callout> : input && report ? <Result report={report} assessed={meta.assessed} /> : <Card><Empty title="Noch nicht vollständig">Sobald die Angaben links reichen, steht hier das Ergebnis mit dem Rechenweg.</Empty></Card>}
          {saved && input && report && <Letters saved={saved} dirty={dirty} mayWrite={mayWrite} end={report.objectionEnd} onOpen={setLetter} />}
        </div>
      </div>
      {letter && saved && <LetterDialog charge={saved} letter={letter} office={sources?.office ?? 'Finanzamt'} onClose={() => setLetter(null)} />}
    </Page>
  )
}

function Result({ report: r, assessed }: { report: Report; assessed: number | null }) {
  const difference = assessed !== null && r.amount !== null ? assessed - r.amount : null
  return (
    <>
      <Card>
        <div className="text-sm text-muted">{r.label}</div>
        <div className="text-2xl font-semibold tracking-tight">{r.amount === null ? 'Nach Ermessen des Finanzamts' : formatEuro(Math.abs(r.amount))}</div>
        <div className="mt-3"><Facts items={r.facts} /></div>
      </Card>
      {difference !== null && (difference > 0 ? <Callout tone="warn" title={`${formatEuro(difference)} zu viel festgesetzt`}>Im Bescheid stehen {formatEuro(assessed!)}.</Callout> : difference < 0 ? <Callout tone="plain" title={`${formatEuro(-difference)} zugunsten des Mandanten festgesetzt`} /> : <Callout tone="good" title="Der Bescheid stimmt mit der Berechnung überein" />)}
      {r.groups.map((g) => (
        <Card key={g.title} flush title={g.title}>
          <Table rows={g.lines.map((l, i) => ({ ...l, i }))} rowKey={(l) => l.i} empty={<p className="px-4 pb-4 text-muted">Keine Zinsen, denn es ist kein voller Monat des Zinslaufs vergangen.</p>} columns={[
            { key: 'text', label: 'Vorgang', sortable: false, render: (l) => <>{l.text}{l.from && <span className="block text-sm text-muted">{formatDate(l.from)} bis {formatDate(l.to)}, {(l.months ?? 0).toLocaleString('de-DE', { maximumFractionDigits: 2 })} {l.months === 1 ? 'Monat' : 'Monate'}</span>}</> },
            { key: 'base', label: 'Betrag und Satz', type: 'money', sortable: false, render: (l) => (l.base === null ? null : <>{formatCents(l.base)}<span className="block text-sm text-muted">{((l.rate ?? 0) / 100).toLocaleString('de-DE')} %{l.from && ' je Monat'}</span></>) },
            { key: 'cents', label: 'Ergebnis', type: 'money', sortable: false, total: true },
          ]} />
        </Card>
      ))}
      <Card title="Hinweise"><ul className="list-disc pl-4 grid gap-1.5 text-muted">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul></Card>
    </>
  )
}

function Letters({ saved, dirty, mayWrite, end, onOpen }: { saved: Saved; dirty: boolean; mayWrite: boolean; end: string | null; onOpen: (letter: LetterKind) => void }) {
  const client = useClient()
  const kinds = (Object.keys(letterKinds) as LetterKind[]).filter((k) => fits(saved.kind, k))
  if (!kinds.length || (!mayWrite && !saved.letters.length)) return null
  const late = Boolean(end && end < today())
  return (
    <Card title="Schreiben">
      <div className="grid gap-3">
        {saved.kind === 'latePayment' && <p className="text-muted">Ob und in welcher Höhe Säumniszuschläge entstanden sind, klärt ein Abrechnungsbescheid (§ 218 Abs. 2 AO). Ein Einspruch gegen die Zuschläge selbst ist nicht möglich.</p>}
        {late && kinds.includes('objection') && <p className="text-warn">Die Einspruchsfrist ist wahrscheinlich seit {formatDate(end)} abgelaufen. Bitte prüfen Sie den Tag der Bekanntgabe.</p>}
        {mayWrite && saved.assessed === null && !dirty && <p className="text-muted">Tragen Sie zuerst unter „Bescheid“ den festgesetzten Betrag ein.</p>}
        {mayWrite && <div className="flex flex-wrap gap-2">{kinds.map((k) => <Button key={k} disabled={dirty || saved.assessed === null} onClick={() => onOpen(k)}>{letterKinds[k]}</Button>)}</div>}
        {mayWrite && dirty && <p className="text-sm text-muted">Bitte speichern Sie zuerst die Änderungen.</p>}
        {saved.letters.length > 0 && <ul className="grid gap-1">{saved.letters.map((l) => <li key={l.id} className="flex justify-between gap-4"><a className="text-accent" href={documentUrl(client.id, l.documentId)} target="_blank" rel="noreferrer">{letterKinds[l.kind]}</a><span className="text-muted">{formatDate(l.date)}</span></li>)}</ul>}
      </div>
    </Card>
  )
}
