import { useEffect, useRef, useState } from 'react'
import { Camera, FileUp } from 'lucide-react'
import { Button, Select, toast } from '../kit/index.ts'
import { keepReceipts, type Place, remembered } from '../lib/offline.ts'
import { lighter } from '../pages/documents/upload.tsx'
import { OfflineQueue } from './OfflineQueue.tsx'

/** Start without connection: receipts can be photographed anyway. */
export default function Offline({ onRetry }: { onRetry: () => void }) {
  const [person, setPerson] = useState<Awaited<ReturnType<typeof remembered>>>()
  useEffect(() => void remembered().then(setPerson, () => {}), [])
  const retry = useRef(onRetry)
  retry.current = onRetry
  useEffect(() => {
    const again = () => retry.current()
    const timer = setInterval(again, 15_000)
    addEventListener('online', again)
    return () => (clearInterval(timer), removeEventListener('online', again))
  }, [])
  const may = person !== undefined && person.clients.length > 0
  return (
    <main className="max-w-[560px] mx-auto px-5 py-10 grid gap-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{navigator.onLine ? 'Der Server antwortet nicht' : 'Keine Verbindung'}</h1>
        <p className="text-muted mt-1">{may ? 'Belege können Sie trotzdem fotografieren. Sie bleiben auf diesem Gerät und werden hochgeladen, sobald es wieder geht.' : 'Sobald es wieder geht, öffnet sich OpenKanzlei von selbst.'}</p>
      </div>
      {may && <Take userId={person.id} places={person.clients} />}
      {person && <OfflineQueue userId={person.id} />}
      <div><Button look={may ? 'quiet' : 'plain'} onClick={onRetry}>Noch einmal versuchen</Button></div>
    </main>
  )
}

function Take({ userId, places }: { userId: number; places: Place[] }) {
  const [id, setId] = useState(String(places.at(-1)!.id))
  const [busy, setBusy] = useState(false)
  const camera = useRef<HTMLInputElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const keep = async (input: HTMLInputElement, source: 'camera' | 'upload') => {
    const chosen = [...(input.files ?? [])]
    input.value = ''
    if (chosen.length === 0) return
    setBusy(true)
    const ready: File[] = []
    for (const file of chosen) ready.push(await lighter(file))
    if (!(await keepReceipts(userId, places.find((p) => String(p.id) === id)!, ready, { source }))) toast('Auf diesem Gerät ist kein Platz für den Beleg.', 'bad')
    setBusy(false)
  }
  return (
    <div className="grid gap-3">
      {places.length > 1 && <Select value={id} onChange={setId} options={Object.fromEntries(places.map((p) => [p.id, p.name]))} />}
      <div className="flex flex-wrap gap-2">
        <Button look="primary" icon={Camera} busy={busy} onClick={() => camera.current?.click()}>Beleg fotografieren</Button>
        <Button icon={FileUp} disabled={busy} onClick={() => files.current?.click()}>Datei auswählen</Button>
      </div>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void keep(e.target, 'camera')} />
      <input ref={files} type="file" accept="image/*,application/pdf,.xml" multiple hidden onChange={(e) => void keep(e.target, 'upload')} />
    </div>
  )
}
