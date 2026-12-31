import { FileText, Paperclip } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Callout, Dialog, Spinner, Switch } from '../../kit/index.ts'

/** One mail from the history of a client. */
export function MailDialog({ id, onLeave, onClose }: { id: number; onLeave: (href: string) => void; onClose: () => void }) {
  const mayWrite = useCan('kanzlei:write')
  const { data: m, error } = api.practice.mail.use({ id })
  const hide = api.practice.hideMail.useMutation({ success: (_, i) => (i.private ? 'Nur noch für Sie sichtbar' : 'Wieder für die Kanzlei sichtbar') })
  if (error) return <Dialog open onClose={onClose} title="E-Mail"><Callout tone="warn">{error.message}</Callout></Dialog>
  if (!m) return <Dialog open onClose={onClose} title="E-Mail"><Spinner /></Dialog>
  return (
    <Dialog open size="lg" onClose={onClose} title={m.subject || 'Ohne Betreff'} hint={`${m.direction === 'in' ? 'Von' : 'An'} ${m.partner}, ${formatDate(m.date)}`}
      footer={<>{m.document && <Button icon={FileText} onClick={() => onLeave(m.document!)}>Dokument öffnen</Button>}<Button look="primary" onClick={onClose}>Schließen</Button></>}>
      <div className="grid gap-4">
        {!m.kept && <p className="text-muted">Diese E-Mail ist größer als 25 MB. Sie liegt nur im Postfach.</p>}
        {m.text !== null && <p className="whitespace-pre-wrap break-words">{m.text || 'Diese E-Mail enthält keinen reinen Text. Öffnen Sie das Dokument, um sie in Ihrem E-Mail-Programm zu lesen.'}</p>}
        {m.attachments.length > 0 && <ul className="grid gap-1 text-muted">{m.attachments.map((name, n) => <li key={n} className="flex items-center gap-2"><Paperclip size={14} className="shrink-0" /><span className="min-w-0 truncate">{name}</span></li>)}</ul>}
        {m.mine && mayWrite && <div className="border-t border-line pt-2"><Switch checked={m.private} disabled={hide.isPending} onChange={(on) => hide.mutate({ id, private: on })} label="Nur für mich sichtbar" hint="Dann sieht auch die Kanzleileitung diese E-Mail nicht" /></div>}
      </div>
    </Dialog>
  )
}
