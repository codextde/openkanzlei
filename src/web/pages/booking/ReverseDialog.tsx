import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, DateInput, Dialog, Field, Fields, Form, TextInput } from '../../kit/index.ts'
import type { EntryRow } from './line.ts'

/** Generalumkehr of an entry, on its own day or a later one. */
export function ReverseDialog({ entry, onClose, onReversed }: { entry: Omit<EntryRow, 'batch' | 'reversedBy'>; onClose: () => void; onReversed?: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const [date, setDate] = useState<string | null>(entry.date)
  const [text, setText] = useState(`Storno ${entry.text ?? ''}`.trim().slice(0, 60))
  const reverse = api.ledger.reverse.useMutation({ success: 'Storniert', onSuccess: () => (onClose(), onReversed?.()) })
  const outside = date !== null && (date < year.start || date > year.end)
  return (
    <Dialog open size="sm" title="Buchung stornieren" onClose={onClose} hint={`${formatEuro(entry.amount)}, ${entry.account} an ${entry.contra}, ${formatDate(entry.date)}`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="reverse" busy={reverse.isPending} disabled={!date}>Stornieren</Button></>}>
      <Form id="reverse" onSubmit={() => date && reverse.mutate({ clientId: client.id, id: entry.id, date, text })}>
        <Fields columns={1}>
          <Field label="Datum der Stornobuchung" hint={outside ? undefined : 'Mit dem alten Datum ändern sich auch Steuer und Auswertungen dieses Monats.'} error={outside && 'Das liegt in einem anderen Wirtschaftsjahr.'}><DateInput autoFocus reference={entry.date} value={date} onChange={setDate} /></Field>
          <Field label="Buchungstext"><TextInput maxLength={60} value={text} onChange={setText} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
