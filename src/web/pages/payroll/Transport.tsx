import { type ReactNode, useState } from 'react'
import { Check, Download, MoreHorizontal, RotateCcw, Send } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, Facts, Menu, Spinner, Table, toast } from '../../kit/index.ts'
import { file } from './parts.tsx'
import { TransportSetup } from './TransportSetup.tsx'

export type Transport = Out<'payroll', 'svTransport'>
type State = Transport
type Sending = State['sendings'][number]
export const useTransport = () => api.payroll.svTransport.use({ clientId: useClient().id }).data

/** Whether files can go out, and what to do until then. */
export function TransportNote({ s, children = 'Bis dahin geben Sie im SV-Meldeportal ab und finden hier vorab, was fehlt: Der Inhalt ist nach den veröffentlichten Feldregeln geprüft.' }: { s: State; children?: ReactNode }) {
  const ends = s.certificate && s.certificate.days <= 30 && !s.request ? `Das Zertifikat des Absenders ${s.sender} ${s.certificate.days < 0 ? 'ist am' : 'endet am'} ${formatDate(s.certificate.to)}${s.certificate.days < 0 ? ' abgelaufen' : ''}. Bitte jetzt ein neues beantragen, das Trust Center rät zu zwei bis vier Wochen Vorlauf.` : null
  return (
    <>
      {ends && <Callout tone="warn">{ends}</Callout>}
      {s.backup && s.missing.length === 0 && !s.settings.test && <Callout tone="warn" title="Senden wartet auf die Dateinummern">{`Diese Daten stammen aus der Sicherung vom ${formatDate(s.backup)}. Bevor wieder echte Dateien hinausgehen, bestätigt ein Administrator unter „Einrichten“ die letzten Dateinummern.`}</Callout>}
      {s.missing.length > 0 ? (
        <Callout tone="warn" title="Senden geht noch nicht">
          {`Es fehlt: ${s.missing.join(', ')}. `}{!s.settings.product && 'Die Annahmestellen nehmen Dateien nur aus Programmen mit der Systemprüfung der ITSG an (§ 95b SGB IV), und OpenKanzlei hat sie noch nicht. '}{children}
        </Callout>
      ) : (
        <Callout tone={s.settings.test ? 'accent' : 'warn'} title={s.settings.test ? 'Testbetrieb' : 'Echtbetrieb'}>
          {s.settings.test ? 'Dateien gehen als Testdaten hinaus und gelten nicht als abgegeben. ' : 'Dateien gehen als echte Daten hinaus. '}Senden und Abholen sind nach den veröffentlichten Beschreibungen gebaut und nur gegen eine eigene Gegenstelle geprüft, noch nie gegen die echten Server.
        </Callout>
      )}
    </>
  )
}

export function TransportCard({ s }: { s: State }) {
  const [open, setOpen] = useState(false)
  const mayCommit = useCan('lohn:commit')
  return (
    <Card title="Senden" actions={mayCommit && <Button size="sm" onClick={() => setOpen(true)}>Einrichten</Button>}>
      <Facts items={[
        ['Zulassung der ITSG', s.settings.product ? `Produkt ${s.settings.product}, Modifikation ${s.settings.modification}` : 'fehlt'],
        ['Zertifikat', s.certificate ? `gültig bis ${formatDate(s.certificate.to)}` : s.request ? `beantragt am ${formatDate(s.request.on)}` : 'fehlt'],
        ...(s.ofFirm ? [['Mandant freigegeben', s.release ? `am ${formatDate(s.release.on)}` : 'nein'] as [string, string]] : []),
        ['Annahmestellen', s.offices ? `${s.offices.count}, gültig bis ${formatDate(s.offices.until)}` : 'Liste fehlt'],
        ['Sperrliste', s.revoked ? `vom ${formatDate(s.revoked.from)}` : 'fehlt'],
        ['Betrieb', s.settings.test ? 'Test' : 'Echt'],
      ]} />
      {open && <TransportSetup s={s} onClose={() => setOpen(false)} />}
    </Card>
  )
}

const SendingBadge = ({ s }: { s: Sending }) =>
  s.state === 'accepted' ? <Badge tone={s.test ? 'plain' : 'good'}>{s.test ? 'Test angenommen' : `${s.server === 'other' ? 'anders übermittelt' : 'gesendet'} am ${formatDate(s.createdAt.slice(0, 10))}`}</Badge> : s.state === 'refused' ? <Badge tone="bad">nicht angenommen</Badge> : <Badge tone="warn">ungeklärt</Badge>

export interface WrittenFile {
  id: number
  title: string
  /** Receiver, number and content in a line. */
  text: string
  createdAt: string
  /** The trust centre publishes a certificate for the receiver. */
  reached: boolean
  badge?: ReactNode
  /** Holds records of single notices, which can be asked for once more. */
  records: boolean
}
/** The files written so far, how each fared, and the way out. */
export function StoredFiles({ files, s, actions }: { files: WrittenFile[]; s: State; actions?: ReactNode }) {
  const client = useClient()
  const mayCommit = useCan('lohn:commit')
  const [asking, setAsking] = useState<Sending | null>(null)
  const send = api.payroll.sendSvFile.useMutation({ onSuccess: (r) => toast(r.state === 'accepted' ? (r.test ? 'Der Testlauf ist angenommen.' : 'Die Datei ist angenommen.') : r.text, r.state === 'accepted' ? 'plain' : 'bad') })
  const settle = api.payroll.settleSvSending.useMutation({ success: 'Vermerkt' })
  const elsewhere = api.payroll.sentSvElsewhere.useMutation({ success: 'Vermerkt' })
  const last = new Map<number, Sending>()
  for (const x of s.sendings) if (!last.has(x.fileId) || (last.get(x.fileId)!.test && !x.test)) last.set(x.fileId, x)
  const go = async (f: WrittenFile) => {
    const what = `${f.title}, ${f.text}.`
    if (await confirm({ title: s.settings.test ? 'Als Test senden?' : 'Datei senden?', text: s.settings.test ? `${what} Sie geht als Testdatei hinaus und gilt nicht als abgegeben.` : `${what} Echte Meldungen lassen sich nicht zurückholen, nur stornieren.`, action: 'Senden' })) send.mutate({ clientId: client.id, id: f.id })
  }
  const note = async (f: WrittenFile) => {
    if (await confirm({ title: 'Als übermittelt vermerken?', text: `${f.title}, ${f.text}. Für Dateien, die ein anderes Programm oder ein Dienstleister schon gesendet hat. OpenKanzlei sendet dabei nichts, die Vorgänge gelten danach als abgegeben.`, action: 'Vermerken' })) elsewhere.mutate({ clientId: client.id, id: f.id })
  }
  const clear = async (x: Sending, arrived: boolean) => {
    const text = `Bitte vorher bei der Annahmestelle nachfragen: Datei ${x.name} vom ${formatDate(x.createdAt.slice(0, 10))}, Absender ${s.sender}. ${arrived ? 'Die Vorgänge gelten danach als abgegeben.' : 'Danach lässt sich die Datei noch einmal senden. War sie doch angekommen, ist alles doppelt gemeldet.'}`
    if (await confirm({ title: arrived ? 'Als angekommen vermerken?' : 'Als nicht angekommen vermerken?', text, action: 'Vermerken', danger: !arrived })) settle.mutate({ clientId: client.id, id: x.id, arrived })
  }
  return (
    <Card flush title="Geschriebene Dateien" actions={actions}>
      <Table rows={files} rowKey={(f) => f.id} columns={[
        { key: 'title', label: 'Datei', render: (f) => {
          const x = last.get(f.id)
          return <><div>{f.title}</div><div className="text-sm text-muted">{f.text}</div>{(x || f.badge || !f.reached) && <div className="flex flex-wrap items-center gap-2 mt-1">{x && <SendingBadge s={x} />}{f.badge}{x && x.state !== 'accepted' && <span className="text-sm text-muted">{x.text ?? 'Die Übertragung ist abgebrochen.'}</span>}{!f.reached && !x && <span className="text-sm text-muted">Nicht zu senden, das Trust Center führt kein Zertifikat dieser Stelle.</span>}</div>}</>
        } },
        { key: 'createdAt', label: 'Erstellt', width: 110, wide: true, render: (f) => formatDate(f.createdAt.slice(0, 10)) },
        { key: 'x', label: '', width: 170, sortable: false, render: (f) => {
          const x = last.get(f.id)
          const open = mayCommit && (!x || !!x.test || x.state === 'refused')
          const ready = open && s.missing.length === 0 && f.reached
          const unclear = mayCommit && x?.state === 'sending' && !x.test
          const arrived = mayCommit && f.records && x?.state === 'accepted' && !x.test
          const plain = file(client.id, `sv-file/${f.id}`)
          return (
            <div className="flex justify-end gap-2">
              {ready ? <Button size="sm" icon={Send} busy={send.isPending && send.variables?.id === f.id} onClick={() => void go(f)}>Senden</Button> : <Button size="sm" icon={Download} href={plain}>Öffnen</Button>}
              {(open || unclear || arrived) && (
                <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Weitere Aktionen" {...t} />} items={[
                  ready && { label: 'Öffnen', icon: Download, href: plain },
                  ready && { label: 'Verschlüsselt mit Auftragssatz', icon: Download, href: `${plain}/encrypted` },
                  open && { label: 'Anders übermittelt', icon: Check, onSelect: () => void note(f) },
                  unclear && { label: 'Ist angekommen', icon: Check, onSelect: () => void clear(x, true) },
                  unclear && { label: 'Ist nicht angekommen', onSelect: () => void clear(x, false), danger: true },
                  arrived && { label: 'Erneut anfragen', icon: RotateCcw, onSelect: () => setAsking(x) },
                ]} />
              )}
            </div>
          )
        } },
      ]} />
      {asking && <AskAgain sending={asking} onClose={() => setAsking(null)} />}
    </Card>
  )
}

/** Records without an answer go back to those that are ready. */
function AskAgain({ sending: x, onClose }: { sending: Sending; onClose: () => void }) {
  const client = useClient()
  const { data } = api.payroll.svSentRows.use({ clientId: client.id, id: x.id })
  const [chosen, setChosen] = useState<number[]>([])
  const ask = api.payroll.askSvAgain.useMutation({ success: 'Die Vorgänge sind wieder offen.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Erneut anfragen" hint={`Datei ${x.name} vom ${formatDate(x.createdAt.slice(0, 10))}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!chosen.length} busy={ask.isPending} onClick={() => ask.mutate({ clientId: client.id, id: x.id, records: chosen })}>Wieder öffnen</Button></>}>
      <div className="flex flex-col gap-4">
        <p className="text-muted">Für Vorgänge, auf die keine Antwort kommt oder die eine Stelle noch einmal haben will. Sie stehen danach wieder unter „Bereit“ und gehen als neue Datensätze hinaus. Meldungen, Beitragsnachweise und Bescheinigungen öffnen Sie dort wieder, wo sie als abgegeben stehen.</p>
        {!data ? <Spinner /> : data.length === 0 ? <p>In dieser Datei steht nichts, was sich erneut anfragen lässt.</p> : data.map((r) => <Checkbox key={r.id} checked={chosen.includes(r.id)} onChange={(on) => setChosen(on ? [...chosen, r.id] : chosen.filter((id) => id !== r.id))} label={`${r.who}, ${r.title}`} />)}
      </div>
    </Dialog>
  )
}

/** Fetched files the program cannot take to anybody. */
export function UnreadFiles({ s }: { s: State }) {
  const client = useClient()
  const done = api.payroll.doneSvAnswer.useMutation({ success: 'Erledigt' })
  if (!s.unread.length) return null
  return (
    <Card flush title="Abgeholt, aber nicht zugeordnet">
      <p className="px-4 pb-3 text-sm text-muted">{`Diese Dateien passen zu keinem Mandanten sicher oder ließen sich nicht öffnen. Bitte ansehen und dann auf „Erledigt“ klicken. Ihr Inhalt wird nach ${s.keptFor} Tagen gelöscht.`}</p>
      <Table rows={s.unread} rowKey={(u) => u.id} columns={[
        { key: 'name', label: 'Datei', render: (u) => <><div>{u.name || 'ohne Namen'}</div><div className="text-sm text-muted">{`von ${u.receiver}, abgeholt am ${formatDate(u.fetchedAt.slice(0, 10))}`}</div>{u.text && <div className="text-sm text-muted">{u.text}</div>}</> },
        { key: 'x', label: '', width: 200, sortable: false, render: (u) => <div className="flex justify-end gap-2"><Button size="sm" icon={Download} href={file(client.id, `sv-answer/${u.id}`)}>Öffnen</Button><Button size="sm" busy={done.isPending} onClick={() => done.mutate({ clientId: client.id, id: u.id })}>Erledigt</Button></div> },
      ]} />
    </Card>
  )
}
