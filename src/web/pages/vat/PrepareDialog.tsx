import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, DateInput, Dialog, Field, Form, MoneyInput, Select, TextArea } from '../../kit/index.ts'

const reasons = { '1': 'Steuererhebliche Sachverhalte konnten nicht erklärt werden', '2': 'Bewusst von der Auffassung der Verwaltung abweichende Rechtsauffassung', '3': 'Sachverhalte sollen vertieft geprüft werden', '4': 'Sonstige Angaben' }

/** Statements of the form that no booking can know. */
export function PrepareDialog({ period, label, refund, onClose, onReady }: { period: string; label: string; refund: boolean; onClose: () => void; onReady: (filingId: number) => void }) {
  const client = useClient()
  const [papers, setPapers] = useState(false)
  const [offset, setOffset] = useState(false)
  const [noMandate, setNoMandate] = useState(false)
  const [change, setChange] = useState<string | null>(null)
  const [reduction, setReduction] = useState<number | null>(null)
  const [reason, setReason] = useState<'' | keyof typeof reasons>('')
  const [text, setText] = useState('')
  const prepare = api.vat.prepare.useMutation({ onSuccess: (r) => (onClose(), onReady(r.filingId)) })
  const save = () =>
    prepare.mutate({
      clientId: client.id, period, inputReduction: reduction ?? undefined,
      flags: { ...(papers && { '22': '1' as const }), ...(offset && { '29': '1' as const }), ...(noMandate && { '26': '1' as const }), ...(change && { '70': formatDate(change) }), ...(reason && { '500': reason, '500_Begruendung': text }) },
    })
  return (
    <Dialog open onClose={onClose} title="Vorbereiten mit weiteren Angaben" hint={label} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="prepare" busy={prepare.isPending}>Vorbereiten</Button></>}>
      <Form id="prepare" className="grid gap-4" onSubmit={save}>
        <div className="grid gap-2.5">
          {refund && <Checkbox checked={offset} onChange={setOffset} label="Erstattung verrechnen oder abgetreten (Kz 29)" />}
          {!refund && <Checkbox checked={noMandate} onChange={setNoMandate} label="Diesmal nicht vom Konto abbuchen (Kz 26)" />}
          <Checkbox checked={papers} onChange={setPapers} label="Belege werden gesondert eingereicht (Kz 22)" />
        </div>
        <Field label="Gekürzte Vorsteuer (Kz 37)" hint="Nur wenn Lieferanten nicht bezahlt wurden. Der Betrag steckt schon in Kennzahl 66."><MoneyInput value={reduction} onChange={setReduction} className="max-w-40" /></Field>
        {client.vatMethod !== 'none' && <Field label="Wechsel von der Kleinunternehmer-Regelung am (Kz 70)"><DateInput value={change} onChange={setChange} reference={today()} className="max-w-40" /></Field>}
        <Field label="Ergänzende Angaben (Kz 500)" hint="Führt dazu, dass ein Mensch im Finanzamt die Anmeldung ansieht."><Select value={reason} onChange={setReason} options={[{ value: '' as const, label: 'Keine' }, ...Object.entries(reasons).map(([value, name]) => ({ value: value as keyof typeof reasons, label: name }))]} /></Field>
        {reason && <Field label="Begründung" hint={`${text.length} von 180 Zeichen`}><TextArea rows={3} required maxLength={180} value={text} onChange={setText} /></Field>}
      </Form>
    </Dialog>
  )
}
