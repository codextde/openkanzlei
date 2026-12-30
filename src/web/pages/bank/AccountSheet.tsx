import { useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, confirm, DateInput, Field, Fields, Form, MoneyInput, Select, Sheet, Switch, TextInput } from '../../kit/index.ts'
import { type Account, kindNames } from './parts.tsx'

export function AccountSheet({ account: a, onClose }: { account: Account | null; onClose: () => void }) {
  const client = useClient()
  const { data: free } = api.bank.freeLedgerAccounts.use({ clientId: client.id })
  const [kind, setKind] = useState<Account['kind']>(a?.kind ?? 'giro')
  const [name, setName] = useState(a?.name ?? '')
  const [chosen, setAccount] = useState<string | null>(a?.account ?? null)
  const account = chosen ?? free?.[0]?.nr ?? ''
  const [iban, setIban] = useState(a?.iban ?? '')
  const [holder, setHolder] = useState(a?.holder ?? '')
  const [startDate, setStartDate] = useState<string | null>(a?.startDate ?? null)
  const [startBalance, setStartBalance] = useState<number | null>(a?.startBalance ?? null)
  const [currency, setCurrency] = useState(a?.currency ?? 'EUR')
  const [trust, setTrust] = useState(a?.trust ?? false)
  const [active, setActive] = useState(a?.active ?? true)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const compact = iban.replace(/\s/g, '')
  const { data: check } = api.bank.checkIban.use(compact.length >= 15 ? { clientId: client.id, iban: compact } : false)
  const save = api.bank.saveAccount.useMutation({ success: 'Bankkonto gespeichert.', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.bank.removeAccount.useMutation({ success: 'Bankkonto gelöscht.', onSuccess: onClose })
  const problem = (field: string) => error?.field === field && error.text
  return (
    <Sheet open onClose={onClose} title={a ? a.name : 'Bankkonto'} hint={a?.bankName}
      footer={<>
        {a && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Bankkonto löschen?', text: 'Das geht nur, solange keine Umsätze eingelesen sind.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: a.id })}>Löschen</Button>}
        <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="bank-account" busy={save.isPending}>Speichern</Button>
      </>}>
      <Form id="bank-account" className="grid gap-3.5" onSubmit={() => (setError(null), save.mutate({ clientId: client.id, id: a?.id, kind, name, account, iban: compact || null, holder, startDate, startBalance, active, currency, trust }))}>
        <Fields>
          <Field label="Bezeichnung" error={problem('name')}><TextInput value={name} onChange={setName} maxLength={60} placeholder="Girokonto Sparkasse" /></Field>
          <Field label="Art"><Select value={kind} onChange={setKind} options={kindNames} /></Field>
        </Fields>
        <Field label="IBAN" error={problem('iban') || (compact.length >= 15 && check?.problem)} hint={kind === 'card' || kind === 'wallet' ? 'Kann leer bleiben' : compact.length >= 15 && !check?.problem ? check?.bank?.name : undefined}><TextInput value={iban} onChange={setIban} maxLength={42} /></Field>
        <Fields>
          <Field label="Sachkonto" error={problem('account')} hint="Darauf werden die Umsätze gebucht."><AccountInput value={account} onChange={setAccount} only="ledger" /></Field>
          <Field label="Währung" error={problem('currency')} hint={currency === 'EUR' ? undefined : 'Gebucht wird in Euro zum Kurs des Tages.'}><TextInput value={currency} onChange={(v) => setCurrency(v.toUpperCase())} maxLength={3} /></Field>
        </Fields>
        <Field label="Kontoinhaber" hint="Nur nötig, wenn er anders heißt als der Mandant"><TextInput value={holder} onChange={setHolder} maxLength={70} /></Field>
        <Fields>
          <Field label="Auszüge ab" hint="Setzt der erste Auszug von selbst"><DateInput value={startDate} onChange={setStartDate} /></Field>
          <Field label={`Bestand am Vorabend${currency === 'EUR' ? '' : ` in ${currency}`}`} hint="Für Konten, deren Datei keinen Saldo nennt"><MoneyInput value={startBalance} onChange={setStartBalance} /></Field>
        </Fields>
        <Switch checked={trust} onChange={setTrust} label="Anderkonto" hint="Fremdes Geld, zum Beispiel von Mandanten eines Anwalts. Es wird nicht mit Rechnungen abgeglichen, und Zahlungsdateien gehen von hier nicht hinaus." />
        {a && <Switch checked={active} onChange={setActive} label="Wird genutzt" hint="Aus: Das Konto bleibt mit seinen Umsätzen erhalten, wird aber nicht mehr angeboten." />}
      </Form>
    </Sheet>
  )
}
