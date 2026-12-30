import { useMutation } from '@tanstack/react-query'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Card, Switch, toast } from '../../kit/index.ts'
import { useInstall } from '../../lib/install.ts'
import { pushSupported, turnPushOff, turnPushOn } from '../../lib/push.ts'
import { InstallSteps } from '../../shell/InstallHint.tsx'

/** What this phone or computer does for the person: notices, the app on the home screen, receipts without connection. */
export function PushCard() {
  const me = useMe()
  const { way } = useInstall()
  const state = api.system.push.use()
  const change = useMutation({
    mutationFn: (on: boolean) => (on ? turnPushOn(me.id) : turnPushOff(me.id)),
    onSettled: () => state.refetch(),
    onError: (error) => toast(error.message, 'bad'),
  })
  const test = api.system.testPush.useMutation({ success: 'Verschickt. Die Mitteilung kommt gleich.' })
  const possible = pushSupported()
  const on = possible && state.data?.on === true && Notification.permission === 'granted'
  return (
    <Card title="Dieses Gerät">
      <div className="grid gap-4">
        {possible ? (
          <div className="grid gap-2 justify-items-start">
            <div className="w-full"><Switch label="Mitteilungen auf diesem Gerät" hint="Auf dem Sperrbildschirm steht nur die Art, zum Beispiel „Neue Nachricht“, nie der Inhalt." checked={on} disabled={!state.data || change.isPending} onChange={(v) => change.mutate(v)} /></div>
            {on && <Button size="sm" busy={test.isPending} onClick={() => test.mutate({})}>Probe schicken</Button>}
          </div>
        ) : (
          <p>{way === 'byHand' ? 'Mitteilungen gehen auf dem iPhone und iPad erst, wenn OpenKanzlei auf dem Home-Bildschirm liegt.' : isSecureContext ? 'Dieser Browser kann keine Mitteilungen empfangen.' : 'Mitteilungen gehen nur, wenn die Adresse Ihrer Kanzlei mit https:// beginnt.'}</p>
        )}
        {(way === 'button' || way === 'byHand') && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><span>OpenKanzlei als App auf diesem Gerät</span><InstallSteps /></div>
        )}
        {'serviceWorker' in navigator && <p className="text-sm text-muted">Belege, die Sie ohne Verbindung fotografieren, bleiben auf diesem Gerät, bis sie hochgeladen sind. Dafür merkt es sich, wer angemeldet ist und für welches Unternehmen. Beim Abmelden wird das gelöscht; wartende Belege bleiben für Ihre nächste Anmeldung, andere sehen sie in OpenKanzlei nicht.</p>}
      </div>
    </Card>
  )
}
