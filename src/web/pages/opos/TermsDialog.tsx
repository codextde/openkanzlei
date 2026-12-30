import { useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Field, Form, MoneyInput, Segmented } from '../../kit/index.ts'
import type { Detail } from './parts.tsx'

export function TermsDialog({ partner, terms, onClose }: { partner: Detail['partner']; terms: Detail['terms']; onClose: () => void }) {
  const client = useClient()
  const [limit, setLimit] = useState(terms.creditLimit)
  const [consumer, setConsumer] = useState<'yes' | 'no'>(terms.consumer ? 'yes' : 'no')
  const save = api.opos.savePartner.useMutation({ success: 'Gespeichert.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Limit und Zinssatz" hint={partner.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="terms" busy={save.isPending}>Speichern</Button></>}>
      <Form id="terms" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, account: partner.account, creditLimit: limit, consumer: consumer === 'yes' })}>
        <Field label="Kreditlimit" hint="Darüber warnen die Liste, die Mahnungen und jede neue Rechnung. Leer: kein Limit." ><MoneyInput className="max-w-52" value={limit} onChange={setLimit} /></Field>
        <div>
          <div className="text-sm font-medium text-muted mb-1">Der Kunde ist</div>
          <Segmented label="Der Kunde ist" value={consumer} onChange={setConsumer} items={[{ value: 'no', label: 'Unternehmen' }, { value: 'yes', label: 'Verbraucher' }]} />
          <p className="text-sm text-faint mt-1">Unternehmen zahlen neun Prozentpunkte Verzugszins über dem Basiszinssatz und auf Wunsch die Pauschale von 40 €, Verbraucher fünf (§ 288 BGB). {terms.guessed ? 'Bisher nur nach Name und USt-IdNr. eingeordnet.' : ''}</p>
        </div>
      </Form>
    </Dialog>
  )
}
