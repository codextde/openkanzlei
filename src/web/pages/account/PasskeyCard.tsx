import { useMutation } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, ApiError, type Out, queryClient } from '../../api.ts'
import { Button, Card, Dialog, Field, Form, TextInput, toast } from '../../kit/index.ts'
import { when } from '../portal/parts.tsx'
import { device } from './DevicesCard.tsx'
import { askPasskey, makePasskey, passkeyHurdle } from './passkey.ts'
import { PasswordDialog } from './PasswordDialog.tsx'
import { RecoveryCodes } from './TwoFactor.tsx'

type Passkey = Out<'system', 'passkeys'>[number]

/** The password as typed, or without one the answer of a passkey. */
const proof = async (password?: string) => (password === undefined ? { passkey: await askPasskey(await api.system.askPasskey.call()) } : { password })
const failure = (error: Error | null) => (error instanceof ApiError && error.field === 'password' ? { error: error.message } : { problem: error?.message })

export function PasskeyCard({ totp, forced }: { totp: boolean; forced: boolean }) {
  const passkeys = api.system.passkeys.use()
  const hurdle = passkeyHurdle()
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState<Passkey | null>(null)
  const [removing, setRemoving] = useState<Passkey | null>(null)
  const [recovery, setRecovery] = useState<string[] | null>(null)
  const rows = passkeys.data ?? []
  const last = rows.length === 1 && !totp && !forced
  return (
    <Card title="Passkeys" flush actions={!hurdle && <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Passkey anlegen</Button>}>
      <p className="px-4 pb-3 text-muted">Damit melden Sie sich mit Fingerabdruck, Gesicht oder Geräte-PIN an, ohne Passwort. Ein Passkey gilt auch als zweiter Faktor.{hurdle && ` ${hurdle}`}</p>
      <ul>
        {rows.map((p) => (
          <li key={p.id} className="flex items-center gap-1 px-4 py-2 border-t border-line">
            <span className="min-w-0 flex-1"><span className="block truncate">{p.name}</span><span className="block text-sm text-muted">angelegt {when(p.createdAt)}, {p.lastUsed ? `zuletzt benutzt ${when(p.lastUsed)}` : 'noch nie benutzt'}</span></span>
            <Button size="sm" look="quiet" icon={Pencil} aria-label={`${p.name} umbenennen`} onClick={() => setRenaming(p)} />
            <Button size="sm" look="quiet" icon={Trash2} aria-label={`${p.name} entfernen`} onClick={() => setRemoving(p)} />
          </li>
        ))}
      </ul>
      {adding && <Add byPasskey={rows.length > 0} onClose={() => setAdding(false)} onDone={(codes) => (setAdding(false), setRecovery(codes ?? null))} first={!rows.length && !totp} />}
      {renaming && <Rename passkey={renaming} onClose={() => setRenaming(null)} />}
      {removing && <Remove passkey={removing} last={last} byPasskey={!hurdle} onClose={() => setRemoving(null)} />}
      {recovery && <Dialog open title="Codes für den Notfall" onClose={() => setRecovery(null)} footer={<Button look="primary" onClick={() => setRecovery(null)}>Aufbewahrt</Button>}><RecoveryCodes codes={recovery} /></Dialog>}
    </Card>
  )
}

function Add({ first, byPasskey, onClose, onDone }: { first: boolean; byPasskey: boolean; onClose: () => void; onDone: (recovery?: string[]) => void }) {
  const [name, setName] = useState(() => device(navigator.userAgent))
  const add = useMutation({
    mutationFn: async (password?: string) => api.system.addPasskey.call({ name, credential: await makePasskey(await api.system.startPasskey.call({ ...(await proof(password)), name })) }),
    onSuccess: (r) => {
      void queryClient.invalidateQueries()
      toast('Passkey angelegt')
      onDone(r.recovery)
    },
  })
  return (
    <PasswordDialog title="Passkey anlegen" text={first ? 'Danach reicht das Passwort allein nicht mehr zum Anmelden.' : undefined} action="Anlegen" busy={add.isPending} {...failure(add.error)} onClose={onClose} onSubmit={(password) => add.mutate(password)} onPasskey={byPasskey && name.trim() ? () => add.mutate(undefined) : undefined}>
      <Field label="Name" hint="Daran erkennen Sie ihn später."><TextInput required maxLength={80} value={name} onChange={setName} /></Field>
    </PasswordDialog>
  )
}

function Rename({ passkey, onClose }: { passkey: Passkey; onClose: () => void }) {
  const [name, setName] = useState(passkey.name)
  const rename = api.system.renamePasskey.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Passkey umbenennen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="rename-passkey" busy={rename.isPending} disabled={!name.trim()}>Speichern</Button></>}>
      <Form id="rename-passkey" onSubmit={() => rename.mutate({ id: passkey.id, name })}><Field label="Name"><TextInput autoFocus maxLength={80} value={name} onChange={setName} /></Field></Form>
    </Dialog>
  )
}

function Remove({ passkey, last, byPasskey, onClose }: { passkey: Passkey; last: boolean; byPasskey: boolean; onClose: () => void }) {
  const remove = useMutation({
    mutationFn: async (password?: string) => api.system.removePasskey.call({ id: passkey.id, ...(await proof(password)) }),
    onSuccess: () => {
      void queryClient.invalidateQueries()
      toast('Entfernt, der Passkey gilt nicht mehr')
      onClose()
    },
  })
  return (
    <PasswordDialog title={`${passkey.name} entfernen?`} text={`${last ? 'Danach reicht das Passwort allein zum Anmelden. ' : ''}Den Eintrag auf dem Gerät löschen Sie bitte dort.`} action="Entfernen" danger busy={remove.isPending} {...failure(remove.error)} onClose={onClose} onSubmit={(password) => remove.mutate(password)} onPasskey={byPasskey ? () => remove.mutate(undefined) : undefined} />
  )
}
