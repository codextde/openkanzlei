import { Fingerprint } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Button, Dialog, Field, Form, TextInput } from '../../kit/index.ts'

/** Asks for the password again before something sensitive, or with `onPasskey` for a passkey instead. The password comes first: typed blindly, it must not land in another field in plain text. */
export function PasswordDialog({ title, text, action, danger, busy, error, problem, children, onClose, onSubmit, onPasskey }: { title: string; text?: string; action: string; danger?: boolean; busy: boolean; /** About the password. */ error?: string; /** Anything else that went wrong. */ problem?: string; children?: ReactNode; onClose: () => void; onSubmit: (password: string) => void; onPasskey?: () => void }) {
  const [password, setPassword] = useState('')
  return (
    <Dialog open size="sm" title={title} hint={text} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look={danger ? 'danger' : 'primary'} type="submit" form="password-check" busy={busy} disabled={!password}>{action}</Button></>}>
      <Form id="password-check" className="grid gap-4" onSubmit={() => onSubmit(password)}>
        <Field label="Ihr Passwort" error={error}><TextInput type="password" autoComplete="current-password" value={password} onChange={setPassword} /></Field>
        {children}
        {problem && <p className="text-bad">{problem}</p>}
        {onPasskey && <Button look="quiet" icon={Fingerprint} disabled={busy} className="justify-self-start -ml-3.5" onClick={onPasskey}>Stattdessen mit Passkey bestätigen</Button>}
      </Form>
    </Dialog>
  )
}
