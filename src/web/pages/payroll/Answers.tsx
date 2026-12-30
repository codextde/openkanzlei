import { useState } from 'react'
import { Inbox, Upload } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, upload, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Dialog, DropZone, Empty, Facts, Field, Segmented, Select, Spinner, Table, toast } from '../../kit/index.ts'
import { plural } from './parts.tsx'

type Answer = Out<'payroll', 'answers'>[number]
interface Imported { added: number; known: number; others: number; silent: number; accepted: string[]; breaches: string[] }

/** What the insurers and offices sent back. Nothing changes until somebody takes it over. */
export function Answers() {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.answers.use({ clientId: client.id })
  const [view, setView] = useState<'open' | 'all'>('open')
  const [importing, setImporting] = useState(false)
  const [shown, setShown] = useState<number | null>(null)
  if (!data) return <Spinner />
  const open = data.filter((a) => a.state === 'open')
  const rows = view === 'open' ? open : data
  const answer = data.find((a) => a.id === shown)
  return (
    <Card flush title="Rückmeldungen" actions={<>{data.length > open.length && <Segmented value={view} onChange={setView} label="Auswahl" items={[{ value: 'open', label: 'Offen' }, { value: 'all', label: 'Alle' }]} />}{mayWrite && <Button size="sm" icon={Upload} onClick={() => setImporting(true)}>Einlesen</Button>}</>}>
      <Table rows={rows} rowKey={(a) => a.id} onRow={(a) => setShown(a.id)} empty={<Empty icon={Inbox} title="Keine offenen Rückmeldungen">Antworten der Krankenkassen und anderer Stellen lassen sich als Datei einlesen. Jede kommt zu ihrem Vorgang und ändert nichts von selbst.</Empty>} columns={[
        { key: 'title', label: 'Rückmeldung', render: (a) => <><div>{a.title}</div><div className="text-sm text-muted">{a.who}</div></> },
        { key: 'day', label: 'Vom', width: 110, wide: true, render: (a) => formatDate(a.day) },
        { key: 'state', label: 'Stand', width: 170, sortable: false, render: (a) => (a.state === 'open' ? (a.options.length ? <Badge tone="accent">Vorschlag</Badge> : a.hint ? <Badge tone="warn">prüfen</Badge> : <Badge>zur Kenntnis</Badge>) : <Badge tone="good">{a.state === 'taken' ? 'übernommen' : 'erledigt'}</Badge>) },
      ]} />
      {answer && <AnswerDialog answer={answer} onClose={() => setShown(null)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </Card>
  )
}

function AnswerDialog({ answer: a, onClose }: { answer: Answer; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('lohn:write')
  const people = api.payroll.people.use({ clientId: client.id })
  const decide = api.payroll.decideAnswer.useMutation({ success: 'Erledigt', onSuccess: onClose })
  const assign = api.payroll.assignAnswer.useMutation({ success: 'Zugeordnet' })
  const change = mayWrite && a.state === 'open'
  return (
    <Dialog open onClose={onClose} title={a.title} hint={`${a.who}, vom ${formatDate(a.day)}`} footer={
      <><Button onClick={onClose}>Schließen</Button>{change && <Button busy={decide.isPending} onClick={() => decide.mutate({ clientId: client.id, id: a.id, option: null })}>Erledigt</Button>}
        {change && a.options.map((o, i) => <Button key={o.key} look={i === 0 ? 'primary' : undefined} busy={decide.isPending} onClick={() => decide.mutate({ clientId: client.id, id: a.id, option: o.key })}>{o.label}</Button>)}</>
    }>
      <div className="flex flex-col gap-4">
        <Facts items={a.facts} />
        {a.hint && <Callout tone={a.options.length ? 'accent' : 'warn'}>{a.hint}</Callout>}
        {change && a.employeeId === null && a.personal && people.data && (
          <Field label="Mitarbeiter" hint="In der Datei steht niemand, der hier eindeutig passt"><Select value="" onChange={(id) => id && assign.mutate({ clientId: client.id, id: a.id, employeeId: Number(id) })} options={[{ value: '', label: 'Zuordnen' }, ...people.data.map((p) => ({ value: String(p.id), label: p.name }))]} /></Field>
        )}
      </div>
    </Dialog>
  )
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Imported | null>(null)
  const read = async (files: File[]) => {
    setBusy(true)
    setError(null)
    const sum: Imported = { added: 0, known: 0, others: 0, silent: 0, accepted: [], breaches: [] }
    try {
      for (const f of files) {
        const r = await upload<Imported>(`payroll/${client.id}/import/answers`, [f])
        for (const k of ['added', 'known', 'others', 'silent'] as const) sum[k] += r[k]
        sum.accepted.push(...r.accepted)
        sum.breaches.push(...r.breaches)
      }
      if (sum.added) toast(`${plural(sum.added, 'Rückmeldung', 'Rückmeldungen')} eingelesen`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setResult(sum)
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title="Rückmeldungen einlesen" hint="Entschlüsselte Dateien der Annahmestellen" footer={<Button look={result ? 'primary' : undefined} onClick={onClose}>Schließen</Button>}>
      <div className="flex flex-col gap-4">
        <DropZone compact accept=".txt,.xml,.dat,.dec" busy={busy} onFiles={(f) => void read(f)}>Dateien hierher ziehen oder auswählen</DropZone>
        {error && <Callout tone="bad">{error}</Callout>}
        {!result && <p className="text-muted">Gelesen werden Fehlermeldungen, Versicherungsnummern, Krankschreibungen, Entscheidungen über Erstattungen und A1-Bescheinigungen, Meldungen der Krankenkassen zu Entgelt und Betriebsrenten und die Antworten der Bundesagentur zu den Betriebsdaten. Dieselbe Datei zweimal eingelesen verdoppelt nichts.</p>}
        {result && !error && <Facts items={([['Neu', result.added], ['Schon eingelesen', result.known], ['Für andere Mandanten', result.others], ['Ohne Rückmeldung', result.silent]] as [string, number][]).filter(([label, n]) => n > 0 || label === 'Neu').map(([label, n]) => [label, String(n)])} />}
        {result && result.accepted.length > 0 && <Callout tone="good"><ul>{result.accepted.map((s) => <li key={s}>{s}</li>)}</ul></Callout>}
        {result && result.breaches.length > 0 && <Callout tone="warn" title="Weicht von der veröffentlichten Beschreibung ab"><ul>{result.breaches.slice(0, 6).map((s) => <li key={s}>{s}</li>)}</ul>{result.breaches.length > 6 && `Und ${result.breaches.length - 6} weitere.`}</Callout>}
      </div>
    </Dialog>
  )
}
