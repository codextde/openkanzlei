import { useState } from 'react'
import { grounds, type LetterKind, letterKinds } from '~/server/modules/charges/kinds.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Checkbox, Field, Select, TextInput, toast } from '../../kit/index.ts'
import { LetterEditor } from '../taxes/Assessment.tsx'

/** The draft with its reason; trade tax goes to the municipality instead of the tax office. */
export function LetterDialog({ charge, letter, office, onClose }: { charge: Out<'charges', 'get'>; letter: LetterKind; office: string; onClose: () => void }) {
  const client = useClient()
  const reasons = Object.entries(grounds).filter(([, g]) => g.kinds.includes(charge.kind)).map(([value, g]) => ({ value, label: g.label }))
  const [ground, setGround] = useState(charge.report.waived ? 'voluntary' : reasons[0]?.value ?? 'other')
  const [to, setTo] = useState<{ name: string; street: string; zip: string; city: string } | null>(null)
  const { data: draft } = api.charges.draft.use({ clientId: client.id, id: charge.id, letter, ground }, { keepPrevious: false })
  const send = api.charges.send.useMutation({ onSuccess: (o) => (toast(`${letterKinds[letter]} erstellt.`, 'plain', { label: 'PDF öffnen', run: () => window.open(documentUrl(client.id, o.documentId)) }), onClose()) })
  return (
    <LetterEditor key={ground} draft={draft} title={letterKinds[letter]} onClose={onClose} busy={send.isPending} onSend={(l) => send.mutate({ clientId: client.id, id: charge.id, letter, to, ...l })}>
      {letter === 'remission' && <Field label="Begründung"><Select value={ground} onChange={setGround} options={reasons} /></Field>}
      <div>
        <Checkbox checked={to !== null} onChange={(on) => setTo(on ? { name: '', street: '', zip: '', city: '' } : null)} label={`An eine andere Stelle als ${office}, zum Beispiel die Gemeinde`} />
        {to && (
          <div className="grid gap-3 mt-2 sm:grid-cols-[1.6fr_1.4fr_90px_1.2fr]">
            <Field label="Empfänger"><TextInput value={to.name} onChange={(name) => setTo({ ...to, name })} /></Field>
            <Field label="Straße"><TextInput value={to.street} onChange={(street) => setTo({ ...to, street })} /></Field>
            <Field label="PLZ"><TextInput value={to.zip} onChange={(zip) => setTo({ ...to, zip })} /></Field>
            <Field label="Ort"><TextInput value={to.city} onChange={(city) => setTo({ ...to, city })} /></Field>
          </div>
        )}
      </div>
    </LetterEditor>
  )
}
