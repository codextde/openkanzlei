import { useEffect, useState } from 'react'
import { api } from '../../api.ts'
import { Card, Field, Select, TextArea } from '../../kit/index.ts'

/** Paste a text and see what would be sent. The check happens on the own server. */
export function MaskPreview({ clients }: { clients: { id: number; number: number; name: string }[] }) {
  const [clientId, setClientId] = useState<number | null>(clients[0]?.id ?? null)
  const [text, setText] = useState('')
  const [asked, setAsked] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text), 300)
    return () => clearTimeout(timer)
  }, [text])
  const { data } = api.assistant.maskPreview.use(asked.trim() ? { clientId, text: asked } : false)
  return (
    <Card title="Ersetzen ausprobieren">
      <div className="flex flex-col gap-3">
        <Field label="Mandant"><Select value={clientId} options={clients.map((c) => ({ value: c.id, label: `${c.number}  ${c.name}` }))} onChange={(id) => setClientId(Number(id))} /></Field>
        <Field label="Text" hint="Bleibt auf Ihrem Server. Hier wird nichts an ein Modell gesendet."><TextArea rows={4} value={text} onChange={setText} placeholder="Zum Beispiel ein Absatz aus einem Bescheid oder einer E-Mail" /></Field>
        {asked.trim() && data && (
          <div role="status">
            <p className="text-sm text-muted mb-1">{data.count === 0 ? 'Nichts zu ersetzen gefunden. So ginge der Text hinaus:' : `${data.count === 1 ? 'Eine Angabe' : `${data.count} Angaben`} ersetzt. So ginge der Text hinaus:`}</p>
            <p className="rounded-md bg-sunken px-3 py-2 whitespace-pre-wrap break-words">{data.text}</p>
          </div>
        )}
      </div>
    </Card>
  )
}
