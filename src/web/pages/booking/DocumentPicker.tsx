import { useEffect, useRef } from 'react'
import { FileText } from 'lucide-react'
import { api, documentUrl, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Empty, Preview, Spinner, Table } from '../../kit/index.ts'

export type WaitingDocument = Out<'booking', 'waitingDocuments'>[number]

/** Documents without an entry; choosing one puts its picture beside the line. */
export function DocumentPicker({ onPick, onClose }: { onPick: (id: number) => void; onClose: () => void }) {
  const client = useClient()
  const list = api.booking.waitingDocuments.use({ clientId: client.id })
  const table = useRef<HTMLDivElement>(null)
  useEffect(() => void requestAnimationFrame(() => table.current?.querySelector<HTMLElement>('tbody tr')?.focus()), [list.data])
  return (
    <Dialog open size="lg" onClose={onClose} title="Beleg zuordnen" hint="Belege, zu denen es noch keine Buchung gibt.">
      <div ref={table}><Table rows={list.data} rowKey={(d) => d.id} onRow={(d) => onPick(d.id)} height="60vh" sort={{ key: 'date' }}
        empty={<Empty icon={FileText} title="Alle Belege sind gebucht">Neue Belege erscheinen hier, sobald sie hochgeladen sind.</Empty>}
        columns={[
          { key: 'date', label: 'Datum', type: 'date', width: 100 },
          { key: 'partnerName', label: 'Von oder an', value: (d) => d.partnerName ?? d.title ?? d.name },
          { key: 'number', label: 'Nummer', wide: true },
          { key: 'amount', label: 'Betrag', type: 'money', width: 120 },
          { key: 'take', label: '', width: 110, render: (d) => <Button size="sm" onClick={() => onPick(d.id)}>Buchen</Button> },
        ]} /></div>
    </Dialog>
  )
}

/** The picture beside the entry line. */
export function DocumentPane({ id, position, onStep, onClose }: { id: number; position: string; onStep: ((step: 1 | -1) => void) | null; onClose: () => void }) {
  const client = useClient()
  const { data, error } = api.files.get.use({ clientId: client.id, id }, { keepPrevious: false })
  if (error) return <Empty title={error.message} action={<Button onClick={onClose}>Ohne Beleg buchen</Button>} />
  return (
    <>
      <div className="flex items-center justify-between gap-2 min-w-0">
        <span className="truncate font-medium">{data?.title ?? data?.name}</span>
        <span className="flex items-center gap-1 shrink-0">
          {onStep && <><span className="text-sm text-muted mr-1">{position}</span><Button size="sm" onClick={() => onStep(-1)}>Zurück</Button><Button size="sm" onClick={() => onStep(1)}>Weiter</Button></>}
          <Button size="sm" look="quiet" onClick={onClose}>Beleg lösen</Button>
        </span>
      </div>
      {data ? <Preview url={documentUrl(client.id, data.id)} mime={data.mime} name={data.name} className="flex-1 min-h-[60vh] lg:min-h-0" /> : <Spinner />}
    </>
  )
}
