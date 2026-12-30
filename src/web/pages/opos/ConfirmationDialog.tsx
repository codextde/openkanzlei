import { useState } from 'react'
import { useLocation } from 'wouter'
import { addDays, today } from '~/core/dates.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, DateInput, Dialog, Field, Fields, toast } from '../../kit/index.ts'
import { type Kind, query } from './parts.tsx'

export function ConfirmationDialog({ onClose, kind, accounts, asOf }: { onClose: () => void; kind: Kind; accounts: string[]; asOf: string }) {
  const client = useClient()
  const [, navigate] = useLocation()
  const mayWrite = useCan('rewe:write')
  const [day, setDay] = useState<string | null>(asOf)
  const [replyBy, setReplyBy] = useState<string | null>(addDays(today(), 14))
  const create = api.opos.createConfirmations.useMutation({
    onSuccess: ({ ids, skipped }) => {
      const known = skipped ? `${skipped} ${skipped === 1 ? 'Konto hat' : 'Konten haben'} für diesen Tag schon einen Brief.` : ''
      toast([ids.length ? `${ids.length} ${ids.length === 1 ? 'Brief ist' : 'Briefe sind'} erstellt.` : '', known].filter(Boolean).join(' '))
      onClose()
      navigate('/op?ansicht=bestaetigungen')
    },
  })
  const names = kind === 'customer' ? 'Debitoren' : 'Kreditoren'
  const ready = day !== null && replyBy !== null
  return (
    <Dialog open onClose={onClose} title="Saldenbestätigungen schreiben" hint={accounts.length ? `Für ${accounts.length} ausgewählte Konten` : `Für alle ${names} mit offenen Posten`}
      footer={<>
        {ready && <Button look={mayWrite ? 'plain' : 'primary'} href={fileUrl(`opos/${client.id}/confirmations.pdf?${query({ kind, asOf: day, replyBy, accounts: accounts.join(',') })}`)}>Vorschau</Button>}
        {mayWrite && <Button look="primary" disabled={!ready} busy={create.isPending} onClick={() => create.mutate({ clientId: client.id, kind, accounts, asOf: day!, replyBy: replyBy! })}>Briefe erstellen</Button>}
      </>}>
      <Fields>
        <Field label="Saldo zum"><DateInput value={day} onChange={setDay} /></Field>
        <Field label="Antwort bis"><DateInput value={replyBy} onChange={setReplyBy} /></Field>
      </Fields>
      <p className="text-muted mt-4">Ein Brief je Konto mit Saldo, offenen Posten und Antwortabschnitt, im Namen des Mandanten. {accounts.length ? '' : 'Für einzelne Konten die Auswahl in der Liste treffen.'} Die Briefe werden abgelegt und stehen danach in der Liste der Antworten.</p>
    </Dialog>
  )
}
