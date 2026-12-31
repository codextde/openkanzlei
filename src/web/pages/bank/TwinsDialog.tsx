import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import type { ImportResult, Twin } from '~/server/modules/bank/importer.ts'
import { Button, Dialog, Money, Segmented } from '../../kit/index.ts'

type Question = Extract<ImportResult, { state: 'twins' }>
type Said = 'same' | 'other'

/** Same day and amount, but the texts differ: only a person can tell whether it is one booking or two. */
export function TwinsDialog({ question: q, busy, onSave, onClose }: { question: Question; busy: boolean; onSave: (same: Record<string, boolean>) => void; onClose: () => void }) {
  const [said, setSaid] = useState<Record<string, Said>>({})
  const left = q.twins.filter((t) => !said[t.at]).length
  const all = (value: Said) => setSaid(Object.fromEntries(q.twins.map((t) => [t.at, value])))
  return (
    <Dialog open size="lg" onClose={onClose} title={q.twins.length === 1 ? 'Ist dieser Umsatz schon da?' : `Sind diese ${q.twins.length} Umsätze schon da?`} hint={q.file}
      footer={<>
        {left > 0 && <span className="mr-auto self-center text-muted">{left === 1 ? 'Einer fehlt noch' : `${left} fehlen noch`}</span>}
        <Button onClick={onClose}>Abbrechen</Button>
        <Button look="primary" busy={busy} disabled={left > 0} onClick={() => onSave(Object.fromEntries(q.twins.map((t) => [t.at, said[t.at] === 'same'])))}>Einlesen</Button>
      </>}>
      <div className="grid gap-4">
        <p className="text-muted">Der Betrag steht im Konto schon einmal, aber mit einem anderen Text. Bis Sie antworten, ist aus dieser Datei nichts gespeichert.</p>
        {q.twins.length > 3 && <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => all('same')}>Alle schon da</Button><Button size="sm" onClick={() => all('other')}>Alle neu</Button></div>}
        <div role="list" className="border border-line rounded-lg divide-y divide-line">
          {q.twins.map((t) => (
            <div key={t.at} role="listitem" className="grid gap-2.5 px-3.5 py-3">
              <Side label="In der Datei" line={t.line} />
              {t.stored ? <Side label="Im Konto" line={t.stored} /> : <div className="text-sm text-warn">Der Auszug ist in anderer Form schon eingelesen, dieser Umsatz steht dort nicht.</div>}
              <Segmented label="Antwort" value={said[t.at] ?? ''} onChange={(v) => setSaid({ ...said, [t.at]: v as Said })} items={[{ value: 'same', label: t.stored ? 'Derselbe' : 'Weglassen' }, { value: 'other', label: t.stored ? 'Ein anderer' : 'Dazunehmen' }]} />
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  )
}

const Side = ({ label, line }: { label: string; line: Twin['line'] }) => (
  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3">
    <div className="min-w-0">
      <div className="text-sm text-muted">{label}, {formatDate(line.date)}</div>
      <div className="break-words line-clamp-3">{[line.name, line.text].filter(Boolean).join(', ') || 'ohne Text'}</div>
    </div>
    <Money cents={line.amount} />
  </div>
)
