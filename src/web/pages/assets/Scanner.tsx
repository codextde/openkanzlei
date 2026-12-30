import { useEffect, useRef, useState } from 'react'
import { Callout, Dialog } from '../../kit/index.ts'

interface Detector {
  detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>
}
declare const BarcodeDetector: new (options: { formats: string[] }) => Detector
/** Only some browsers read codes themselves (Chrome on Android and macOS). */
export const canScan = (): boolean => 'BarcodeDetector' in window && Boolean(navigator.mediaDevices)

export function Scanner({ onRead, onClose }: { onRead: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [problem, setProblem] = useState(false)
  const read = useRef(onRead)
  read.current = onRead
  useEffect(() => {
    let stream: MediaStream | undefined
    let stopped = false
    const detector = new BarcodeDetector({ formats: ['qr_code', 'code_128'] })
    const look = async () => {
      if (stopped || !video.current) return
      const [hit] = await detector.detect(video.current).catch(() => [])
      if (stopped) return
      if (hit) return read.current(hit.rawValue)
      setTimeout(look, 200)
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(async (s) => {
      stream = s
      if (stopped || !video.current) return s.getTracks().forEach((t) => t.stop())
      video.current.srcObject = s
      await video.current.play()
      void look()
    }).catch(() => !stopped && setProblem(true))
    return () => {
      stopped = true
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [])
  return (
    <Dialog open size="sm" title="Etikett scannen" onClose={onClose}>
      {problem ? <Callout tone="warn" title="Die Kamera ist nicht verfügbar.">Bitte den Zugriff im Browser erlauben oder die Nummer eintippen.</Callout> : <video ref={video} muted playsInline className="w-full aspect-square object-cover rounded-lg bg-sunken" />}
    </Dialog>
  )
}
