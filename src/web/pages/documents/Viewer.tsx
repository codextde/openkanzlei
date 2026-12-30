import { useEffect, useRef, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { Place } from '~/server/modules/documents/read/types.ts'
import { Button, cx, Preview, Spinner } from '../../kit/index.ts'

GlobalWorkerOptions.workerSrc = workerUrl

export interface Mark {
  place: Place
  tone: 'active' | 'warn'
}

/** Marks lie over the page as shares of its size, so they fit every zoom. */
const Marks = ({ marks }: { marks: Mark[] }) =>
  marks.map(({ place: { box }, tone }, i) => (
    <span key={i} data-active={tone === 'active' || undefined} aria-hidden className={cx('absolute rounded-sm border-2 pointer-events-none', tone === 'active' ? 'border-accent bg-accent/15' : 'border-warn/60 bg-warn/10')}
      style={{ left: `calc(${box[0] * 100}% - 3px)`, top: `calc(${box[1] * 100}% - 3px)`, width: `calc(${box[2] * 100}% + 6px)`, height: `calc(${box[3] * 100}% + 6px)` }} />
  ))

/** Shows all pages of a PDF or a photo and points at single values. */
export function Viewer({ url, mime, name, marks = [], className }: { url: string; mime: string; name: string; marks?: Mark[]; className?: string }) {
  const [zoom, setZoom] = useState(1)
  const box = useRef<HTMLDivElement>(null)
  const active = marks.find((m) => m.tone === 'active')
  const spot = active && `${active.place.page}:${active.place.box.join()}`
  useEffect(() => {
    if (spot) box.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [spot])
  const picture = mime.startsWith('image/')
  if (!picture && mime !== 'application/pdf') return <Preview url={url} mime={mime} name={name} className={className} />
  return (
    <div className={cx('relative rounded-lg border border-line bg-sunken min-h-[420px] overflow-hidden', className)}>
      <div ref={box} tabIndex={-1} className="absolute inset-0 overflow-auto outline-none p-3">
        <div className="mx-auto flex flex-col gap-3" style={{ width: `${zoom * 100}%` }}>
          {picture ? <div className="relative"><img src={url} alt={name} className="block w-full rounded-sm" /><Marks marks={marks} /></div> : <Pages url={url} zoom={zoom} marks={marks} />}
        </div>
      </div>
      <div className="absolute right-3 bottom-3 flex rounded-md border border-line bg-surface shadow-(--shadow) no-print">
        <Button size="sm" look="quiet" icon={Minus} aria-label="Kleiner" disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.25)} />
        <Button size="sm" look="quiet" icon={Plus} aria-label="Größer" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.25)} />
      </div>
    </div>
  )
}

function Pages({ url, zoom, marks }: { url: string; zoom: number; marks: Mark[] }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    // The content policy of the app allows no WebAssembly; pictures are then decoded in script.
    const task = getDocument({ url, useWasm: false })
    task.promise.then(setPdf, () => setFailed(true))
    return () => (setPdf(null), setFailed(false), void task.destroy())
  }, [url])
  if (failed) return <div className="py-14 text-center text-muted">Die Vorschau ist nicht möglich. <a className="text-accent" href={`${url}?download=1`}>Datei herunterladen</a></div>
  if (!pdf) return <Spinner />
  return Array.from({ length: pdf.numPages }, (_, i) => <Sheet key={i} pdf={pdf} index={i} zoom={zoom} marks={marks.filter((m) => m.place.page === i)} />)
}

/** Draws a page when it comes into view. */
function Sheet({ pdf, index, zoom, marks }: { pdf: PDFDocumentProxy; index: number; zoom: number; marks: Mark[] }) {
  const frame = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [ratio, setRatio] = useState(1.414)
  const [visible, setVisible] = useState(index === 0)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setVisible(true), { rootMargin: '400px' })
    observer.observe(frame.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible) return
    let stop = () => {}
    let gone = false
    void pdf.getPage(index + 1).then((page) => {
      if (gone || !canvas.current || !frame.current) return
      const size = page.getViewport({ scale: 1 })
      setRatio(size.height / size.width)
      const viewport = page.getViewport({ scale: (frame.current.clientWidth * Math.max(devicePixelRatio, 1.5)) / size.width })
      Object.assign(canvas.current, { width: viewport.width, height: viewport.height })
      const task = page.render({ canvas: canvas.current, viewport })
      stop = () => task.cancel()
      task.promise.catch(() => {})
    }, () => {})
    return () => ((gone = true), stop())
  }, [pdf, index, zoom, visible])
  return (
    <div ref={frame} className="relative w-full bg-white rounded-sm shadow-(--shadow)" style={{ aspectRatio: 1 / ratio }}>
      <canvas ref={canvas} className="absolute inset-0 size-full rounded-sm" role="img" aria-label={`Seite ${index + 1}`} />
      <Marks marks={marks} />
    </div>
  )
}
