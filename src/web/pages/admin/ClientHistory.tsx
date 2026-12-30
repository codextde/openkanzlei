import { useState } from 'react'
import { History } from 'lucide-react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Card, Empty, Spinner } from '../../kit/index.ts'
import { when } from '../portal/parts.tsx'
import { Changes } from './AuditPage.tsx'
import { actionName, changesOf, entityName } from './auditText.ts'

/** Every change of the master data, newest first. */
export function ClientHistory() {
  const client = useClient()
  const rows = api.clients.history.use({ clientId: client.id })
  const [open, setOpen] = useState<number | null>(null)
  if (!rows.data) return <Spinner />
  if (rows.data.length === 0) return <Card><Empty icon={History} title="Noch keine Änderung">Jede Änderung an den Stammdaten steht hier mit Person, Zeit, altem und neuem Wert.</Empty></Card>
  return (
    <Card flush className="max-w-[860px]">
      <ul>
        {rows.data.map((r) => {
          const changes = changesOf(r.data)
          return (
            <li key={r.id} className="border-t border-line first:border-0">
              <button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className="w-full text-left px-4 py-2.5 hover:bg-hover flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
                <span className="min-w-0 flex-1 basis-72">{r.entity === 'client' ? '' : `${entityName(r.entity)} `}{actionName(r.action)}{changes.length > 0 && <span className="text-muted">: {changes.slice(0, 5).map((c) => c.field).join(', ')}{changes.length > 5 && ' …'}</span>}</span>
                <span className="text-sm text-muted">{r.user ?? 'System'}, {when(r.at, true)}</span>
              </button>
              {open === r.id && <div className="px-4 pb-4"><Changes data={r.data} /></div>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
