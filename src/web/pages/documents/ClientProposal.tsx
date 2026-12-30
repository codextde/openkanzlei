import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Combobox, Field, Spinner, TextInput } from '../../kit/index.ts'

/** The posting proposal for people who do not keep the books: what it is for, in words, and a way to say otherwise. */
export function ClientProposal({ id }: { id: number }) {
  const client = useClient()
  const mayWrite = useCan('belege:write')
  const { data: p, isPending } = api.documents.clientProposal.use({ clientId: client.id, id }, { keepPrevious: false })
  const [accounts, setAccounts] = useState<string[]>([])
  const [note, setNote] = useState('')
  useEffect(() => {
    if (!p) return
    setAccounts(p.lines.map((l, i) => p.checked?.accounts[i] || l.account))
    setNote(p.checked?.note ?? '')
  }, [p])
  const check = api.documents.checkProposal.useMutation({ success: 'An die Kanzlei weitergegeben' })
  if (isPending) return <Spinner />
  if (!p || p.lines.length === 0) return null
  const same = p.lines.every((l, i) => accounts[i] === l.account)
  const names = new Map(p.choices.map((a) => [a.nr, a.name]))
  const nameOf = (nr: string | undefined) => (nr ? `${names.get(nr) ?? ''} (${nr})` : 'Noch kein Konto')
  const editable = p.open && mayWrite
  return (
    <Card title="Wofür war das?">
      <div className="flex flex-col gap-3">
        {p.lines.map((l, i) => (
          <div key={i} className="flex flex-col gap-1">
            <div className="flex justify-between gap-3"><span className="min-w-0 truncate">{l.text || 'Ganzer Beleg'}</span><span className="tabular-nums whitespace-nowrap">{formatEuro(l.amount)}</span></div>
            {editable
              ? <Combobox aria-label="Konto" value={accounts[i]} options={p.choices.map((a) => ({ value: a.nr, label: a.name }))} placeholder="Suchen, zum Beispiel Reparatur" onChange={(nr) => setAccounts(accounts.map((a, n) => (n === i ? nr : a)))} />
              : <span>{nameOf(p.checked?.accounts[i] || l.account)}</span>}
            <span className="text-sm text-muted">{l.tax}{accounts[i] !== l.account && l.account ? `. Vorschlag war: ${nameOf(l.account)}` : ''}</span>
          </div>
        ))}
        {editable && <Field label="Notiz dazu"><TextInput value={note} onChange={setNote} maxLength={500} placeholder="zum Beispiel für welches Projekt" /></Field>}
        {editable && <Button className="self-end" size="sm" icon={Check} busy={check.isPending} onClick={() => check.mutate({ clientId: client.id, id, accounts, note: note.trim() || null })}>{same && !note.trim() ? 'Stimmt so' : 'Vorschlagen'}</Button>}
        {p.checked && <p className="text-sm text-good">{p.checked.accounts.every((nr, i) => nr === p.lines[i]?.account) ? 'Sie haben den Vorschlag bestätigt.' : 'Ihre Kanzlei sieht Ihren Vorschlag und entscheidet.'}</p>}
      </div>
    </Card>
  )
}
