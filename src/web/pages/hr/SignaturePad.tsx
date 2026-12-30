import { type PointerEvent, useEffect, useRef } from 'react'
import { Button } from '../../kit/index.ts'

const ink = '#1b1c1f'
/** Signature drawn with a finger, a pen or the mouse; hands out a PNG, or null when empty. */
export function SignaturePad({ onChange, invalid }: { onChange: (png: string | null) => void; invalid?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const last = useRef<{ x: number; y: number } | null>(null)
  const length = useRef(0)
  useEffect(() => {
    const c = canvas.current!
    const scale = Math.min(2, devicePixelRatio)
    c.width = c.clientWidth * scale
    c.height = c.clientHeight * scale
    c.getContext('2d')!.scale(scale, scale)
  }, [])
  const at = (e: PointerEvent) => {
    const box = canvas.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }
  const move = (e: PointerEvent) => {
    if (!last.current) return
    const to = at(e)
    const g = canvas.current!.getContext('2d')!
    g.strokeStyle = ink
    g.lineWidth = 2.2
    g.lineCap = 'round'
    g.beginPath()
    g.moveTo(last.current.x, last.current.y)
    g.lineTo(to.x, to.y)
    g.stroke()
    length.current += Math.hypot(to.x - last.current.x, to.y - last.current.y)
    last.current = to
  }
  const end = () => {
    if (!last.current) return
    last.current = null
    // A dot is no signature.
    onChange(length.current > 60 ? canvas.current!.toDataURL('image/png') : null)
  }
  const clear = () => {
    const c = canvas.current!
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    length.current = 0
    onChange(null)
  }
  return (
    <div>
      <canvas ref={canvas} aria-label="Feld für die Unterschrift" className={`w-full h-44 rounded-lg border bg-white touch-none ${invalid ? 'border-bad' : 'border-line-strong'}`}
        onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), (last.current = at(e)))} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
      <div className="flex items-center justify-between mt-1"><span className="text-sm text-muted">Mit dem Finger unterschreiben</span><Button size="sm" look="quiet" onClick={clear}>Löschen</Button></div>
    </div>
  )
}
