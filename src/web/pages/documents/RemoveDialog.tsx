import { useId, useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Field, Form, TextInput } from '../../kit/index.ts'

/** Nothing disappears: the document goes to the bin with a reason, as the retention period asks. */
export function RemoveDialog({ ids, reason: given = '', onClose, onDone }: { ids: number[]; reason?: string; onClose: () => void; onDone?: () => void }) {
  const client = useClient()
  const form = useId()
  const [reason, setReason] = useState(given)
  const [error, setError] = useState<string>()
  const remove = api.documents.remove.useMutation({ success: 'In den Papierkorb gelegt', onSuccess: () => (onClose(), onDone?.()), onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title={ids.length === 1 ? 'Beleg löschen?' : `${ids.length} Belege löschen?`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="danger" type="submit" form={form} busy={remove.isPending}>In den Papierkorb</Button></>}>
      <Form id={form} onSubmit={() => remove.mutate({ clientId: client.id, ids, reason })}>
        <Field label="Grund" error={error} hint="Der Grund steht im Protokoll. Endgültig gelöscht wird erst nach Ablauf der Aufbewahrungsfrist.">
          <TextInput value={reason} onChange={(v) => (setReason(v), setError(undefined))} placeholder="doppelt, falscher Mandant" />
        </Field>
      </Form>
    </Dialog>
  )
}
