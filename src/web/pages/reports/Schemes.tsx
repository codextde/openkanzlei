import { useState } from 'react'
import { Copy } from 'lucide-react'
import type { BwaScheme } from '~/core/reports/scheme.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Card, type Column, confirm, Empty, Menu, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { SchemeEditor } from './SchemeEditor.tsx'

type Scheme = Out<'reports', 'schemes'>[number]
export interface Draft {
  id?: number
  name: string
  scheme: BwaScheme
}
const copyOf = (s: Scheme): Draft => ({ name: s.key === 'standard' ? '' : `${s.name}, Kopie`, scheme: s.scheme })
const idOf = (s: Scheme) => Number(s.key.slice(4))
const users = (n: number) => (n === 0 ? '' : n === 1 ? '1 Mandant' : `${n} Mandanten`)

/** BWA schemes: the standard one, those of industry packs, and copies the firm has changed. */
export function Schemes() {
  const mayWrite = useCan('kanzlei:write')
  const [draft, setDraft] = useState<Draft | null>(null)
  const { data, error } = api.reports.schemes.use()
  const remove = api.reports.removeScheme.useMutation({ success: 'Gelöscht' })
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  if (draft) return <SchemeEditor draft={draft} onClose={() => setDraft(null)} />
  const ask = async (s: Scheme) => (await confirm({ title: `„${s.name}“ löschen`, text: s.clients ? `${users(s.clients)} mit diesem Aufbau ${s.clients === 1 ? 'bekommt' : 'bekommen'} wieder die Standard-BWA.` : undefined, action: 'Löschen', danger: true })) && remove.mutate({ id: idOf(s) })
  const columns: Column<Scheme>[] = [
    { key: 'name', label: 'Aufbau', render: (s) => <span className="font-medium">{s.key === 'standard' ? 'Standard-BWA' : s.name}</span> },
    { key: 'own', label: 'Woher', wide: true, value: (s) => Number(s.own), render: (s) => (s.own ? 'Eigener Aufbau' : s.key === 'standard' ? 'Voreinstellung' : 'Branchenpaket') },
    { key: 'rows', label: 'Zeilen', type: 'number', wide: true, value: (s) => s.scheme.rows.length },
    { key: 'clients', label: 'Fest gewählt bei', wide: true, render: (s) => users(s.clients) },
    { key: 'actions', label: '', sortable: false, width: 120, render: (s) => mayWrite && (s.own
      ? <Menu trigger={(p) => <Button size="sm" {...p}>Mehr</Button>} items={[{ label: 'Bearbeiten', onSelect: () => setDraft({ id: idOf(s), name: s.name, scheme: s.scheme }) }, { label: 'Kopieren', onSelect: () => setDraft(copyOf(s)) }, { label: 'Löschen', danger: true, onSelect: () => void ask(s) }]} />
      : <Button size="sm" icon={Copy} onClick={() => setDraft(copyOf(s))}>Kopieren</Button>) },
  ]
  return (
    <>
      <Toolbar>
        <p className="text-muted">Kopieren Sie die Standard-BWA und ordnen Sie die Zeilen neu. Gewählt wird der Aufbau auf der BWA eines Mandanten.</p>
        <Spacer />
      </Toolbar>
      <Card flush className="overflow-hidden"><Table rows={data} columns={columns} rowKey={(s) => s.key} onRow={mayWrite ? (s) => setDraft(s.own ? { id: idOf(s), name: s.name, scheme: s.scheme } : copyOf(s)) : undefined} /></Card>
    </>
  )
}
