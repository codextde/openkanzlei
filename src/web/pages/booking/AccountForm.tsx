import { useEffect, useState } from 'react'
import { keyForCode } from '~/core/ledger/taxkeys.ts'
import { type VatCode, vatRules } from '~/core/vat/codes.ts'
import { api, type ApiError } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, confirm, Dialog, Field, Fields, Form, Select, Switch, TextInput } from '../../kit/index.ts'

const automatic = (['UST19', 'UST7', 'VST19', 'VST7', 'EUL', 'EUS', 'DRITT', 'SF', 'RC13BAUS', 'RC13B19', 'IGE19', 'NSTB'] as VatCode[]).filter((code) => keyForCode(code)).map((code) => ({ value: code as string, label: vatRules[code].label }))

/** An own account takes its place in the reports from the standard account it is based on. */
export function AccountForm({ account, onClose }: { account: { nr: string; name: string } | null; onClose: () => void }) {
  const client = useClient()
  const [nr, setNr] = useState(account?.nr ?? '')
  const [name, setName] = useState(account?.name ?? '')
  const [basedOn, setBasedOn] = useState('')
  const [auto, setAuto] = useState('')
  const [bank, setBank] = useState(false)
  const [cash, setCash] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const accounts = api.ledger.accounts.use({ clientId: client.id })
  const own = api.booking.ownAccount.use(account ? { clientId: client.id, nr: account.nr } : false)
  useEffect(() => {
    if (!own.data) return
    setBasedOn(own.data.basedOn ?? '')
    setAuto(own.data.props.auto ?? '')
    setBank(Boolean(own.data.props.bank))
    setCash(Boolean(own.data.props.cash))
  }, [own.data])

  const taken = !account && accounts.data?.find((a) => a.nr === nr)
  const save = api.ledger.saveAccount.useMutation({ success: account ? 'Konto geändert' : 'Konto angelegt', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const reset = api.ledger.resetAccount.useMutation({ success: 'Eigene Angaben entfernt', onSuccess: onClose })
  const submit = () => {
    setError(null)
    save.mutate({ clientId: client.id, nr, name, basedOn: basedOn || undefined, props: { ...(auto && { auto }), ...(bank && { bank }), ...(cash && { cash }) } })
  }
  const askReset = async () => {
    if (await confirm({ title: `Eigene Angaben zu ${nr} entfernen?`, text: 'Ein Konto aus dem Kontenrahmen bekommt seinen alten Namen zurück. Ein selbst angelegtes Konto verschwindet, wenn darauf nichts gebucht ist.', action: 'Entfernen', danger: true })) reset.mutate({ clientId: client.id, nr })
  }

  return (
    <Dialog open size="md" onClose={onClose} title={account ? `Konto ${account.nr}` : 'Neues Konto'}
      footer={<>{own.data && <Button look="danger" className="mr-auto" onClick={() => void askReset()}>Zurücksetzen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="account" busy={save.isPending} disabled={!nr || name.trim().length < 2 || Boolean(taken)}>Speichern</Button></>}>
      <Form id="account" onSubmit={submit}>
        <Fields>
          <Field label="Nummer" error={taken ? `Vergeben: ${taken.name}` : error?.field === 'nr' && error.message} hint={`${client.accountLength} Stellen`}><TextInput autoFocus={!account} disabled={Boolean(account)} inputMode="numeric" maxLength={client.accountLength} value={nr} onChange={(v) => setNr(v.replace(/\D/g, ''))} /></Field>
          <Field label="Bezeichnung"><TextInput autoFocus={Boolean(account)} maxLength={80} value={name} onChange={setName} /></Field>
          <Field label="Eigenschaften wie Konto" className="sm:col-span-2" error={error && error.field !== 'nr' && error.message} hint="Bestimmt den Platz in Bilanz, BWA und Einnahmenüberschussrechnung. Leer: wie das nächstgelegene Konto im Kontenrahmen."><AccountInput only="ledger" value={basedOn} onChange={setBasedOn} /></Field>
          <Field label="Steuer automatisch" className="sm:col-span-2"><Select empty="Wie das Ausgangskonto" value={auto} onChange={setAuto} options={automatic} /></Field>
        </Fields>
        <div className="mt-3">
          <Switch label="Bankkonto" hint="Erscheint bei Kontoauszügen und Zahlungen." checked={bank} onChange={setBank} />
          <Switch label="Kasse" hint="Warnt, bevor der Bestand negativ wird." checked={cash} onChange={setCash} />
        </div>
      </Form>
    </Dialog>
  )
}
