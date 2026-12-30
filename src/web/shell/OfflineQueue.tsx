import { Trash2 } from 'lucide-react'
import { useMe } from '../context.tsx'
import { Button, Card, confirm } from '../kit/index.ts'
import { type Receipt, removeReceipt, useReceipts } from '../lib/offline.ts'
import { fileSize, when } from '../pages/portal/parts.tsx'

/** Receipts of this person that wait on this device. */
export const MyOfflineQueue = () => <OfflineQueue userId={useMe().id} />

export function OfflineQueue({ userId }: { userId: number }) {
  const list = useReceipts(userId)
  if (list.length === 0) return null
  const waits = list.some((r) => !r.refused)
  const remove = async (r: Receipt) => {
    if (await confirm({ title: `${r.name} löschen?`, text: 'Die Datei liegt nur auf diesem Gerät und ist noch nicht bei Ihrer Kanzlei.', action: 'Löschen', danger: true })) await removeReceipt(r.id)
  }
  return (
    <Card title={waits ? 'Wartet auf Verbindung' : 'Nicht angenommen'} flush>
      <ul>
        {list.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-4 py-2.5 border-t border-line first:border-0">
            <span className="min-w-0 flex-1">
              <span className="block truncate">{r.name}</span>
              <span className={r.refused ? 'block text-sm text-bad' : 'block text-sm text-muted'}>{r.refused ?? `${r.clientName}, ${fileSize(r.size)}, ${when(r.at)}`}</span>
            </span>
            <Button size="sm" look="quiet" icon={Trash2} aria-label={`${r.name} löschen`} className="pointer-coarse:size-10!" onClick={() => void remove(r)} />
          </li>
        ))}
      </ul>
      <p className="px-4 pt-2 pb-3 text-sm text-muted border-t border-line">Diese Dateien liegen nur auf diesem Gerät. {waits ? 'Sie werden von selbst hochgeladen, solange Sie hier angemeldet sind.' : 'Ihre Kanzlei hat sie nicht bekommen.'}</p>
    </Card>
  )
}
