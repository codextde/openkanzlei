import { type ReactNode, useState } from 'react'
import { CheckSquare, ExternalLink, FileText, PenLine, Plus, Users } from 'lucide-react'
import { sectors, type SubsidyProfile, subsidyKinds } from '~/core/advisory/subsidies.ts'
import { formatDate } from '~/core/dates.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, Dialog, Empty, Field, Form, MoneyInput, NumberInput, Page, Spinner } from '../../kit/index.ts'
import { EditProgramme } from './SubsidyForm.tsx'
import { Sides } from './shared.tsx'

type Programme = Out<'advisory', 'subsidies'>['programmes'][number]
const search = 'https://www.foerderdatenbank.de/FDB/DE/Home/home.html'
const groups = { yes: 'Passt', open: 'Könnte passen', no: 'Passt nicht' } as const
export const Picks = <K extends string>({ options, value, onChange }: { options: Record<K, string>; value: K[]; onChange: (value: K[]) => void }) => (
  <div className="grid grid-cols-2 gap-x-3">{(Object.keys(options) as K[]).map((k) => <Checkbox key={k} checked={value.includes(k)} onChange={(on) => onChange(on ? [...value, k] : value.filter((x) => x !== k))} label={options[k]} />)}</div>
)

export function Subsidies({ title, tabs }: { title: string; tabs: ReactNode }) {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const { data, error } = api.advisory.subsidies.use({ clientId: client.id }, { keepPrevious: false })
  const [editing, setEditing] = useState<Programme | 'new' | null>(null)
  const [asking, setAsking] = useState<Programme | null>(null)
  if (error || !data) return <Page title={title}>{tabs}{error ? <Card><Empty title={error.message} /></Card> : <Spinner />}</Page>
  const fitting = data.programmes.some((p) => p.match.fit !== 'no')
  const add = mayWrite && <Button look={data.programmes.length ? 'plain' : 'primary'} icon={Plus} onClick={() => setEditing('new')}>Programm eintragen</Button>
  return (
    <Page title={title} actions={<><Button icon={ExternalLink} onClick={() => window.open(search, '_blank', 'noreferrer')}>Förderdatenbank des Bundes</Button>{data.programmes.length > 0 && add}{fitting && <Button look="primary" icon={FileText} onClick={() => window.open(fileUrl(`advisory/${client.id}/subsidies/pdf`), '_blank')}>PDF</Button>}</>}>
      {tabs}
      <Sides inputs={<Profile key={client.id} profile={data.profile} disabled={!mayWrite} />}>
        {data.programmes.length === 0 ? (
          <Card><Empty title="Noch keine Programme in der Liste" action={add}>Die Liste führt Ihre Kanzlei selbst, für alle Mandanten. Suchen Sie in der Förderdatenbank des Bundes und tragen Sie ein, was für Ihre Mandanten in Frage kommt. OpenKanzlei vergleicht dann Branche, Größe und Bundesland.</Empty></Card>
        ) : (Object.keys(groups) as (keyof typeof groups)[]).map((fit) => {
          const list = data.programmes.filter((p) => p.match.fit === fit)
          return list.length > 0 && <Card key={fit} title={groups[fit]}><ul className="-my-1">{list.map((p) => <Row key={p.id} programme={p} mayWrite={mayWrite} onEdit={() => setEditing(p)} onAsk={() => setAsking(p)} />)}</ul></Card>
        })}
      </Sides>
      {editing && <EditProgramme programme={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {asking && <Clients programme={asking} onClose={() => setAsking(null)} />}
    </Page>
  )
}

function Row({ programme: p, mayWrite, onEdit, onAsk }: { programme: Programme; mayWrite: boolean; onEdit: () => void; onAsk: () => void }) {
  const client = useClient()
  const task = api.advisory.subsidyTask.useMutation({ success: 'Aufgabe angelegt' })
  const mayTask = useCan('kanzlei:write')
  const no = p.match.fit === 'no'
  return (
    <li className="border-b border-line last:border-0 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold"><a className="hover:underline" href={p.link} target="_blank" rel="noreferrer">{p.name}</a><Badge>{subsidyKinds[p.kind]}</Badge></h3>
          <p className="text-muted">{[p.provider, p.amount].filter(Boolean).join(', ')}</p>
        </div>
        {mayWrite && <Button size="sm" look="quiet" icon={PenLine} aria-label={`${p.name} ändern`} onClick={onEdit} />}
      </div>
      {p.match.reasons.length > 0 && <p className={no ? 'text-bad mt-1' : 'text-warn mt-1'}>{p.match.reasons.map((r) => r.text).join(', ')}</p>}
      {!no && (
        <>
          {p.conditions && <p className="mt-1.5 whitespace-pre-line max-w-[80ch]">{p.conditions}</p>}
          <p className="text-sm text-muted mt-1.5">{[p.beforeStart && 'Antrag vor Beginn des Vorhabens', p.deadline && `Frist ${formatDate(p.deadline)}`].filter(Boolean).join(', ')}</p>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <Button size="sm" icon={ExternalLink} onClick={() => window.open(p.link, '_blank', 'noreferrer')}>Bedingungen</Button>
            {mayWrite && mayTask && <Button size="sm" icon={CheckSquare} busy={task.isPending} onClick={() => task.mutate({ clientId: client.id, id: p.id })}>Aufgabe anlegen</Button>}
            <Button size="sm" look="quiet" icon={Users} onClick={onAsk}>Für wen noch?</Button>
          </div>
        </>
      )}
      <p className={p.match.stale ? 'text-sm text-warn mt-1.5' : 'text-sm text-faint mt-1.5'}>Bedingungen geprüft am {formatDate(p.checkedOn)}{p.match.stale && ', bitte erneut ansehen'}</p>
    </li>
  )
}

function Profile({ profile, disabled }: { profile: SubsidyProfile & { saved: boolean }; disabled: boolean }) {
  const client = useClient()
  const [form, setForm] = useState(profile)
  const set = (change: Partial<SubsidyProfile>) => setForm({ ...form, ...change })
  const save = api.advisory.saveSubsidyProfile.useMutation({ success: 'Gespeichert' })
  const { sectors: chosen, employees, turnover, balance, founded } = form
  return (
    <Card title="Der Betrieb">
      <Form onSubmit={() => save.mutate({ clientId: client.id, sectors: chosen, employees, turnover, balance, founded })}>
        <fieldset disabled={disabled} className="grid gap-4">
          {!profile.saved && <p className="text-sm text-muted">Vorschlag aus Lohn und letztem Jahresabschluss. Bitte prüfen und speichern.</p>}
          <section><h3 className="text-sm font-medium text-muted mb-1">Branche</h3><Picks options={sectors} value={chosen} onChange={(list) => set({ sectors: list })} /></section>
          <Field label="Beschäftigte" hint="Auf volle Stellen gerechnet, mit verbundenen Unternehmen"><NumberInput value={employees} onChange={(v) => set({ employees: v })} /></Field>
          <Field label="Umsatz im letzten Jahr"><MoneyInput value={turnover} onChange={(v) => set({ turnover: v })} /></Field>
          <Field label="Bilanzsumme"><MoneyInput value={balance} onChange={(v) => set({ balance: v })} /></Field>
          <Field label="Gegründet im Jahr"><NumberInput digits={0} value={founded} onChange={(v) => set({ founded: v })} /></Field>
          {!disabled && <div><Button type="submit" look="primary" busy={save.isPending}>Speichern</Button></div>}
        </fieldset>
      </Form>
    </Card>
  )
}

function Clients({ programme, onClose }: { programme: Programme; onClose: () => void }) {
  const { data, error } = api.advisory.subsidyClients.use({ id: programme.id })
  return (
    <Dialog open onClose={onClose} title="Für wen passt es?" hint={programme.name} footer={<Button onClick={onClose}>Schließen</Button>}>
      {error ? <Empty title={error.message} /> : !data ? <Spinner /> : data.length === 0 ? <Empty title="Kein Mandant passt" /> : (
        <ul>{data.map((c) => <li key={c.clientId} className="flex flex-wrap items-center justify-between gap-2 border-b border-line last:border-0 py-2"><a className="font-medium hover:underline" href={`/m/${c.clientId}/finanzierung?ansicht=foerderung`}>{c.name}</a><span className="text-sm text-muted">{c.fit === 'yes' ? 'passt' : c.open.join(', ')}</span></li>)}</ul>
      )}
    </Dialog>
  )
}
