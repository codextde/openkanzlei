import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'wouter'
import { api } from '../api.ts'
import { carryPeriod, useMe } from '../context.tsx'
import { cx } from '../kit/cx.ts'
import { pages } from '../registry.ts'
import { findHits, type Hit, placeOf } from './search.ts'

/** Jump to a client, a page, or a page of a client: "brandt bwa". `onlyClients` changes the client and stays on the page. Mounted while it is open, so that it starts empty for whoever types fast. */
export function Palette({ onlyClients, onClose }: { onlyClients: boolean; onClose: () => void }) {
  const me = useMe()
  const clients = api.clients.list.use()
  const [location, navigate] = useLocation()
  const [text, setText] = useState('')
  const [index, setIndex] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => dialog.current!.showModal(), [])

  const hits = useMemo(() => findHits({ pages, clients: clients.data ?? [], me, text, location, onlyClients }), [text, clients.data, location, me, onlyClients])

  const go = (hit?: Hit) => {
    if (!hit) return
    const { clientId } = placeOf(location)
    if (clientId && hit.clientId && hit.clientId !== clientId) carryPeriod(clientId, hit.clientId)
    onClose()
    navigate(hit.href)
  }
  return (
    <dialog ref={dialog} onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()} className="modal pop mx-auto mt-[12vh] mb-auto w-[calc(100vw-24px)] max-w-[580px] p-0 overflow-hidden">
      <input autoFocus aria-label={onlyClients ? 'Mandant wechseln' : 'Suchen'} placeholder={onlyClients ? `Zu welchem ${me.kind === 'staff' ? 'Mandanten' : 'Unternehmen'}?` : me.kind === 'staff' ? 'Mandant oder Seite, zum Beispiel: brandt bwa' : 'Seite, zum Beispiel: Rechnungen'} className="w-full h-13 px-5 text-lg bg-transparent outline-none border-b border-line" value={text}
        onChange={(e) => (setText(e.target.value), setIndex(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (e.preventDefault(), setIndex((i) => Math.min(hits.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))))
          if (e.key === 'Enter') go(hits[index])
        }} />
      <div className="max-h-[50vh] overflow-y-auto p-1.5">
        {hits.map((h, i) => (
          <button key={h.key} type="button" ref={(n) => void (i === index && n?.scrollIntoView({ block: 'nearest' }))} onPointerMove={() => setIndex(i)} onClick={() => go(h)} className={cx('w-full flex items-center gap-3 h-10 px-3.5 rounded-md text-left', i === index && 'bg-hover')}>
            <h.icon size={16} strokeWidth={1.8} className="text-muted shrink-0" />
            <span className="truncate flex-1">{h.label}</span>
            <span className="text-sm text-faint truncate">{h.note}</span>
          </button>
        ))}
        {hits.length === 0 && <div className="px-4 py-8 text-center text-muted">Nichts gefunden.</div>}
      </div>
    </dialog>
  )
}
