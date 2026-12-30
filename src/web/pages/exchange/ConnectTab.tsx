import { useState } from 'react'
import { Copy, KeyRound, MoreHorizontal, Plus, Unplug } from 'lucide-react'
import { type ConnectScope, connectScopeNames, connectScopes } from '~/core/exchange/connect.ts'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, Empty, Field, Menu, Table, TextInput } from '../../kit/index.ts'
import { PasswordDialog } from '../account/PasswordDialog.tsx'
import { copy } from '../admin/InviteDialog.tsx'
import { ConnectGuide } from './ConnectGuide.tsx'
import { ProposalsCard } from './ProposalsCard.tsx'

type Connection = Out<'exchange', 'connections'>[number]

/** Shops, tills and other programs with a key for this client. */
export function ConnectTab() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayConnect = useCan('stammdaten:write') && staff
  const list = api.exchange.connections.use(useCan('stammdaten:read') ? { clientId: client.id } : false)
  const [adding, setAdding] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const end = api.exchange.endConnection.useMutation({ success: 'Getrennt, der Schlüssel gilt nicht mehr' })
  const drop = async (c: Connection) => {
    if (await confirm({ title: `${c.name} trennen?`, text: 'Das Programm verliert sofort den Zugriff. Was es übergeben hat, bleibt.', action: 'Trennen', danger: true })) end.mutate({ clientId: client.id, id: c.id })
  }
  const add = mayConnect && <Button look={list.data?.length ? 'plain' : 'primary'} icon={Plus} onClick={() => setAdding(true)}>Programm anbinden</Button>
  const any = (list.data?.length ?? 0) > 0
  return (
    <>
      <ProposalsCard />
      <Card flush title={any && 'Angebundene Programme'} actions={any && add}>
        <Table rows={list.data ?? (list.isPending ? undefined : [])} rowKey={(c) => c.id} empty={<Empty icon={KeyRound} title="Noch kein Programm angebunden" action={add}>Shop, Kasse oder Warenwirtschaft übergeben Belege, Rechnungen und Umsätze von selbst und holen sich Auswertungen. Jedes Programm bekommt einen eigenen Schlüssel, der nur für diesen Mandanten gilt.</Empty>} columns={[
          { key: 'name', label: 'Programm', render: (c) => <span className="block py-1.5"><span className="block font-medium">{c.name}</span><span className="block text-sm text-muted">{c.scopes.map((s) => connectScopes[s].label).join(', ')}</span></span> },
          { key: 'person', label: 'Mit den Rechten von', width: 180, wide: true },
          { key: 'lastUsed', label: 'Zuletzt', width: 110, wide: true, render: (c) => (c.lastUsed ? formatDate(c.lastUsed) : 'noch nie') },
          { key: 'state', label: 'Stand', width: 110, render: (c) => (c.ended ? <Badge>getrennt</Badge> : c.asleep ? <Badge tone="warn">ruht</Badge> : <Badge tone="good">bereit</Badge>) },
          { key: 'menu', label: '', width: 50, render: (c) => mayConnect && !c.ended && <Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label="Aktionen" {...p} />} items={[{ label: 'Trennen', icon: Unplug, danger: true, onSelect: () => void drop(c) }]} /> },
        ]} />
      </Card>
      {list.data?.some((c) => c.asleep && !c.ended) && <Callout tone="warn">Eine Verbindung ruht, weil die Person dahinter keinen Zugang mehr hat. Binden Sie das Programm neu an.</Callout>}
      <ConnectGuide />
      {adding && <AddDialog onClose={() => setAdding(false)} onDone={(t) => (setAdding(false), setToken(t))} />}
      {token && (
        <Dialog open title="Schlüssel für das Programm" hint="Er wird nur jetzt angezeigt." onClose={() => setToken(null)} footer={<Button onClick={() => setToken(null)}>Fertig</Button>}>
          <div className="grid gap-3">
            <TextInput readOnly aria-label="Schlüssel" value={token} onChange={() => {}} onFocus={(e) => e.target.select()} className="font-mono" />
            <div><Button look="primary" icon={Copy} onClick={() => copy(token, 'Schlüssel kopiert')}>Kopieren</Button></div>
            <p className="text-muted">Tragen Sie ihn im anderen Programm ein, zusammen mit der Adresse <code className="break-all">{location.origin}/api/v1</code>. Geben Sie ihn nicht per E-Mail weiter.</p>
          </div>
        </Dialog>
      )}
    </>
  )
}

function AddDialog({ onClose, onDone }: { onClose: () => void; onDone: (token: string) => void }) {
  const client = useClient()
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<ConnectScope[]>(['documents:write', 'invoices:write', 'postings:write'])
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const add = api.exchange.addConnection.useMutation({ onSuccess: (r) => onDone(r.token), onError: (e) => (setError(e), true) })
  return (
    <PasswordDialog title="Programm anbinden" action="Schlüssel anlegen" busy={add.isPending} error={error?.field === 'password' ? error.message : undefined} problem={error && !['password', 'name'].includes(error.field ?? '') ? error.message : undefined} onClose={onClose} onSubmit={(password) => (setError(null), add.mutate({ clientId: client.id, name, scopes, password }))}>
      <Field label="Welches Programm?" error={error?.field === 'name' && error.message}><TextInput required value={name} onChange={setName} placeholder="Onlineshop" /></Field>
      <fieldset className="grid gap-1.5">
        <legend className="text-sm font-medium text-muted mb-1">Was darf es?</legend>
        {connectScopeNames.map((s) => <Checkbox key={s} checked={scopes.includes(s)} onChange={(on) => setScopes(on ? [...scopes, s] : scopes.filter((x) => x !== s))} label={<>{connectScopes[s].label}<span className="block text-sm text-muted">{connectScopes[s].hint}</span></>} />)}
      </fieldset>
      <p className="text-sm text-muted">Das Programm darf nie mehr als Sie selbst.</p>
    </PasswordDialog>
  )
}
