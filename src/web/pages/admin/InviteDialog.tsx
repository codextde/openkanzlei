import { Copy, Mail } from 'lucide-react'
import { api } from '../../api.ts'
import { Button, Dialog, Field, TextInput, toast } from '../../kit/index.ts'

export interface Invited {
  id: number
  name: string
  email: string
  token: string
  /** false: the person already had a password. */
  fresh: boolean
}

export const waitingText = (email: string) => `An ${email} ist ein Link per E-Mail unterwegs. Der neue Zugang beginnt, sobald die Person damit ein neues Passwort gewählt hat.`

export const copy = (text: string, done: string) => void navigator.clipboard.writeText(text).then(() => toast(done), () => toast('Kopieren geht hier nicht. Bitte markieren und von Hand kopieren.', 'bad'))

/** The link is shown once; it can be made new at any time. */
export function InviteDialog({ invited, onClose }: { invited: Invited; onClose: () => void }) {
  const settings = api.system.firmSettings.use()
  const link = `${settings.data?.url ?? location.origin}/?einladung=${invited.token}`
  const send = api.system.mailInvite.useMutation({ success: (r) => `An ${r.to} geschickt`, onSuccess: onClose })
  return (
    <Dialog open title={invited.fresh ? `Einladung für ${invited.name}` : `Neues Passwort für ${invited.name}`} hint="Über den Link wählt die Person ihr Passwort. Er gilt 14 Tage und nur einmal." onClose={onClose} footer={<Button onClick={onClose}>Fertig</Button>}>
      <div className="grid gap-4">
        <Field label="Link" hint="Bitte auf sicherem Weg weitergeben. Wer ihn hat, kommt in den Zugang.">
          <TextInput readOnly value={link} onChange={() => {}} onFocus={(e) => e.target.select()} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button look="primary" icon={Copy} onClick={() => copy(link, 'Link kopiert')}>Link kopieren</Button>
          <Button icon={Mail} disabled={!settings.data?.mail} busy={send.isPending} onClick={() => send.mutate({ id: invited.id, origin: location.origin })}>An {invited.email} schicken</Button>
        </div>
        {settings.data && !settings.data.mail && <p className="text-sm text-muted">Zum Verschicken richten Sie zuerst unter „E-Mail“ den Postausgang ein.</p>}
      </div>
    </Dialog>
  )
}
