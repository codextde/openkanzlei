import { useEffect, useRef, useState } from 'react'
import { longestDictation, speechRate } from '~/core/legal/wav.ts'

/** Any sound file the browser can read, as speech: one channel, 16,000 samples a second. */
export async function decode(blob: Blob): Promise<Float32Array> {
  const sound = await new OfflineAudioContext(1, 1, speechRate).decodeAudioData(await blob.arrayBuffer())
  const mono = new Float32Array(sound.length)
  for (let n = 0; n < sound.numberOfChannels; n++) sound.getChannelData(n).forEach((s, i) => (mono[i]! += s / sound.numberOfChannels))
  return mono
}
function append(a: Float32Array, b: Float32Array): Float32Array {
  const both = new Float32Array(a.length + b.length)
  both.set(a)
  both.set(b, a.length)
  return both
}
const reasons: Record<string, string> = { NotAllowedError: 'Der Browser darf das Mikrofon nicht benutzen. Bitte in den Einstellungen der Seite erlauben.', NotFoundError: 'Es ist kein Mikrofon angeschlossen.', NotReadableError: 'Das Mikrofon wird gerade von einem anderen Programm benutzt.' }

/** Records in pieces: stop, listen, go on. */
export function useRecorder() {
  const [samples, setSamples] = useState(new Float32Array())
  const [state, setState] = useState<'idle' | 'recording' | 'working' | 'playing'>('idle')
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const player = useRef<AudioBufferSourceNode | null>(null)
  const kept = samples.length / speechRate
  const quiet = () => {
    recorder.current?.stream.getTracks().forEach((t) => t.stop())
    player.current?.stop()
    recorder.current = player.current = null
  }
  useEffect(() => quiet, [])
  useEffect(() => {
    if (state !== 'recording') return
    const from = Date.now()
    const timer = setInterval(() => {
      const now = kept + (Date.now() - from) / 1000
      setSeconds(now)
      if (now >= longestDictation) recorder.current?.stop()
    }, 200)
    return () => clearInterval(timer)
  }, [state, kept])

  const add = async (blob: Blob) => {
    setState('working')
    try {
      const all = append(samples, await decode(blob)).slice(0, longestDictation * speechRate)
      setSamples(all)
      setSeconds(all.length / speechRate)
    } catch {
      setError('Diese Aufnahme kann der Browser nicht lesen.')
    }
    setState('idle')
  }
  const start = async () => {
    setError(null)
    if (!navigator.mediaDevices) return setError('Aufnehmen geht nur über eine sichere Verbindung (https) oder direkt auf dem Rechner, auf dem OpenKanzlei läuft.')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true, echoCancellation: false } })
      const parts: Blob[] = []
      const r = new MediaRecorder(stream)
      r.ondataavailable = (e) => void parts.push(e.data)
      r.onstop = () => (stream.getTracks().forEach((t) => t.stop()), void add(new Blob(parts, { type: r.mimeType })))
      r.start()
      recorder.current = r
      setState('recording')
    } catch (e) {
      setError(reasons[(e as Error).name] ?? 'Die Aufnahme ließ sich nicht starten.')
    }
  }
  const play = () => {
    const context = new AudioContext()
    const buffer = context.createBuffer(1, samples.length, speechRate)
    buffer.getChannelData(0).set(samples)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    source.onended = () => ((player.current = null), void context.close(), setState('idle'))
    source.start()
    player.current = source
    setState('playing')
  }
  const stop = () => {
    if (state === 'recording') return recorder.current?.stop()
    player.current?.stop()
  }
  const clear = () => (setSamples(new Float32Array()), setSeconds(0))
  return { samples, state, seconds, error, start, stop, play, clear, add }
}
