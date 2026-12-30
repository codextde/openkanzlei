import { CheckCircle2, CircleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { queryClient } from '../../api.ts'
import { Button, Dialog, Field, Form, Progress, TextInput } from '../../kit/index.ts'

export interface Job {
  name: string
  detail: string
  /** null when it worked, otherwise why not. */
  run: (pin?: string) => Promise<string | null>
}

/** Works through many clients one after the other; a failure does not stop the rest. */
export function Runner({ title, jobs, pin: asksPin, onClose }: { title: string; jobs: Job[]; pin?: boolean; onClose: () => void }) {
  const [pin, setPin] = useState('')
  const [results, setResults] = useState<(string | null)[]>([])
  const [running, setRunning] = useState(false)
  const stopped = useRef(false)
  const start = async () => {
    setRunning(true)
    for (const job of jobs) {
      if (stopped.current) break
      const result = await job.run(pin || undefined).catch((error: Error) => error.message)
      setResults((r) => [...r, result])
    }
    setRunning(false)
    void queryClient.invalidateQueries()
  }
  const begun = useRef(false)
  useEffect(() => {
    if (!asksPin && !begun.current) void start()
    begun.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const finished = !running && results.length > 0
  const failed = results.flatMap((r, i) => (r ? [{ job: jobs[i]!, text: r }] : []))
  const close = () => ((stopped.current = true), onClose())
  return (
    <Dialog open onClose={close} title={title} hint={jobs.length === 1 ? 'Eine Meldung' : `${jobs.length} Meldungen`}
      footer={finished ? <Button look="primary" onClick={close}>Fertig</Button> : running ? <Button onClick={() => (stopped.current = true)}>Nach dieser anhalten</Button> : <Button look="primary" type="submit" form="run">Senden</Button>}>
      {!running && !finished ? (
        <Form id="run" onSubmit={() => void start()}><Field label="PIN des Zertifikats" hint="Gilt für alle Meldungen dieses Durchgangs und wird nicht gespeichert."><TextInput type="password" autoComplete="off" required value={pin} onChange={setPin} className="max-w-60" /></Field></Form>
      ) : (
        <div className="grid gap-4">
          <Progress value={results.length / jobs.length} tone={failed.length ? 'warn' : 'accent'} />
          <p className="text-muted" role="status">{finished ? `${results.length - failed.length} von ${jobs.length} ohne Fehler` : `${results.length} von ${jobs.length}, gerade ${jobs[results.length]?.name ?? ''}`}</p>
          {finished && failed.length === 0 && <p className="flex items-center gap-2"><CheckCircle2 size={18} className="text-good" />Alles in Ordnung.</p>}
          {failed.length > 0 && <ul className="grid gap-2">{failed.map(({ job, text }, i) => <li key={i} className="flex gap-2"><CircleAlert size={18} className="text-bad shrink-0 mt-0.5" /><span><strong className="font-medium">{job.name}</strong>, {job.detail}<br /><span className="text-muted">{text}</span></span></li>)}</ul>}
        </div>
      )}
    </Dialog>
  )
}
