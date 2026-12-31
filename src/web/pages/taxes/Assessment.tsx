import { type ReactNode, useEffect, useState } from 'react'
import { MoreHorizontal, Printer } from 'lucide-react'
import { Link, useParams } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, Card, cx, DateInput, Details, Dialog, Empty, Facts, Field, Form, Menu, Money, Page, Select, Spinner, Split, TextArea, TextInput, toast } from '../../kit/index.ts'
import { Deadline } from './Assessments.tsx'
import { AssessmentBadge, SumRow } from './shared.tsx'

type Data = Out<'taxes', 'assessment'>

export default function AssessmentPage() {
  const client = useClient()
  const { id } = useParams<{ id: string }>()
  const { data, error } = api.taxes.assessment.use({ clientId: client.id, id: Number(id) }, { keepPrevious: false })
  if (error) return <Empty title={error.message} action={<Button href="/bescheide">Zu den Bescheiden</Button>} />
  if (!data) return <Spinner />
  return <Assessment data={data} />
}

function Assessment({ data }: { data: Data }) {
  const client = useClient()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const [letter, setLetter] = useState<'objection' | 'suspension' | null>(null)
  const [deciding, setDeciding] = useState(false)
  const target = { clientId: client.id, id: data.id }
  const accept = api.taxes.acceptAssessment.useMutation({ success: 'Als geprüft vermerkt' })
  const reopen = api.taxes.reopenAssessment.useMutation()
  const open = data.status === 'open'
  const late = today() > data.objectionEnd
  const [against, helpful] = [data.differences.filter((d) => !d.favour), data.differences.filter((d) => d.favour)]
  const worse = against.length > 0
  return (
    <Page title={`Bescheid ${data.name}`} hint={<span className="flex flex-wrap items-center gap-x-3"><AssessmentBadge status={data.status} />vom {formatDate(data.date)}</span>}
      actions={
        <>
          <Menu trigger={(t) => <Button icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
            { label: 'Prüfbericht als PDF', icon: Printer, href: fileUrl(`taxes/${client.id}/assessments/${data.id}/report.pdf`) },
            mayWrite && data.status !== 'decided' && { label: 'Bescheid ändern', href: `/m/${client.id}/bescheide/neu?bescheid=${data.id}` },
            mayWrite && data.status === 'accepted' && { label: 'Wieder öffnen', onSelect: () => reopen.mutate(target) },
            mayWrite && data.status === 'objection' && !data.suspended && { label: 'Aussetzung der Vollziehung beantragen', onSelect: () => setLetter('suspension') },
          ]} />
          {data.returnId && <Button href={`/steuern/${data.returnId}`}>Erklärung</Button>}
          {mayWrite && open && <Button look={worse ? 'plain' : 'primary'} busy={accept.isPending} onClick={() => accept.mutate({ ...target, note: null })}>In Ordnung</Button>}
          {mayWrite && open && !late && <Button look={worse ? 'primary' : 'plain'} onClick={() => setLetter('objection')}>Einspruch einlegen</Button>}
          {mayWrite && data.status === 'objection' && <Button look="primary" onClick={() => setDeciding(true)}>Entscheidung eintragen</Button>}
        </>
      }>
      <Split side={<Side data={data} />}>
        <Verdict data={data} />
        {against.length > 0 && <Changes title="Was das Finanzamt geändert hat" list={against} />}
        {helpful.length > 0 && <Changes title="Zugunsten des Mandanten" note="Hier ist das Finanzamt weiter gegangen als die Erklärung. Diese Punkte stehen nicht im Einspruch." list={helpful} />}
        {data.lines.length > 0 && (
          <Card flush title="Zeile für Zeile">
            <div className="overflow-x-auto">
              <table className="grid-table">
                <thead><tr><th>Position</th><th className="text-right! hidden sm:table-cell">Erklärt</th><th className="text-right!">Bescheid</th><th className="text-right!">Abweichung</th></tr></thead>
                <tbody>
                  {data.lines.map((l) => {
                    const differs = l.ours !== null && l.ours !== l.theirs
                    return (
                      <tr key={l.key} className={cx(differs && 'bg-warn-soft')}>
                        <td>{l.label}</td>
                        <td className="text-right hidden sm:table-cell"><Money cents={l.ours} /></td>
                        <td className={cx('text-right', differs && 'font-medium')}><Money cents={l.theirs} /></td>
                        <td className="text-right">{differs && <Money cents={l.theirs - l.ours!} />}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </Split>
      {letter && <LetterDialog data={data} kind={letter} onClose={() => setLetter(null)} />}
      {deciding && <DecideDialog data={data} onClose={() => setDeciding(false)} />}
    </Page>
  )
}

function Changes({ title, note, list }: { title: string; note?: string; list: Data['differences'] }) {
  return (
    <Card title={title}>
      {note && <p className="mb-2 text-muted">{note}</p>}
      <ul className="grid">
        {list.map((d) => (
          <li key={d.key} className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-2 border-t border-line first:border-t-0">
            <div className="min-w-0"><div className="font-medium">{d.label}</div><div className="text-muted">{d.text} <span className="text-faint">{d.law}</span></div></div>
            {d.effect !== 0 && <div className="text-right text-muted">Steuer etwa <span className={cx('font-medium', d.effect > 0 ? 'text-bad' : 'text-good')}>{d.effect > 0 ? '+' : '−'}{formatEuro(Math.abs(d.effect))}</span></div>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** The answer first: is it as declared, and what does it cost. */
function Verdict({ data }: { data: Data }) {
  if (data.status === 'decided') return <Callout tone="plain" title={`Entschieden am ${formatDate(data.decidedAt)}`}>{data.outcome}</Callout>
  if (data.status === 'objection') return <Callout title={`Einspruch eingelegt am ${formatDate(data.objectionAt)}`}>{data.suspended ? 'Die Aussetzung der Vollziehung ist beantragt. Der Betrag ist im Steuerkonto als ausgesetzt vermerkt.' : 'Der Einspruch schiebt die Zahlung nicht auf. Dafür braucht es einen Antrag auf Aussetzung der Vollziehung.'}</Callout>
  if (!data.returnId) return <Callout tone="plain">Zu diesem Bescheid gibt es hier keine Erklärung zum Vergleichen.</Callout>
  const { difference } = data
  if (!data.differences.length && !difference) return <Callout tone="good" title="Wie erklärt">Das Finanzamt ist der Erklärung in allen Punkten gefolgt.</Callout>
  if (difference === null) return <Callout tone="warn" title={`${data.differences.length} Abweichungen von der Erklärung`} />
  return difference > 0 ? <Callout tone="warn" title={`${formatEuro(difference)} mehr Steuer als erklärt`} /> : <Callout tone="good" title={`${formatEuro(-difference)} weniger Steuer als erklärt`} />
}

function Side({ data }: { data: Data }) {
  const client = useClient()
  const e = data.expectedInterest
  return (
    <>
      <Card title="Fristen">
        <Facts items={[
          ['Bekanntgegeben', formatDate(data.delivered)],
          ['Einspruch bis', <Deadline key="d" date={data.objectionEnd} running={data.status === 'open'} />],
          ['Änderbar bis', formatDate(data.changeableUntil)],
        ]} />
        <p className="mt-2 text-sm text-muted">{data.received ? 'Maßgeblich ist der Tag, an dem der Bescheid ankam.' : data.delivery === 'served' ? 'Die Frist läuft ab der Zustellung.' : 'Als bekanntgegeben gilt der vierte Tag nach dem Datum, verschoben auf den nächsten Werktag.'}</p>
      </Card>
      {data.total !== 0 && (
        <Card title="Abrechnung">
          <SumRow label="Festgesetzt">{formatEuro(data.total)}</SumRow>
          <SumRow label="Angerechnet">{formatEuro(-data.credited)}</SumRow>
          {data.interest !== 0 && <SumRow label="Zinsen">{formatEuro(data.interest)}</SumRow>}
          <SumRow strong label={data.payable + data.interest < 0 ? 'Erstattung' : 'Zu zahlen'}>{formatEuro(Math.abs(data.payable + data.interest))}</SumRow>
          {e && e.amount !== data.interest && <p className="mt-2 text-sm text-warn">Nach § 233a AO wären {formatEuro(e.amount)} Zinsen zu erwarten ({e.split ? 'für die Teile mit späterem Beginn getrennt gerechnet, Abs. 2a' : `${e.months} volle Monate ab ${formatDate(e.start)}`}).</p>}
          {data.arithmetic !== null && data.arithmetic !== 0 && <p className="mt-2 text-sm text-warn">Die tarifliche Steuer passt nicht zum zu versteuernden Einkommen. Differenz: {formatEuro(data.arithmetic)}.</p>}
        </Card>
      )}
      {(data.provisional || data.reserved || data.basis || data.note) && (
        <Card title="Nebenbestimmungen und Notiz">
          <div className="grid gap-2 text-muted">
            {data.reserved && <p>Unter Vorbehalt der Nachprüfung (§ 164 AO). Er lässt sich noch in jedem Punkt ändern.</p>}
            {data.provisional && <p>{data.provisional}</p>}
            {data.basis && <p>Geändert nach {data.basis}.</p>}
            {data.note && <p>{data.note}</p>}
          </div>
        </Card>
      )}
      {data.document && <Button href={documentUrl(client.id, data.document.id)}>Bescheid öffnen</Button>}
      {data.history.length > 1 && (
        <Card title="Alle Bescheide zu diesem Jahr">
          <ul className="grid gap-1.5">{data.history.map((h) => <li key={h.id} className="flex justify-between gap-3">{h.id === data.id ? <span className="font-medium">{formatDate(h.date)}</span> : <Link className="text-accent" href={`/bescheide/${h.id}`}>{formatDate(h.date)}</Link>}<span>{formatEuro(h.main + h.soli + h.church)}</span></li>)}</ul>
        </Card>
      )}
    </>
  )
}

const channels = { post: 'Post', fax: 'Fax', elster: 'ELSTER', besst: 'beSt', hand: 'Abgabe vor Ort' } as const
export function LetterEditor({ draft, title, onClose, onSend, busy, children }: { draft: { subject: string; body: string } | undefined; title: string; onClose: () => void; onSend: (l: { subject: string; body: string; channel: keyof typeof channels }) => void; busy: boolean; children?: ReactNode }) {
  const [text, setText] = useState<{ subject: string; body: string } | null>(null)
  const [channel, setChannel] = useState<keyof typeof channels>('post')
  useEffect(() => void (draft && !text && setText(draft)), [draft, text])
  return (
    <Dialog open size="lg" onClose={onClose} title={title} hint="Das Schreiben kommt als PDF in die Dokumente und ins Postausgangsbuch." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="letter" disabled={!text} busy={busy}>Brief erstellen</Button></>}>
      {!text ? <Spinner /> : (
        <Form id="letter" className="grid gap-4" onSubmit={() => onSend({ ...text, channel })}>
          {children}
          <Field label="Betreff"><TextArea rows={2} value={text.subject} onChange={(subject) => setText({ ...text, subject })} /></Field>
          <Field label="Text"><TextArea rows={16} value={text.body} onChange={(body) => setText({ ...text, body })} /></Field>
          <Field label="Versand" className="max-w-60"><Select value={channel} onChange={setChannel} options={channels} /></Field>
        </Form>
      )}
    </Dialog>
  )
}

function LetterDialog({ data, kind, onClose }: { data: Data; kind: 'objection' | 'suspension'; onClose: () => void }) {
  const client = useClient()
  const { data: draft } = api.taxes.letterDraft.use({ clientId: client.id, id: data.id, kind }, { keepPrevious: false })
  const create = api.taxes.createLetter.useMutation({ onSuccess: (o) => (toast(kind === 'objection' ? 'Einspruch erstellt, die Frist ist erledigt.' : 'Antrag erstellt.', 'plain', { label: 'PDF öffnen', run: () => window.open(documentUrl(client.id, o.documentId)) }), onClose()) })
  return <LetterEditor draft={draft} title={kind === 'objection' ? 'Einspruch' : 'Aussetzung der Vollziehung'} onClose={onClose} busy={create.isPending} onSend={(l) => create.mutate({ clientId: client.id, id: data.id, kind, ...l })} />
}

function DecideDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [outcome, setOutcome] = useState('')
  const save = api.taxes.decideObjection.useMutation({ success: 'Eingetragen, die Klagefrist ist notiert', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Entscheidung über den Einspruch" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="decide" busy={save.isPending}>Eintragen</Button></>}>
      <Form id="decide" className="grid gap-4" onSubmit={() => date && save.mutate({ clientId: client.id, id: data.id, date, outcome })}>
        <Field label="Vom"><DateInput value={date} onChange={setDate} /></Field>
        <Field label="Ergebnis"><TextInput value={outcome} onChange={setOutcome} placeholder="Zurückgewiesen, stattgegeben, teilweise" /></Field>
        <Details label="Geänderter Bescheid?"><p className="text-muted">Kommt nach dem Einspruch ein geänderter Bescheid, erfassen Sie ihn als neuen Bescheid. Er löst diesen ab.</p></Details>
      </Form>
    </Dialog>
  )
}
