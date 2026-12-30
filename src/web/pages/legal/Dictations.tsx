import { useRef, useState } from 'react'
import { Check, FileAudio, Keyboard, Mic, Play, Sparkles, Square, Trash2 } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { encodeWav, longestDictation } from '~/core/legal/wav.ts'
import { api, fileUrl, type Out, upload } from '../../api.ts'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Table, TextInput, toast } from '../../kit/index.ts'
import { StaffSelect, when } from '../practice/parts.tsx'
import { emptyLetter, LetterForm } from './Letter.tsx'
import type { MatterData, TabProps } from './Matter.tsx'
import { useRecorder } from './recorder.ts'

type Dictation = Out<'legal', 'dictations'>[number]
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export function Dictations({ matter, mayWrite }: TabProps) {
  const { data, error } = api.legal.dictations.use({ matterId: matter.id })
  const [recording, setRecording] = useState(false)
  const [writing, setWriting] = useState<Dictation | null>(null)
  const done = api.legal.closeDictation.useMutation({ success: 'Erledigt' })
  const remove = api.legal.removeDictation.useMutation({ success: 'Aufnahme gelöscht' })
  return (
    <Card title="Diktate" flush actions={mayWrite && <Button size="sm" icon={Mic} onClick={() => setRecording(true)}>Diktieren</Button>}>
      <Table<Dictation>
        rows={data ?? []} rowKey={(d) => d.id} rowClass={(d) => (d.done ? 'text-faint' : undefined)} empty={<Empty title={error?.message ?? 'Keine Diktate'}>{!error && 'Diktieren Sie hier im Browser. Das Büro bekommt eine Aufgabe und schreibt den Text mit der Aufnahme daneben.'}</Empty>}
        columns={[
          { key: 'title', label: 'Diktat', render: (d) => <span className="block min-w-0 py-1"><span className="font-medium">{d.title}</span><span className="block text-sm text-muted">{[d.by, when(d.createdAt), `${clock(d.seconds)} min`].filter(Boolean).join(', ')}</span></span> },
          { key: 'forName', label: 'Schreibt', wide: true, width: 170, render: (d) => <>{d.forName ?? <span className="text-faint">Büro</span>}{d.due && !d.done && <span className="block text-sm text-muted">bis {formatDate(d.due)}</span>}</> },
          { key: 'done', label: 'Stand', wide: true, width: 90, render: (d) => <Badge tone={d.done ? 'plain' : 'accent'}>{d.done ? 'erledigt' : 'offen'}</Badge> },
          { key: 'actions', label: '', sortable: false, width: 190, render: (d) => (
            <span className="flex justify-end gap-1">
              {mayWrite && !d.done && <><Button size="sm" icon={Keyboard} onClick={() => setWriting(d)}>Schreiben</Button><Button size="sm" look="quiet" icon={Check} aria-label={`${d.title} erledigt`} onClick={() => done.mutate({ id: d.id })} /></>}
              {d.done && <Button size="sm" look="quiet" icon={Play} onClick={() => window.open(fileUrl(`legal/matters/${matter.id}/dictations/${d.id}`), '_blank')}>Anhören</Button>}
              {mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label={`${d.title} löschen`} onClick={async () => (await confirm({ title: `Aufnahme „${d.title}“ löschen?`, text: d.done ? 'Das Schreiben bleibt in der Akte.' : 'Das Diktat ist noch nicht geschrieben. Die Aufgabe dazu verschwindet auch.', action: 'Löschen' })) && remove.mutate({ id: d.id })} />}
            </span>
          ) },
        ]}
      />
      {recording && <RecordDialog matter={matter} onClose={() => setRecording(false)} />}
      {writing && <WriteSheet matter={matter} dictation={writing} onClose={() => setWriting(null)} />}
    </Card>
  )
}

function RecordDialog({ matter, onClose }: { matter: MatterData; onClose: () => void }) {
  const r = useRecorder()
  const [title, setTitle] = useState('')
  const [userId, setUserId] = useState<number | null>(null)
  const [due, setDue] = useState<string | null>(addDays(today(), 1))
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const has = r.samples.length > 0
  const close = async () => (has || r.state === 'recording') && !(await confirm({ title: 'Aufnahme verwerfen?', text: 'Sie ist noch nicht gespeichert.', action: 'Verwerfen' })) ? undefined : onClose()
  const save = async () => {
    setBusy(true)
    const wav = new File([encodeWav(r.samples) as BlobPart], 'diktat.wav', { type: 'audio/wav' })
    await upload(`/legal/matters/${matter.id}/dictations`, [wav], { title, ...(userId && { userId: String(userId) }), ...(due && { due }) }).then(() => (toast('Diktat liegt in der Akte, das Büro hat eine Aufgabe'), onClose()), (e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <Dialog open onClose={() => void close()} title="Diktat" hint={`${matter.number} ${matter.title}`} footer={<><Button onClick={() => void close()}>Abbrechen</Button><Button look="primary" type="submit" form="dictation" busy={busy} disabled={!has || r.state !== 'idle' || title.trim().length < 2}>Ans Büro geben</Button></>}>
      <Form id="dictation" className="grid gap-5" onSubmit={() => void save()}>
        <div className="grid justify-items-center gap-3 rounded-lg border border-line bg-sunken py-6">
          <p className="text-3xl font-semibold tabular-nums" aria-live="off">{clock(r.seconds)}</p>
          <p className="text-sm text-muted" role="status">{{ recording: 'Aufnahme läuft', working: 'Einen Moment …', playing: 'Wiedergabe', idle: has ? 'Angehalten' : `Höchstens ${longestDictation / 60} Minuten` }[r.state]}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {r.state === 'recording' || r.state === 'playing' ? <Button look="primary" icon={Square} onClick={r.stop}>Anhalten</Button> : <Button look={has ? 'plain' : 'primary'} icon={Mic} busy={r.state === 'working'} onClick={() => void r.start()}>{has ? 'Weiter diktieren' : 'Aufnehmen'}</Button>}
            {has && r.state === 'idle' && <><Button icon={Play} onClick={r.play}>Anhören</Button><Button look="quiet" icon={Trash2} onClick={r.clear}>Verwerfen</Button></>}
            {!has && r.state === 'idle' && <Button look="quiet" icon={FileAudio} onClick={() => file.current?.click()}>Datei wählen</Button>}
          </div>
          <input ref={file} type="file" accept="audio/*" hidden onChange={(e) => e.target.files?.[0] && void r.add(e.target.files[0])} />
        </div>
        {r.error && <Callout tone="warn">{r.error}</Callout>}
        <Field label="Worum geht es?"><TextInput value={title} onChange={setTitle} placeholder="Zum Beispiel: Schreiben an die Gegenseite" /></Field>
        <Fields>
          <Field label="Wer schreibt"><StaffSelect value={userId} onChange={setUserId} empty="Wer gerade Zeit hat" /></Field>
          <Field label="Bis wann"><DateInput value={due} onChange={setDue} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

/** The recording next to the letter; the hands stay on the keyboard. */
function WriteSheet({ matter, dictation, onClose }: { matter: MatterData; dictation: Dictation; onClose: () => void }) {
  const audio = useRef<HTMLAudioElement>(null)
  const { data: model } = api.legal.transcription.use({ matterId: matter.id })
  const transcribe = api.legal.transcribe.useMutation({ success: 'Abgeschrieben. Bitte mit der Aufnahme vergleichen.' })
  const toggle = () => {
    const a = audio.current
    if (!a) return
    if (!a.paused) return a.pause()
    a.currentTime = Math.max(0, a.currentTime - 2)
    void a.play()
  }
  return (
    <LetterForm
      matter={matter} dictationId={dictation.id} title={`Diktat: ${dictation.title}`} initial={{ ...emptyLetter, subject: dictation.title, body: dictation.text ?? emptyLetter.body }} onClose={onClose}
      onKey={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && (e.preventDefault(), toggle())}
      top={(put) => (
        <section className="grid gap-2 rounded-lg border border-line bg-sunken p-3">
          <audio ref={audio} controls preload="metadata" className="w-full" src={fileUrl(`legal/matters/${matter.id}/dictations/${dictation.id}`)} />
          <p className="text-sm text-muted">Strg + Enter im Text spielt ab und hält an. Beim Weiterhören geht es zwei Sekunden zurück.</p>
          {model?.configured && (model.blocked ? <p className="text-sm text-faint">Abschreiben durch ein KI-Modell: {model.blocked}</p> : <div><Button size="sm" icon={Sparkles} busy={transcribe.isPending} onClick={() => transcribe.mutate({ id: dictation.id }, { onSuccess: (r) => put(r.text) })}>Vom Modell abschreiben lassen</Button></div>)}
        </section>
      )}
    />
  )
}
