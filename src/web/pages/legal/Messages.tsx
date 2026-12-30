import { useState } from 'react'
import { Check, Download, FileArchive, Inbox, MailCheck, Send, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl, fileUrl } from '../../api.ts'
import { Badge, Button, Callout, Card, confirm } from '../../kit/index.ts'
import { when } from '../practice/parts.tsx'
import type { MatterData, TabProps } from './Matter.tsx'
import { MessageSheet } from './MessageSheet.tsx'
import { ReceiveMessages, Serve } from './ReceiveMessages.tsx'

type Message = MatterData['messages'][number]
export type Received = MatterData['received'][number]

/** What goes out over the beA and what came in, for one matter. */
export function Messages({ matter, mayWrite }: TabProps) {
  const [open, setOpen] = useState<'write' | 'receive' | null>(null)
  const [serving, setServing] = useState<Received | null>(null)
  const sent = api.legal.markSent.useMutation({ success: 'Als gesendet vermerkt' })
  const remove = api.legal.removeMessage.useMutation({ success: 'Gelöscht' })
  const { messages, received } = matter
  return (
    <>
      <Card title="Nachrichten über das beA" actions={mayWrite && <><Button size="sm" icon={Inbox} onClick={() => setOpen('receive')}>Eingang ablegen</Button><Button size="sm" icon={Send} onClick={() => setOpen('write')}>Nachricht vorbereiten</Button></>}>
        <p className="text-muted max-w-[80ch]">OpenKanzlei hat keine Verbindung zum beA; dafür braucht es die beA-Karte und eine zugelassene Schnittstelle. Hier entsteht die fertige Nachricht als Ordner, und exportierte Nachrichten aus dem beA kommen in die Akte.</p>
        {messages.some((m) => m.record && !m.sentAt) && (
          <div className="mt-4"><Callout title="So kommt die Nachricht ins beA">
            Dateien laden und die ZIP-Datei entpacken, denn Gerichte nehmen kein ZIP an. Im beA beim Empfänger auf „Externen Strukturdatensatz hochladen“ klicken und xjustiz_nachricht.xml wählen. Alle anderen Dateien über „Anhänge hochladen“ dazulegen, signieren und senden.
          </Callout></div>
        )}
        {messages.length > 0 && <ul className="grid gap-2.5 mt-4">{messages.map((m) => <SentRow key={m.id} message={m} matterId={matter.id} mayWrite={mayWrite} onSent={() => sent.mutate({ id: m.id })} onRemove={() => remove.mutate({ id: m.id })} />)}</ul>}
        {received.length > 0 && (
          <>
            <h3 className="font-semibold mt-6 mb-2.5">Eingegangen</h3>
            <ul className="grid gap-2.5">{received.map((r) => <ReceivedRow key={r.id} message={r} clientId={matter.clientId} onServe={mayWrite && !r.servedOn ? () => setServing(r) : undefined} />)}</ul>
          </>
        )}
      </Card>
      {open === 'write' && <MessageSheet matter={matter} onClose={() => setOpen(null)} />}
      {open === 'receive' && <ReceiveMessages matterId={matter.id} onClose={() => setOpen(null)} />}
      {serving && <Serve matter={matter} message={serving} onClose={() => setServing(null)} />}
    </>
  )
}

const SentRow = ({ message: m, matterId, mayWrite, onSent, onRemove }: { message: Message; matterId: number; mayWrite: boolean; onSent: () => void; onRemove: () => void }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-2.5">
    <span className="min-w-0 flex-1 basis-60"><span className="font-medium">{m.subject}</span><span className="block text-sm text-muted">{m.recipient}, {m.sentAt ? `gesendet ${when(m.sentAt)}` : `angelegt ${when(m.createdAt)}`}{m.record ? ', mit Strukturdatensatz' : ''}</span></span>
    {m.sentAt && <Badge tone="good">gesendet</Badge>}
    <Button size="sm" icon={Download} href={fileUrl(`legal/matters/${matterId}/messages/${m.id}/zip`)}>Dateien</Button>
    {mayWrite && !m.sentAt && <><Button size="sm" icon={Check} onClick={async () => (await confirm({ title: 'Ist die Nachricht über das beA raus?', text: 'Bitte vorher die Eingangsbestätigung des Gerichts prüfen (§ 130a Abs. 5 ZPO).', action: 'Ja, gesendet' })) && onSent()}>Gesendet</Button><Button size="sm" look="quiet" icon={Trash2} aria-label="Nachricht löschen" onClick={onRemove} /></>}
  </li>
)
const ReceivedRow = ({ message: r, clientId, onServe }: { message: Received; clientId: number; onServe?: () => void }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-2.5">
    <span className="min-w-0 flex-1 basis-60"><span className="font-medium">{r.title}</span><span className="block text-sm text-muted">{[r.sender, r.reference, r.at && `vom ${formatDate(r.at)}`, r.papers === 1 ? 'ein Dokument' : r.papers > 1 && `${r.papers} Dokumente`].filter(Boolean).join(', ')}</span></span>
    {r.urgent && <Badge tone="warn">eilt</Badge>}
    {r.servedOn ? <Badge tone="good">zugestellt {formatDate(r.servedOn)}</Badge> : r.receipt && <Badge tone="warn">Empfangsbekenntnis offen</Badge>}
    {r.documentId && <Button size="sm" icon={FileArchive} href={documentUrl(clientId, r.documentId, true)}>Original</Button>}
    {onServe && <Button size="sm" icon={MailCheck} onClick={onServe}>Zustellung eintragen</Button>}
  </li>
)
