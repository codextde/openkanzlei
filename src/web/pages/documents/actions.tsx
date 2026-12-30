import { useEffect, useId, useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Checkbox, Dialog, Empty, Field, Form, Select, Spinner, TextInput } from '../../kit/index.ts'
import { orderName } from './parts.tsx'

interface Props {
  ids: number[]
  onClose: () => void
  onDone?: () => void
}
const some = (ids: number[]) => (ids.length === 1 ? 'Dokument' : `${ids.length} Dokumente`)

/** Who may see these documents at all. Everybody else does not find them, whatever other rights they have. */
export function LimitDialog({ ids, now, onClose, onDone }: Props & { now?: { people: { id: number }[]; groups: { id: number }[] } | null }) {
  const client = useClient()
  const { data } = api.documents.limitChoices.use({ clientId: client.id })
  const [people, setPeople] = useState(now?.people.map((p) => p.id) ?? [])
  const [groups, setGroups] = useState(now?.groups.map((g) => g.id) ?? [])
  const [error, setError] = useState<string>()
  const save = api.documents.setLimit.useMutation({ success: (_, i) => (i.people.length + i.groups.length ? 'Zugriff beschränkt' : 'Wieder für alle mit dem Recht sichtbar'), onSuccess: () => (onClose(), onDone?.()), onError: (e) => (setError(e.message), true) })
  const flip = (list: number[], id: number, on: boolean) => (on ? [...list, id] : list.filter((x) => x !== id))
  const send = (p: number[], g: number[]) => save.mutate({ clientId: client.id, ids, people: p, groups: g })
  return (
    <Dialog open onClose={onClose} title={ids.length === 1 ? 'Zugriff auf das Dokument' : `Zugriff auf ${ids.length} Dokumente`} hint={`Nur wer hier angekreuzt ist, kann ${ids.length === 1 ? 'es' : 'sie'} finden und öffnen. Das gilt auch für Suche, Mandantenexport und Assistent.`}
      footer={
        <>
          {now && <Button className="mr-auto" onClick={() => send([], [])}>Beschränkung aufheben</Button>}
          <Button onClick={onClose}>Abbrechen</Button>
          <Button look="primary" busy={save.isPending} disabled={people.length + groups.length === 0} onClick={() => send(people, groups)}>Beschränken</Button>
        </>
      }>
      {!data ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          {error && <Callout tone="bad">{error}</Callout>}
          {data.groups.length > 0 && (
            <fieldset><legend className="text-sm font-medium text-muted mb-1">Gruppen</legend>
              {data.groups.map((g) => <Checkbox key={g.id} checked={groups.includes(g.id)} onChange={(on) => setGroups(flip(groups, g.id, on))} label={<>{g.name} <span className="text-muted">{g.people.map((p) => p.name).join(', ')}</span></>} />)}
            </fieldset>
          )}
          <fieldset><legend className="text-sm font-medium text-muted mb-1">Personen</legend>
            <div className="grid sm:grid-cols-2 gap-x-6">
              {data.people.map((p) => <Checkbox key={p.id} checked={people.includes(p.id)} onChange={(on) => setPeople(flip(people, p.id, on))} label={<>{p.name} {p.side === 'client' && <span className="text-muted">Mandant</span>}</>} />)}
            </div>
          </fieldset>
        </div>
      )}
    </Dialog>
  )
}

/** Sends documents through the stages of a workflow. */
export function StartRunDialog({ ids, onClose, onDone }: Props) {
  const client = useClient()
  const { data } = api.documents.flowsFor.use({ clientId: client.id, id: ids[0]! })
  const [flowId, setFlowId] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const form = useId()
  const chosen = data?.find((f) => f.id === flowId) ?? data?.[0]
  const start = api.documents.startRun.useMutation({ success: 'Umlauf gestartet', onSuccess: () => (onClose(), onDone?.()) })
  return (
    <Dialog open onClose={onClose} title={`${some(ids)} in Umlauf geben`}
      footer={data?.length !== 0 && <><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form={form} disabled={!chosen} busy={start.isPending}>Starten</Button></>}>
      {!data ? <Spinner /> : data.length === 0 ? (
        <Empty title="Für diese Art gibt es keinen Umlauf" action={<Button href="~/dokumente?bereich=umlaeufe&ansicht=ablaeufe">Ablauf anlegen</Button>}>Ein Ablauf legt fest, wer ein Dokument nacheinander bearbeitet oder abzeichnet und bis wann.</Empty>
      ) : (
        <Form id={form} className="flex flex-col gap-4" onSubmit={() => chosen && start.mutate({ clientId: client.id, ids, flowId: chosen.id, note: note.trim() || null })}>
          <Field label="Ablauf" hint={chosen?.stages.join(', dann ')}><Select value={chosen?.id} options={data.map((f) => ({ value: f.id, label: f.name }))} onChange={setFlowId} /></Field>
          <Field label="Worum geht es?"><TextInput value={note} onChange={setNote} placeholder="zum Beispiel: Bitte bis Freitag unterschreiben" /></Field>
        </Form>
      )}
    </Dialog>
  )
}

export function EngagementDialog({ ids, now, onClose, onDone }: Props & { now?: number | null }) {
  const client = useClient()
  const { data } = api.documents.engagementsFor.use({ clientId: client.id })
  const [chosen, setChosen] = useState<number | null>(now ?? null)
  const form = useId()
  const save = api.documents.linkEngagement.useMutation({ success: (_, i) => (i.engagementId ? 'Dem Auftrag zugeordnet' : 'Zuordnung gelöst'), onSuccess: () => (onClose(), onDone?.()) })
  return (
    <Dialog open size="sm" onClose={onClose} title={`${some(ids)} einem Auftrag zuordnen`}
      footer={data?.length !== 0 && <><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form={form} disabled={chosen === (now ?? null)} busy={save.isPending}>Zuordnen</Button></>}>
      {!data ? <Spinner /> : data.length === 0 ? <Empty title="Für diesen Mandanten gibt es keinen Auftrag" action={<Button href="~/auftraege">Zu den Aufträgen</Button>} /> : (
        <Form id={form} onSubmit={() => save.mutate({ clientId: client.id, ids, engagementId: chosen })}>
          <Field label="Auftrag"><Select value={chosen} empty="Keiner" options={data.map((e) => ({ value: e.id, label: orderName(e) }))} onChange={(id: number | '') => setChosen(id || null)} /></Field>
        </Form>
      )}
    </Dialog>
  )
}

/** The document stays, whatever the retention period says. */
export function HoldDialog({ ids, onClose, onDone }: Props) {
  const client = useClient()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string>()
  const form = useId()
  const save = api.documents.setHold.useMutation({ success: 'Löschsperre gesetzt', onSuccess: () => (onClose(), onDone?.()), onError: (e) => (setError(e.message), true) })
  useEffect(() => setError(undefined), [reason])
  return (
    <Dialog open size="sm" onClose={onClose} title="Löschsperre setzen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form={form} busy={save.isPending}>Sperren</Button></>}>
      <Form id={form} onSubmit={() => save.mutate({ clientId: client.id, ids, reason })}>
        <Field label="Grund" error={error} hint={`${ids.length === 1 ? 'Das Dokument bleibt' : 'Die Dokumente bleiben'}, bis jemand die Sperre aufhebt, auch nach Ablauf der Aufbewahrungsfrist und im Papierkorb.`}><TextInput value={reason} onChange={setReason} placeholder="Rechtsstreit, Betriebsprüfung" /></Field>
      </Form>
    </Dialog>
  )
}
