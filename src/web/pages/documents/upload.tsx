import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import type { Upload } from '~/server/modules/documents/files.api.ts'
import { ApiError, upload } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Button, cx, DropZone, toast } from '../../kit/index.ts'
import { keepReceipts } from '../../lib/offline.ts'

const perRequest = 40 * 1024 * 1024
const longest = 2600

/** Photos of a phone are larger than anyone can read; Safari turns HEIC into JPEG on the way. */
export async function lighter(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || (file.size < 3_000_000 && /jpe?g|png|webp/.test(file.type))) return file
  const picture = await createImageBitmap(file).catch(() => null)
  if (!picture) return file
  const scale = Math.min(1, longest / Math.max(picture.width, picture.height))
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) })
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86))
  return blob ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file
}

const plural = (n: number, one: string, many: string) => `${n === 1 ? one : `${n} ${many}`}`

export function useUpload(fields: Record<string, string> = {}, onDone?: (result: Upload) => void) {
  const client = useClient()
  const me = useMe()
  const [busy, setBusy] = useState(false)
  const send = async (files: File[], source: 'upload' | 'camera' = 'upload') => {
    if (files.length === 0 || busy) return
    setBusy(true)
    const all: Upload = { taken: [], refused: [] }
    const ready: File[] = []
    let start = 0
    try {
      for (const file of files) ready.push(await lighter(file))
      while (start < ready.length) {
        let end = start + 1
        for (let size = ready[start]!.size; end < ready.length && size + ready[end]!.size < perRequest; end++) size += ready[end]!.size
        const part = await upload<Upload>(`/documents/${client.id}/upload`, ready.slice(start, end), { ...fields, source })
        all.taken.push(...part.taken)
        all.refused.push(...part.refused)
        start = end
      }
      const fresh = all.taken.filter((t) => !t.known).length
      const known = all.taken.length - fresh
      if (fresh) toast(`${plural(fresh, 'Ein Dokument', 'Dokumente')} hochgeladen${known ? `, ${plural(known, 'eines war', 'waren')} schon da` : ''}`)
      else if (known) toast(known === 1 ? 'Dieses Dokument ist schon da.' : `Diese ${known} Dokumente sind schon da.`)
    } catch (error) {
      const unreachable = error instanceof ApiError && error.status === 0
      if (!unreachable || !(await keepReceipts(me.id, client, ready.slice(start), { ...fields, source }))) toast(error instanceof ApiError ? error.message : 'Das Hochladen hat nicht geklappt.', 'bad')
    } finally {
      for (const r of all.refused) toast(`${r.name}: ${r.reason}`, 'bad')
      setBusy(false)
      onDone?.(all)
    }
  }
  return { send, busy }
}

/** Files from the clipboard, e.g. a screenshot of an order. */
export function usePaste(send: (files: File[]) => void) {
  const latest = useRef(send)
  latest.current = send
  useEffect(() => {
    const listen = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])]
      if (files.length === 0) return
      e.preventDefault()
      latest.current(files.map((f) => (/^image\.\w+$/.test(f.name) ? new File([f], `Eingefügt ${formatDate(today())}.${f.name.split('.').at(-1)}`, { type: f.type }) : f)))
    }
    addEventListener('paste', listen)
    return () => removeEventListener('paste', listen)
  }, [])
}

/** Takes files anywhere on the page: drop, paste, choose, and the camera on a phone. There the photo is the one big button, unless `compact`; `slim` is a low zone on a computer. */
export function UploadBox({ fields, compact, slim, children, onDone }: { fields?: Record<string, string>; compact?: boolean; slim?: boolean; children?: ReactNode; onDone?: (result: Upload) => void }) {
  const { send, busy } = useUpload(fields, onDone)
  const camera = useRef<HTMLInputElement>(null)
  const phone = matchMedia('(pointer: coarse)').matches
  usePaste((files) => void send(files))
  return (
    <div className={cx('flex gap-2', compact ? 'items-center' : 'flex-col')}>
      <Button look={compact ? 'plain' : 'primary'} icon={Camera} busy={busy} className={cx('hidden! pointer-coarse:inline-flex! shrink-0', !compact && 'h-14! text-lg rounded-lg')} onClick={() => camera.current?.click()}>{compact ? 'Fotografieren' : 'Beleg fotografieren'}</Button>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => (void send([...(e.target.files ?? [])], 'camera'), (e.target.value = ''))} />
      <div className="flex-1 min-w-0"><DropZone compact={compact || slim || phone} busy={busy} onFiles={(files) => void send(files)}><span className="pointer-coarse:hidden">{children ?? 'Belege hierher ziehen, einfügen oder auswählen'}</span><span className="hidden pointer-coarse:inline">Dateien auswählen</span></DropZone></div>
    </div>
  )
}
