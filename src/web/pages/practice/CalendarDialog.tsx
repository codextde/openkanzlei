import { useState } from 'react'
import { Copy } from 'lucide-react'
import { api } from '../../api.ts'
import { Button, Callout, confirm, Dialog, Field, Segmented, Spinner, Switch, TextInput, toast } from '../../kit/index.ts'
import { when } from './parts.tsx'

/** Deadlines in Outlook, Apple or Google: a secret link that the calendar reads by itself. */
export function CalendarDialog({ onClose }: { onClose: () => void }) {
  const { data, isPending } = api.practice.calendarFeed.use()
  const [scope, setScope] = useState<'own' | 'all' | null>(null)
  const [names, setNames] = useState<boolean | null>(null)
  const [link, setLink] = useState('')
  const renew = api.practice.renewCalendar.useMutation({ onSuccess: (o) => setLink(`${location.origin}${o.path}`) })
  const stop = api.practice.stopCalendar.useMutation({ success: 'Der Link gilt nicht mehr.', onSuccess: () => setLink('') })
  const chosen = { scope: scope ?? data?.scope ?? 'own', names: names ?? Boolean(data?.names) }
  const create = async () => (!data || link || (await confirm({ title: 'Neuen Link erstellen?', text: 'Der bisherige Link gilt dann nicht mehr. Tragen Sie den neuen in Ihrem Kalender ein.', action: 'Neuer Link' }))) && renew.mutate(chosen)
  return (
    <Dialog open onClose={onClose} title="Fristen im Kalender" hint="Outlook, Apple Kalender und Google Kalender holen sich die Fristen über einen geheimen Link." footer={<>{data && <Button look="danger" busy={stop.isPending} onClick={() => stop.mutate({})}>Link abschalten</Button>}<Button onClick={onClose}>Schließen</Button><Button look={link ? 'plain' : 'primary'} busy={renew.isPending} onClick={create}>{data ? 'Neuer Link' : 'Link erstellen'}</Button></>}>
      {isPending ? <Spinner /> : (
        <div className="grid gap-4">
          <Field label="Fristen"><Segmented label="Fristen" value={chosen.scope} onChange={setScope} items={[{ value: 'own', label: 'Meine' }, { value: 'all', label: 'Ganze Kanzlei' }]} /></Field>
          <Switch checked={chosen.names} onChange={setNames} label="Namen der Mandanten zeigen" hint="Ohne Namen steht nur die Mandantennummer im Kalender. Das ist die sichere Wahl, wenn der Kalender außerhalb der Kanzlei gespeichert wird." />
          {link ? (
            <>
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 items-end"><Field label="Ihr Link"><TextInput readOnly value={link} onChange={() => {}} onFocus={(e) => e.currentTarget.select()} /></Field><Button icon={Copy} onClick={() => navigator.clipboard.writeText(link).then(() => toast('Link kopiert.'))}>Kopieren</Button></div>
              <Callout>Fügen Sie ihn im Kalender als „Kalender abonnieren“ oder „Aus dem Internet“ ein. Er wird nur jetzt gezeigt. Wer ihn kennt, sieht Ihre Fristen.</Callout>
            </>
          ) : data ? <p className="text-muted">Link vom {when(data.createdAt)}. {data.usedAt ? `Zuletzt abgerufen am ${when(data.usedAt)}.` : 'Noch nicht abgerufen.'} Andere Einstellungen gelten erst mit einem neuen Link.</p> : null}
        </div>
      )}
    </Dialog>
  )
}
