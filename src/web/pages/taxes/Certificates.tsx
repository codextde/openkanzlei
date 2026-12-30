import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { certificates } from '~/core/tax/certificates.ts'
import { formOf } from '~/server/modules/taxes/forms/index.ts'
import { findGroup, splitPath, type Value } from '~/server/modules/taxes/forms/types.ts'
import { api, type Out, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Checkbox, cx, Details, Dialog, DropZone, Select, Spinner, toast } from '../../kit/index.ts'
import { show } from './FieldRow.tsx'
import type { ReturnData } from './useReturn.ts'

type Read = Out<'taxes', 'readCertificates'>
type Certificate = Read['certificates'][number]
type Line = Certificate['lines'][number]
type Choice = Line['choice']

/** Certificates from Mein ELSTER, laid beside the return; what is there already stays unless somebody chooses otherwise. */
export function Certificates({ data, documentIds, onClose }: { data: ReturnData; documentIds?: number[]; onClose: () => void }) {
  const client = useClient()
  const target = { clientId: client.id, id: data.id }
  const [ids, setIds] = useState<number[]>(documentIds ?? [])
  const [persons, setPersons] = useState<('A' | 'B' | null)[]>([])
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [busy, setBusy] = useState(false)
  const input = { ...target, documentIds: ids, persons, choices }
  const read = api.taxes.readCertificates.use(ids.length ? input : false, { keepPrevious: true })
  const stored = (api.taxes.documents.use(target).data ?? []).filter((d) => d.kind === 'tax').slice(0, 8)
  const take = api.taxes.takeCertificates.useMutation({ success: (r) => `${r.taken} ${r.taken === 1 ? 'Wert' : 'Werte'} übernommen`, onSuccess: onClose })
  const send = async (files: File[]) => {
    setBusy(true)
    try {
      setIds((await upload<{ ids: number[] }>(`taxes/${client.id}/${data.id}/upload`, files)).ids)
    } catch (e) {
      toast((e as Error).message, 'bad')
    }
    setBusy(false)
  }
  const list = ids.length ? (read.data?.certificates ?? []) : []
  const count = list.flatMap((c) => c.lines).filter((l) => l.choice !== 'leave').length
  return (
    <Dialog open size="lg" onClose={onClose} title="Bescheinigungen einlesen" hint="Die PDF, die Ihr Mandant in Mein ELSTER unter Bescheinigungen speichert, oder die gedruckte Lohnsteuerbescheinigung"
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!count} busy={take.isPending} onClick={() => take.mutate(input)}>{count ? `${count} ${count === 1 ? 'Wert' : 'Werte'} übernehmen` : 'Übernehmen'}</Button></>}>
      <div className="grid gap-5">
        {!list.length && (
          <>
            <DropZone compact busy={busy} accept="application/pdf,image/*" onFiles={(files) => void send(files)}>PDF oder Scan hierher ziehen oder auswählen, auch mehrere</DropZone>
            {stored.length > 0 && <Details label="Schon in den Dokumenten"><div className="grid gap-1">{stored.map((d) => <button key={d.id} type="button" className="text-left text-accent hover:underline" onClick={() => setIds([d.id])}>{d.title ?? d.name}{d.date && <span className="text-muted">, {formatDate(d.date)}</span>}</button>)}</div></Details>}
            {ids.length > 0 && read.isPending && <Spinner />}
            {read.error && <Callout tone="warn">{read.error.message}</Callout>}
          </>
        )}
        {read.data && read.data.unread.length > 0 && <Callout tone="warn" title="Nicht gelesen">{read.data.unread.join(', ')}. Bitte die Werte von Hand eintragen.</Callout>}
        {list.map((c, n) => (
          <Section key={n} data={data} certificate={c} choice={read.data!.joint || !c.person} names={read.data!.names}
            onPerson={(p) => setPersons(list.map((x, i) => (i === n ? p : (persons[i] ?? x.person))))} onChoice={(path, choice) => setChoices({ ...choices, [`${n}:${path}`]: choice })} />
        ))}
      </div>
    </Dialog>
  )
}

interface SectionProps {
  data: ReturnData
  certificate: Certificate
  /** The person can be chosen. */
  choice: boolean
  names: Read['names']
  onPerson: (person: 'A' | 'B') => void
  onChoice: (path: string, choice: Choice) => void
}
function Section({ data, certificate: c, choice, names, onPerson, onChoice }: SectionProps) {
  return (
    <section className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{[certificates[c.kind], c.year].filter(Boolean).join(' ')}{c.issuer && <span className="font-normal text-muted">, {c.issuer}</span>}</h3>
        {choice && !c.problem && c.kind !== 'savings' && <Select className="w-44!" aria-label="Person" value={c.person} onChange={(p) => p && onPerson(p as 'A' | 'B')} empty="Bitte Person wählen" options={(['A', 'B'] as const).filter((p) => p === 'A' || names.B).map((p) => ({ value: p, label: names[p] || 'Person A' }))} />}
      </div>
      {c.problem && <Callout tone="warn">{c.problem} Daraus wird nichts übernommen.</Callout>}
      {c.kind === 'savings' ? <p className="text-muted">{c.unclear.join(', ')}. Für die Arbeitnehmer-Sparzulage gibt es in der Erklärung hier kein Feld.</p>
        : !c.problem && !c.person && <Callout tone="warn">Die Identifikationsnummer gehört zu niemandem in dieser Erklärung.{c.name && ` Auf der Bescheinigung steht ${c.name}.`} Bitte wählen Sie die Person.</Callout>}
      {c.lines.length > 0 && <ul className="border-t border-line">{c.lines.map((l) => <Row key={l.path} data={data} line={l} onChoice={(x) => onChoice(l.path, x)} />)}</ul>}
      {c.kind !== 'savings' && c.unclear.length > 0 && <Details label={`Ohne eigenes Feld (${c.unclear.length})`}><ul className="grid gap-1">{c.unclear.map((text, i) => <li key={i} className="break-words">{text}</li>)}</ul></Details>}
    </section>
  )
}

function Row({ data, line: l, onChoice }: { data: ReturnData; line: Line; onChoice: (choice: Choice) => void }) {
  const at = splitPath(l.path)
  const field = findGroup(formOf(data), at.group)!.fields.find((f) => f.id === at.field)!
  const words = (v: Value) => show(field, v)
  const same = l.current === l.value && l.choice !== 'add'
  const differs = l.current !== null && !same && !l.taken && l.twin !== 'same'
  const said = l.taken ? 'Aus dieser Datei schon übernommen' : l.twin === 'same' ? 'Aus einer anderen Datei schon übernommen' : same ? 'Steht schon so in der Erklärung' : l.twin ? `Von dieser Stelle ist schon ein anderer Betrag übernommen${l.old ? `: ${words(l.old.value)}` : ''}. In der Erklärung: ${words(l.current)}` : `In der Erklärung: ${words(l.current)}`
  return (
    <li className="border-b border-line py-2 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1">
      <Checkbox checked={l.taken || l.choice !== 'leave'} disabled={l.taken} onChange={(on) => onChoice(!on ? 'leave' : l.twin === 'same' ? 'add' : l.usual === 'leave' ? 'take' : l.usual)} label={
        <span title={l.text}>
          {l.label}
          {l.current !== null && <span className={cx('block text-sm', differs ? 'text-warn' : 'text-muted')}>{said}</span>}
        </span>
      } />
      <span className="text-right tabular-nums">{words(l.value)}</span>
      {(differs || l.twin === 'same') && l.money && l.choice !== 'leave' && <Select className="w-44! col-start-2" aria-label={`${l.label}: was mit dem vorhandenen Betrag geschieht`} value={l.choice} onChange={(x) => onChoice(x as Choice)} options={{ take: 'Betrag ersetzen', add: 'Dazurechnen' }} />}
    </li>
  )
}
