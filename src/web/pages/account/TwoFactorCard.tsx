import { useState } from 'react'
import { api } from '../../api.ts'
import { Badge, Button, Callout, Card, Dialog, Form } from '../../kit/index.ts'
import { PasswordDialog } from './PasswordDialog.tsx'
import { type Offer, RecoveryCodes, ScanCode } from './TwoFactor.tsx'

/** `on`: with the authenticator app. A passkey is a second factor as well. */
export function TwoFactorCard({ on, passkeys, left, forced }: { on: boolean; passkeys: number; left: number; forced: boolean }) {
  const any = on || passkeys > 0
  const [offer, setOffer] = useState<Offer | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string>()
  const [recovery, setRecovery] = useState<string[] | null>(null)
  const [ask, setAsk] = useState<'renew' | 'off' | null>(null)
  const start = api.system.startTwoFactor.useMutation({ onSuccess: (r) => (setCode(''), setError(undefined), setOffer(r)) })
  const enable = api.system.enableTwoFactor.useMutation({ onSuccess: (r) => (setOffer(null), setRecovery(r.recovery)), onError: (e) => (setError(e.message), true) })
  const renew = api.system.renewRecovery.useMutation({ onSuccess: (r) => (setAsk(null), setRecovery(r.recovery)), onError: (e) => (setError(e.message), true) })
  const disable = api.system.disableTwoFactor.useMutation({ success: 'Ausgeschaltet', onSuccess: () => setAsk(null), onError: (e) => (setError(e.message), true) })
  return (
    <Card title="Zwei-Faktor-Anmeldung" actions={any ? <Badge tone="good">eingerichtet</Badge> : <Badge tone="warn">aus</Badge>}>
      <div className="grid gap-3">
        <p>{!any ? 'Mit einem zweiten Faktor reicht ein gestohlenes Passwort nicht aus. Sie brauchen einen Passkey oder eine Authenticator-App auf dem Telefon.' : `Nach dem Passwort fragen wir zusätzlich nach ${!on ? 'Ihrem Passkey' : passkeys ? 'Ihrem Passkey oder einem Code aus der Authenticator-App' : 'einem Code aus Ihrer Authenticator-App'}.`}</p>
        {any && left < 3 && <Callout tone="warn">{left === 0 ? 'Alle Codes für den Notfall sind verbraucht.' : left === 1 ? 'Nur noch ein Code für den Notfall ist übrig.' : `Nur noch ${left} Codes für den Notfall sind übrig.`} Bitte neue erzeugen.</Callout>}
        <div className="flex flex-wrap gap-2">
          {!on && <Button busy={start.isPending} onClick={() => start.mutate({})}>Authenticator-App einrichten</Button>}
          {any && <Button onClick={() => (setError(undefined), setAsk('renew'))}>Neue Notfallcodes</Button>}
          {on && (!forced || passkeys > 0) && <Button look="quiet" onClick={() => (setError(undefined), setAsk('off'))}>Authenticator-App ausschalten</Button>}
        </div>
        {any && forced && <p className="text-sm text-muted">Die Kanzlei verlangt die Zwei-Faktor-Anmeldung.</p>}
      </div>
      {offer && (
        <Dialog open title="Authenticator-App einrichten" onClose={() => setOffer(null)} footer={<><Button onClick={() => setOffer(null)}>Abbrechen</Button><Button look="primary" type="submit" form="two-factor" busy={enable.isPending} disabled={code.replace(/\D/g, '').length !== 6}>Einrichten</Button></>}>
          <Form id="two-factor" onSubmit={() => (setError(undefined), enable.mutate({ secret: offer.secret, code }))}><ScanCode offer={offer} code={code} onCode={setCode} error={error} /></Form>
        </Dialog>
      )}
      {recovery && <Dialog open title="Codes für den Notfall" onClose={() => setRecovery(null)} footer={<Button look="primary" onClick={() => setRecovery(null)}>Aufbewahrt</Button>}><RecoveryCodes codes={recovery} /></Dialog>}
      {ask && (
        <PasswordDialog title={ask === 'renew' ? 'Neue Codes für den Notfall' : 'Authenticator-App ausschalten'} text={ask === 'renew' ? 'Die alten Codes gelten danach nicht mehr.' : passkeys ? 'Ihr zweiter Faktor ist danach nur noch der Passkey.' : 'Danach reicht das Passwort allein zum Anmelden.'} action={ask === 'renew' ? 'Erzeugen' : 'Ausschalten'} danger={ask === 'off'} busy={renew.isPending || disable.isPending} error={error}
          onClose={() => setAsk(null)} onSubmit={(password) => (setError(undefined), ask === 'renew' ? renew.mutate({ password }) : disable.mutate({ password }))} />
      )}
    </Card>
  )
}
