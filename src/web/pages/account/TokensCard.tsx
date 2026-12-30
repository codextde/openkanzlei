import { useState } from 'react'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Card, confirm, Dialog, Field, TextInput } from '../../kit/index.ts'
import { copy } from '../admin/InviteDialog.tsx'
import { when } from '../portal/parts.tsx'
import { PasswordDialog } from './PasswordDialog.tsx'

export function TokensCard() {
  const admin = useMe().role === 'admin'
  const tokens = api.system.tokens.use()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<{ field?: string; message: string }>()
  const [token, setToken] = useState<string | null>(null)
  const create = api.system.createToken.useMutation({ onSuccess: (r) => (setAdding(false), setName(''), setToken(r.token)), onError: (e) => (setError(e), true) })
  const remove = api.system.deleteToken.useMutation({ success: 'Gelöscht, der Schlüssel gilt nicht mehr' })
  return (
    <Card title="API-Schlüssel" flush actions={<Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Schlüssel anlegen</Button>}>
      <p className="px-4 pb-3 text-muted">Für eigene Programme. Ein Schlüssel darf dasselbe wie Sie, aber keine Zugänge ändern.{admin && <> Was es gibt, steht unter <a className="text-accent" href="/verwaltung/schnittstellen">API und Webhooks</a>.</>}</p>
      <ul>
        {tokens.data?.map((t) => (
          <li key={t.id} className="flex items-center gap-3 px-4 py-2 border-t border-line">
            <span className="min-w-0 flex-1"><span className="block">{t.name}</span><span className="block text-sm text-muted">angelegt {when(t.createdAt)}, {t.lastUsed ? `zuletzt benutzt ${when(t.lastUsed)}` : 'noch nie benutzt'}</span></span>
            <Button size="sm" look="quiet" icon={Trash2} aria-label={`${t.name} löschen`} onClick={async () => (await confirm({ title: `${t.name} löschen?`, text: 'Programme mit diesem Schlüssel verlieren sofort den Zugriff.', action: 'Löschen', danger: true })) && remove.mutate({ id: t.id })} />
          </li>
        ))}
      </ul>
      {adding && (
        <PasswordDialog title="API-Schlüssel anlegen" action="Anlegen" busy={create.isPending} error={error?.field === 'name' ? undefined : error?.message} onClose={() => (setAdding(false), setError(undefined))} onSubmit={(password) => (setError(undefined), create.mutate({ name, password }))}>
          <Field label="Wofür" hint="Daran erkennen Sie ihn später." error={error?.field === 'name' && error.message}><TextInput required value={name} onChange={setName} placeholder="Zeiterfassung" /></Field>
        </PasswordDialog>
      )}
      {token && (
        <Dialog open title="Ihr neuer Schlüssel" hint="Er wird nur jetzt angezeigt." onClose={() => setToken(null)} footer={<Button onClick={() => setToken(null)}>Fertig</Button>}>
          <div className="grid gap-3">
            <TextInput readOnly value={token} onChange={() => {}} onFocus={(e) => e.target.select()} className="font-mono" />
            <div><Button look="primary" icon={Copy} onClick={() => copy(token, 'Schlüssel kopiert')}>Kopieren</Button></div>
            <p className="text-muted">Mitgeben als Kopfzeile <span className="font-mono text-sm">Authorization: Bearer …</span></p>
          </div>
        </Dialog>
      )}
    </Card>
  )
}
