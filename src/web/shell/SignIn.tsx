import { useMutation } from '@tanstack/react-query'
import { Fingerprint } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { api, ApiError, type Out, queryClient } from '../api.ts'
import { Button, Field, Form, Spinner, TextInput } from '../kit/index.ts'
import { askPasskey, passkeyHurdle } from '../pages/account/passkey.ts'
import { type Offer, RecoveryCodes, ScanCode } from '../pages/account/TwoFactor.tsx'

const Frame = ({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) => (
  <div className="min-h-full grid place-items-center px-5 py-10">
    <div className="w-full max-w-[380px]">
      <img src="/icon.svg" alt="" className="size-12 mb-5" />
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {hint && <p className="text-muted mt-1">{hint}</p>}
      <div className="mt-6">{children}</div>
    </div>
  </div>
)

const reload = () => void queryClient.resetQueries()

export function SignIn() {
  const status = api.system.status.use()
  const token = new URLSearchParams(location.search).get('einladung')
  if (!status.data) return <Spinner />
  if (token) return <Invite token={token} />
  return status.data.needsSetup ? <Setup /> : <Login firmName={status.data.firmName} demo={status.data.demo} canReset={status.data.canReset} />
}

function Login({ firmName, demo, canReset }: { firmName: string | null; demo: boolean; canReset: boolean }) {
  const [email, setEmail] = useState(demo ? 'demo@openkanzlei.example' : '')
  const [password, setPassword] = useState(demo ? 'demo-openkanzlei' : '')
  const [code, setCode] = useState('')
  /** The password was right, now the second factor: a code, or a passkey if the person has one and this browser can. */
  const [second, setSecond] = useState<{ passkey?: Out<'system', 'login'>['passkey']; byCode: boolean }>()
  const [enroll, setEnroll] = useState<Offer>()
  const [recovery, setRecovery] = useState<string[]>()
  const [forgot, setForgot] = useState(false)
  const [error, setError] = useState<{ field?: string; text: string }>()
  // Not api.….useMutation: that refreshes every query, and the page would start over before the code is typed.
  const login = useMutation({
    mutationFn: api.system.login.call,
    onSuccess: (r) => (r.needsCode ? askSecond(r.passkey) : r.enroll ? setEnroll(r.enroll) : r.recovery ? setRecovery(r.recovery) : reload()),
    onError: (e: ApiError) => setError({ field: e.field, text: e.message }),
  })
  const prove = useMutation({
    mutationFn: async (passkey: NonNullable<Out<'system', 'login'>['passkey']>) => api.system.login.call({ email, password, passkey: await askPasskey(passkey) }),
    onSuccess: reload,
    onError: (e) => {
      setError({ field: 'passkey', text: e.message })
      // The server has seen this challenge; the next one comes with the password.
      if (e instanceof ApiError) setSecond(undefined)
    },
  })
  const byPasskey = useMutation({
    mutationFn: async () => api.system.passkeyLogin.call({ passkey: await askPasskey(await api.system.startPasskeyLogin.call()) }),
    onSuccess: reload,
    onError: (e) => setError({ field: 'passkey', text: e.message }),
  })
  const hurdle = passkeyHurdle()
  function askSecond(passkey: Out<'system', 'login'>['passkey']) {
    setSecond({ passkey, byCode: !passkey || hurdle !== null })
    if (passkey && !hurdle) prove.mutate(passkey)
  }
  const submit = () => (setError(undefined), login.mutate({ email, password, code: code || undefined, secret: enroll?.secret }))
  if (recovery) return <Frame title="Codes für den Notfall"><RecoveryCodes codes={recovery} /><Button look="primary" className="mt-6" onClick={reload}>Weiter</Button></Frame>
  if (enroll) {
    return (
      <Frame title="Zweiter Faktor" hint="Ihre Kanzlei verlangt zusätzlich zum Passwort einen Code vom Telefon. Das richten Sie einmal ein.">
        <Form className="grid gap-4" onSubmit={submit}><ScanCode offer={enroll} code={code} onCode={setCode} error={error?.text} /><Button look="primary" type="submit" busy={login.isPending}>Einrichten und anmelden</Button></Form>
      </Frame>
    )
  }
  if (forgot) return <Forgot start={email} onBack={() => setForgot(false)} />
  return (
    <Frame title={firmName ?? 'OpenKanzlei'} hint={demo ? 'Demo mit erfundenen Mandanten. Einfach anmelden.' : 'Melden Sie sich an, um weiterzuarbeiten.'}>
      <Form className="grid gap-4" onSubmit={submit}>
        {second?.passkey && !second.byCode ? (
          <>
            <p>Bitte bestätigen Sie mit Ihrem Passkey, dass Sie es sind.</p>
            {error && <p className="text-bad">{error.text}</p>}
            <Button look="primary" icon={Fingerprint} busy={prove.isPending} onClick={() => (setError(undefined), prove.mutate(second.passkey!))}>Mit Passkey bestätigen</Button>
            <Button look="quiet" onClick={() => (setError(undefined), setSecond({ ...second, byCode: true }))}>Code eingeben</Button>
          </>
        ) : second ? (
          <>
            <Field label={second.passkey ? 'Code' : 'Code aus der Authenticator-App'} hint={second.passkey ? 'Aus der Authenticator-App, oder ein Code für den Notfall.' : 'Telefon nicht da? Ein Code für den Notfall geht auch.'} error={error?.text}>
              <TextInput autoFocus autoComplete="one-time-code" value={code} onChange={setCode} />
            </Field>
            <Button look="primary" type="submit" busy={login.isPending}>Anmelden</Button>
            {second.passkey && !hurdle && <Button look="quiet" onClick={() => (setError(undefined), setSecond({ ...second, byCode: false }))}>Mit Passkey bestätigen</Button>}
          </>
        ) : (
          <>
            <Field label="E-Mail"><TextInput autoFocus type="email" autoComplete="username" value={email} onChange={setEmail} /></Field>
            <Field label="Passwort" error={error?.field !== 'passkey' && error?.text}><TextInput type="password" autoComplete="current-password" value={password} onChange={setPassword} /></Field>
            <Button look="primary" type="submit" busy={login.isPending}>Anmelden</Button>
            {!hurdle && <Button icon={Fingerprint} busy={byPasskey.isPending} onClick={() => (setError(undefined), byPasskey.mutate())}>Mit Passkey anmelden</Button>}
            {error?.field === 'passkey' && <p className="text-bad">{error.text}</p>}
          </>
        )}
        {canReset && !second && <Button look="quiet" onClick={() => setForgot(true)}>Passwort vergessen</Button>}
      </Form>
    </Frame>
  )
}

function Forgot({ start, onBack }: { start: string; onBack: () => void }) {
  const [email, setEmail] = useState(start)
  const send = useMutation({ mutationFn: api.system.forgotPassword.call })
  if (send.isSuccess) return <Frame title="Bitte sehen Sie nach" hint="Wenn es zu dieser Adresse einen Zugang gibt, kommt gleich eine E-Mail mit einem Link. Er gilt eine Stunde."><Button onClick={onBack}>Zur Anmeldung</Button></Frame>
  return (
    <Frame title="Passwort vergessen" hint="Wir schicken Ihnen einen Link, mit dem Sie ein neues wählen.">
      <Form className="grid gap-4" onSubmit={() => send.mutate({ email })}>
        <Field label="E-Mail"><TextInput autoFocus type="email" autoComplete="username" value={email} onChange={setEmail} /></Field>
        {send.error && <p className="text-bad">{send.error.message}</p>}
        <Button look="primary" type="submit" busy={send.isPending}>Link schicken</Button>
        <Button look="quiet" onClick={onBack}>Zurück</Button>
      </Form>
    </Frame>
  )
}

function Setup() {
  const [form, setForm] = useState({ firmName: '', name: '', email: '', password: '' })
  const [error, setError] = useState<{ field?: string; text: string }>()
  const setup = api.system.setup.useMutation({ onSuccess: reload, onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const input = (key: keyof typeof form, props = {}) => <TextInput value={form[key]} onChange={(v) => setForm({ ...form, [key]: v })} {...props} />
  return (
    <Frame title="OpenKanzlei einrichten" hint="Der erste Zugang verwaltet die Kanzlei. Alles liegt auf Ihrem Server.">
      <Form className="grid gap-4" onSubmit={() => (setError(undefined), setup.mutate(form))}>
        <Field label="Name der Kanzlei">{input('firmName', { autoFocus: true, placeholder: 'Muster Steuerberatung' })}</Field>
        <Field label="Ihr Name">{input('name', { autoComplete: 'name' })}</Field>
        <Field label="E-Mail">{input('email', { type: 'email', autoComplete: 'username' })}</Field>
        <Field label="Passwort" hint="Mindestens 10 Zeichen." error={error?.text}>{input('password', { type: 'password', autoComplete: 'new-password' })}</Field>
        <Button look="primary" type="submit" busy={setup.isPending}>Kanzlei anlegen</Button>
      </Form>
    </Frame>
  )
}

function Invite({ token }: { token: string }) {
  const invite = api.system.invite.use({ token })
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string>()
  const accept = useMutation({ mutationFn: api.system.acceptInvite.call, onSuccess: () => (history.replaceState(null, '', '/'), reload()), onError: (e: ApiError) => setError(e.message) })
  if (invite.error) return <Frame title="Einladung" hint={invite.error.message}><Button href="/">Zur Anmeldung</Button></Frame>
  if (!invite.data) return <Spinner />
  return (
    <Frame title={`Guten Tag, ${invite.data.name}`} hint={`Wählen Sie ein Passwort für ${invite.data.email}.`}>
      <Form className="grid gap-4" onSubmit={() => accept.mutate({ token, password })}>
        <Field label="Passwort" hint="Mindestens 10 Zeichen." error={error}><TextInput autoFocus type="password" autoComplete="new-password" value={password} onChange={setPassword} /></Field>
        <Button look="primary" type="submit" busy={accept.isPending}>Zugang einrichten</Button>
      </Form>
    </Frame>
  )
}
