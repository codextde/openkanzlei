import { useMemo, useState } from 'react'
import { MessageCircleQuestion } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Card, type Column, Empty, Table } from '../../kit/index.ts'
import { questionState } from './EntryNotes.tsx'
import { EntrySheet } from './EntrySheet.tsx'
import { Turnover } from './shared.tsx'

type Line = Out<'booking', 'openNotes'>[number]

/** Answers to look at, to-dos, and questions the client has not answered, over all years. */
export function OpenNotes() {
  const client = useClient()
  const [open, setOpen] = useState<number | null>(null)
  const { data } = api.booking.openNotes.use({ clientId: client.id })
  const columns = useMemo<Column<Line>[]>(
    () => [
      { key: 'state', label: 'Stand', width: 165, value: (n) => `${n.state}${n.kind}`, render: (n) => (n.kind === 'todo' ? <Badge>Aufgabe</Badge> : questionState[n.state]) },
      { key: 'text', label: 'Frage oder Aufgabe', className: 'max-w-[180px] md:max-w-[420px]', render: (n) => <div className="py-1"><span className="block truncate" title={n.text}>{n.text}</span>{n.answer && <span className="block truncate text-sm text-muted" title={n.answer}>{n.answer}</span>}</div> },
      { key: 'date', label: 'Buchung', type: 'date', width: 100, wide: true, value: (n) => n.entry.date },
      { key: 'amount', label: 'Umsatz', type: 'money', width: 130, wide: true, value: (n) => n.entry.amount, render: (n) => <Turnover {...n.entry} /> },
      { key: 'entry', label: 'Buchungstext', wide: true, className: 'max-w-[240px]', value: (n) => n.entry.text, render: (n) => <span className="block truncate text-muted">{n.entry.text}</span> },
      { key: 'due', label: 'Bis', type: 'date', width: 100, wide: true },
    ],
    [],
  )
  return (
    <>
      <Card flush className="overflow-hidden">
        <Table rows={data} columns={columns} rowKey={(n) => `${n.kind}${n.id}`} onRow={(n) => setOpen(n.entry.id)} height="calc(100dvh - 210px)"
          empty={<Empty icon={MessageCircleQuestion} title="Keine offenen Fragen">Öffnen Sie eine Buchung im Journal, um den Mandanten dazu etwas zu fragen oder eine Aufgabe zu notieren.</Empty>} />
      </Card>
      {open !== null && <EntrySheet id={open} onClose={() => setOpen(null)} />}
    </>
  )
}
