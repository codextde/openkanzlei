import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Card, Facts, Field, Fields, Page, Segmented, Select, Spinner, Tabs, TextInput } from '../../kit/index.ts'
import { applyTheme, getTheme, type Theme } from '../../shell/theme.ts'
import { About } from './About.tsx'
import { DevicesCard } from './DevicesCard.tsx'
import { OwnMailboxCard } from './OwnMailbox.tsx'
import { PasskeyCard } from './PasskeyCard.tsx'
import { PasswordCard } from './PasswordCard.tsx'
import { PasswordDialog } from './PasswordDialog.tsx'
import { PushCard } from './PushCard.tsx'
import { Substitutes } from './Substitutes.tsx'
import { TokensCard } from './TokensCard.tsx'
import { TwoFactorCard } from './TwoFactorCard.tsx'

const tabs = [{ value: 'zugang', label: 'Zugang' }, { value: 'vertretung', label: 'Vertretung' }, { value: 'programm', label: 'Über das Programm' }] as const

export default function AccountPage() {
  const [query, setQuery] = useSearchParams()
  const tab = tabs.find((t) => t.value === query.get('ansicht'))?.value ?? 'zugang'
  return (
    <Page title="Mein Zugang" narrow>
      <Tabs value={tab} items={[...tabs]} onChange={(t) => setQuery(t === 'zugang' ? {} : { ansicht: t }, { replace: true })} />
      {tab === 'zugang' ? <Access /> : tab === 'vertretung' ? <Substitutes /> : <About />}
    </Page>
  )
}

function Access() {
  const account = api.system.account.use()
  const [theme, setTheme] = useState(getTheme)
  const save = api.system.saveAccount.useMutation({ success: 'Gespeichert' })
  if (!account.data) return <Spinner />
  const { totp, passkeys, recovery, forced, mailLanguage, mailNotices } = account.data
  return (
    <>
      <PersonCard />
      <PasswordCard />
      <PasskeyCard totp={totp} forced={forced} />
      <TwoFactorCard on={totp} passkeys={passkeys} left={recovery} forced={forced} />
      <PushCard />
      <DevicesCard />
      <Card title="E-Mails und Darstellung">
        <Fields>
          <Field label="Mitteilungen per E-Mail" hint="Die E-Mail sagt nur, dass etwas wartet, nie den Inhalt.">
            <Select value={mailNotices} onChange={(v) => save.mutate({ mailNotices: v })} options={{ soon: 'zeitnah', daily: 'einmal am Tag', never: 'nie' }} />
          </Field>
          <Field label="Sprache der E-Mails"><Select value={mailLanguage} onChange={(v) => save.mutate({ mailLanguage: v })} options={{ de: 'Deutsch', en: 'Englisch' }} /></Field>
        </Fields>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span>Darstellung auf diesem Gerät</span>
          <Segmented<Theme> label="Darstellung" value={theme} onChange={(t) => (applyTheme(t), setTheme(t))} items={[{ value: 'auto', label: 'wie das System' }, { value: 'light', label: 'hell' }, { value: 'dark', label: 'dunkel' }]} />
        </div>
      </Card>
      <OwnMailboxCard />
      <TokensCard />
    </>
  )
}

function PersonCard() {
  const me = useMe()
  const [name, setName] = useState<string | null>(null)
  const [email, setEmail] = useState<string | null>(null)
  const [error, setError] = useState<{ field?: string; text: string }>()
  const saveName = api.system.saveAccount.useMutation({ success: 'Gespeichert', onSuccess: () => setName(null) })
  const changeEmail = api.system.changeEmail.useMutation({ success: 'Geändert. Ab jetzt melden Sie sich mit der neuen Adresse an.', onSuccess: () => setEmail(null), onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  return (
    <Card title="Person">
      <Facts items={[
        ['Name', name === null ? <span className="flex flex-wrap items-center gap-2">{me.name}<Button size="sm" look="quiet" onClick={() => setName(me.name)}>Ändern</Button></span> : (
          <span className="flex flex-wrap items-center gap-2"><TextInput autoFocus aria-label="Name" className="max-w-60" value={name} onChange={setName} /><Button size="sm" busy={saveName.isPending} disabled={name.trim().length < 2} onClick={() => saveName.mutate({ name })}>Speichern</Button><Button size="sm" look="quiet" onClick={() => setName(null)}>Abbrechen</Button></span>
        )],
        ['E-Mail', <span className="flex flex-wrap items-center gap-2">{me.email}<Button size="sm" look="quiet" onClick={() => (setError(undefined), setEmail(''))}>Ändern</Button></span>],
      ]} />
      {email !== null && (
        <PasswordDialog title="E-Mail ändern" text="Mit dieser Adresse melden Sie sich an und bekommen Mitteilungen." action="Ändern" busy={changeEmail.isPending} error={error?.field === 'password' ? error.text : undefined} onClose={() => setEmail(null)} onSubmit={(password) => (setError(undefined), changeEmail.mutate({ email, password }))}>
          <Field label="Neue E-Mail" error={error && error.field !== 'password' && error.text}><TextInput type="email" autoComplete="email" value={email} onChange={setEmail} /></Field>
        </PasswordDialog>
      )}
    </Card>
  )
}
