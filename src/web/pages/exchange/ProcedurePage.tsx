import { useState } from 'react'
import { BookCheck, FileText } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import type { Section } from '~/core/exchange/procedureDoc.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, DateInput, Dialog, Field, Form, Page, Select, Spinner, Tabs, TextArea, TextInput } from '../../kit/index.ts'
import { dayOf } from './shared.tsx'

type Doc = Out<'exchange', 'procedureDoc'>

export default function ProcedurePage() {
  const client = useClient()
  const { data } = api.exchange.procedureDoc.use({ clientId: client.id })
  const mayWrite = useCan('stammdaten:write')
  const [tab, setTab] = useState<'text' | 'answers' | 'versions'>('text')
  const [finishing, setFinishing] = useState(false)
  if (!data) return <Page title="Verfahrensdokumentation"><Spinner /></Page>
  const last = data.versions[0]
  return (
    <Page title="Verfahrensdokumentation" hint={last ? `Fassung ${last.version}, gültig ab ${formatDate(last.validFrom)}` : 'Noch keine gültige Fassung'} actions={(
      <>
        <Button icon={FileText} href={fileUrl(`exchange/${client.id}/procedure/draft`)}>Entwurf als PDF</Button>
        {mayWrite && <Button look="primary" icon={BookCheck} disabled={data.missing.length > 0 || (Boolean(last) && data.changes.length === 0)} onClick={() => setFinishing(true)}>Fassung festschreiben</Button>}
      </>
    )}>
      {data.missing.length > 0 && <Callout tone="warn" title={data.missing.length === 1 ? 'Eine Angabe fehlt noch' : `${data.missing.length} Angaben fehlen noch`} actions={mayWrite && tab !== 'answers' && <Button size="sm" onClick={() => setTab('answers')}>Ausfüllen</Button>}>{data.missing.join(', ')}</Callout>}
      {last && data.changes.length > 0 && <Callout tone="warn" title={`Seit Fassung ${last.version} hat sich etwas geändert`}><ul>{data.changes.map((c) => <li key={c}>{c}</li>)}</ul></Callout>}
      <Tabs value={tab} onChange={setTab} items={[{ value: 'text', label: 'Text' }, { value: 'answers', label: 'Angaben' }, { value: 'versions', label: 'Fassungen', count: data.versions.length }]} />
      {tab === 'text' ? <DocumentText sections={data.sections} /> : tab === 'answers' ? <Answers data={data} /> : <Versions data={data} />}
      {finishing && <FinishDialog data={data} onClose={() => setFinishing(false)} />}
    </Page>
  )
}

const DocumentText = ({ sections }: { sections: Section[] }) => (
  <Card>
    <div className="max-w-[78ch] grid gap-6 py-2">
      {sections.map((s, i) => (
        <section key={s.title}>
          <h2 className="font-semibold text-base mb-1.5">{i + 1}&ensp;{s.title}</h2>
          <div className="grid gap-2">{s.text.map((t) => <p key={t} className={t.includes('[fehlt noch]') ? 'text-warn' : undefined}>{t}</p>)}</div>
          {s.list && <ul className="mt-2 grid gap-1 list-disc pl-5">{s.list.map((l) => <li key={l}>{l}</li>)}</ul>}
          {s.table && (
            <div className="mt-3 overflow-x-auto"><table className="w-full text-left">
              <thead><tr>{s.table.head.map((h) => <th key={h} className="text-sm font-medium text-muted border-b border-line-strong py-1.5 pr-4">{h}</th>)}</tr></thead>
              <tbody>{s.table.rows.map((r) => <tr key={r.join()}>{r.map((c, n) => <td key={n} className="align-top border-b border-line py-1.5 pr-4">{c}</td>)}</tr>)}</tbody>
            </table></div>
          )}
        </section>
      ))}
    </div>
  </Card>
)

function Answers({ data }: { data: Doc }) {
  const client = useClient()
  const mayWrite = useCan('stammdaten:write')
  const [draft, setDraft] = useState(data.answers)
  const save = api.exchange.saveProcedure.useMutation({ success: 'Gespeichert' })
  const groups = [...Map.groupBy(data.questions, (q) => q.group)]
  const store = (answers: typeof draft) => save.mutate({ clientId: client.id, answers })
  return (
    <Form onSubmit={() => store(draft)} className="grid gap-4 max-w-[860px]">
      {groups.map(([group, list]) => (
        <Card key={group} title={group}>
          <div className="grid gap-4">
            {list.map((q) => {
              const props = { value: draft[q.key] ?? '', disabled: !mayWrite, onChange: (v: string) => setDraft({ ...draft, [q.key]: v }) }
              return (
                <Field key={q.key} label={q.needed ? q.label : `${q.label} (freiwillig)`} hint={q.hint}>
                  {q.type === 'choice' ? <Select {...props} value={draft[q.key] || null} options={q.options!} onChange={(v) => { const next = { ...draft, [q.key]: v }; setDraft(next); store(next) }} /> : q.type === 'long' ? <TextArea rows={3} {...props} /> : <TextInput {...props} />}
                </Field>
              )
            })}
          </div>
        </Card>
      ))}
      {mayWrite && <div><Button type="submit" busy={save.isPending} disabled={JSON.stringify(draft) === JSON.stringify(data.answers)}>Angaben speichern</Button></div>}
    </Form>
  )
}

function Versions({ data }: { data: Doc }) {
  const client = useClient()
  if (!data.versions.length) return <p className="text-muted">Mit „Fassung festschreiben“ entsteht ein unveränderbares PDF, das zehn Jahre in der Belegablage bleibt.</p>
  return (
    <Card>
      <ol className="divide-y divide-line">
        {data.versions.map((v) => (
          <li key={v.version} className="py-3 first:pt-1 last:pb-1 flex justify-between gap-4">
            <div className="min-w-0">
              <div className="font-medium">Fassung {v.version}, gültig ab {formatDate(v.validFrom)}</div>
              <div className="text-sm text-muted">{dayOf(v.finalAt)}{v.by ? `, ${v.by}` : ''}</div>
              <ul className="mt-1">{v.changes.map((c) => <li key={c}>{c}</li>)}</ul>
            </div>
            <Button size="sm" icon={FileText} href={fileUrl(`exchange/${client.id}/procedure/${v.version}`)}>PDF</Button>
          </li>
        ))}
      </ol>
    </Card>
  )
}

function FinishDialog({ data, onClose }: { data: Doc; onClose: () => void }) {
  const client = useClient()
  const [validFrom, setValidFrom] = useState<string | null>(today())
  const finish = api.exchange.finishProcedure.useMutation({ success: (r) => `Fassung ${r.version} ist abgelegt`, onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Fassung festschreiben" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="finish" disabled={!validFrom} busy={finish.isPending}>Festschreiben</Button></>}>
      <Form id="finish" className="grid gap-3" onSubmit={() => validFrom && finish.mutate({ clientId: client.id, validFrom })}>
        <p className="text-muted">Danach ändert sich der Text dieser Fassung nicht mehr. {data.versions.length ? 'Die Änderungen zur letzten Fassung stehen im PDF.' : ''}</p>
        <Field label="Gültig ab"><DateInput value={validFrom} onChange={setValidFrom} /></Field>
      </Form>
    </Dialog>
  )
}
