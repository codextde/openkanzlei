import { useState } from 'react'
import { api } from '../../api.ts'
import { Button, Card, Checkbox, Dialog, Field, Form, TextInput } from '../../kit/index.ts'

export function PasswordCard() {
  const [open, setOpen] = useState(false)
  return (
    <Card title="Passwort">
      <p className="mb-3">Ein langer Satz ist sicherer als ein kurzes Wort mit Sonderzeichen.</p>
      <Button onClick={() => setOpen(true)}>Passwort ändern</Button>
      {open && <ChangePassword onClose={() => setOpen(false)} />}
    </Card>
  )
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ current: '', next: '', again: '', tokens: false })
  const [error, setError] = useState<{ field?: string; text: string }>()
  const change = api.system.changePassword.useMutation({
    success: (r) => (r.ended === 0 ? 'Passwort geändert' : `Passwort geändert, ${r.ended === 1 ? 'ein anderes Gerät' : `${r.ended} andere Geräte`} abgemeldet`),
    onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), true),
  })
  const submit = () => {
    if (form.next !== form.again) return setError({ field: 'again', text: 'Die beiden neuen Passwörter sind verschieden.' })
    setError(undefined)
    change.mutate({ current: form.current, next: form.next, tokens: form.tokens })
  }
  const input = (key: 'current' | 'next' | 'again', label: string, hint?: string) => (
    <Field label={label} hint={hint} error={error?.field === key && error.text}><TextInput type="password" autoFocus={key === 'current'} autoComplete={key === 'current' ? 'current-password' : 'new-password'} value={form[key]} onChange={(v) => setForm({ ...form, [key]: v })} /></Field>
  )
  return (
    <Dialog open size="sm" title="Passwort ändern" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="change-password" busy={change.isPending} disabled={!form.current || !form.next || !form.again}>Ändern</Button></>}>
      <Form id="change-password" className="grid gap-4" onSubmit={submit}>
        {input('current', 'Jetziges Passwort')}
        {input('next', 'Neues Passwort', 'Mindestens 10 Zeichen.')}
        {input('again', 'Neues Passwort noch einmal')}
        <Checkbox checked={form.tokens} onChange={(tokens) => setForm({ ...form, tokens })} label="Auch alle API-Schlüssel löschen" />
        <p className="text-sm text-muted">Alle anderen Geräte werden abgemeldet.</p>
        {error && !['current', 'next', 'again'].includes(error.field ?? '') && <p className="text-bad">{error.text}</p>}
      </Form>
    </Dialog>
  )
}
