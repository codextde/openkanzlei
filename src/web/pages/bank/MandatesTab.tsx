import { FileSignature, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import { today } from '~/core/dates.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, confirm, DateInput, Empty, Field, Fields, Form, Segmented, Sheet, Switch, Table, TextInput } from '../../kit/index.ts'

type Mandate = Out<'bank', 'mandates'>[number]

export function MandatesTab({ list }: { list: Mandate[] | undefined }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const { data: settings } = api.bank.settings.use({ clientId: client.id })
  const [open, setOpen] = useState<Mandate | 'new' | null>(null)
  return (
    <>
      {settings && !settings.creditorId && <Callout tone="warn" title="Die Gläubiger-Identifikationsnummer fehlt" actions={<Button size="sm" href="/stammdaten">Stammdaten</Button>}>Lastschriften gehen erst, wenn sie in den Stammdaten steht. Die Bundesbank vergibt sie kostenlos.</Callout>}
      <Card flush className="overflow-hidden">
        <Table rows={list} rowKey={(m) => m.partnerId} onRow={(m) => setOpen(m)} empty={<Empty icon={FileSignature} title="Noch kein Mandat" action={mayWrite && <Button look="primary" onClick={() => setOpen('new')}>Mandat anlegen</Button>}>Mit einem SEPA-Mandat ziehen Sie offene Rechnungen vom Konto des Kunden ein.</Empty>} columns={[
          { key: 'name', label: 'Kunde', render: (m) => <div className="py-1 min-w-0"><div className="truncate">{m.name}</div><div className="text-sm text-muted">{m.iban ? formatIban(m.iban) : 'ohne IBAN'}</div></div> },
          { key: 'ref', label: 'Mandatsreferenz', wide: true },
          { key: 'date', label: 'Unterschrieben', type: 'date', width: 124, wide: true },
          { key: 'scheme', label: 'Art', width: 160, wide: true, render: (m) => `${m.scheme === 'B2B' ? 'Firmen' : 'Basis'}${m.once ? ', einmalig' : ''}` },
          { key: 'lastUsed', label: 'Zuletzt', type: 'date', width: 104, wide: true },
          { key: 'problem', label: '', width: 110, sortable: false, render: (m) => (m.problem ? <span title={m.problem}><Badge tone="warn">ungültig</Badge></span> : <Badge tone="good">gültig</Badge>) },
        ]} />
      </Card>
      {mayWrite && Boolean(list?.length) && <div><Button icon={Plus} onClick={() => setOpen('new')}>Mandat anlegen</Button></div>}
      {open && <MandateSheet mandate={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </>
  )
}

function MandateSheet({ mandate: m, onClose }: { mandate: Mandate | null; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const mayRead = useCan('rewe:read')
  const { data: customers } = api.ledger.partners.use(m || !mayRead ? false : { clientId: client.id, kind: 'customer' })
  const [partner, setPartner] = useState(m?.account ?? '')
  const chosen = customers?.find((c) => c.account === partner)
  const [iban, setIban] = useState(m?.iban ?? '')
  const [ref, setRef] = useState(m?.ref ?? '')
  const [date, setDate] = useState<string | null>(m ? m.date : today())
  const [scheme, setScheme] = useState<'CORE' | 'B2B'>(m?.scheme ?? 'CORE')
  const [once, setOnce] = useState(m?.once ?? false)
  const partnerId = m?.partnerId ?? chosen?.id
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const save = api.bank.saveMandate.useMutation({ success: 'Mandat gespeichert.', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.bank.removeMandate.useMutation({ success: 'Mandat gelöscht.', onSuccess: onClose })
  const pick = (account: string) => {
    setPartner(account)
    const c = customers?.find((x) => x.account === account)
    if (c?.iban) setIban(c.iban)
    if (!ref) setRef(`M-${account}-1`)
  }
  return (
    <Sheet open onClose={onClose} title={m ? `Mandat ${m.name}` : 'SEPA-Mandat'} hint={m?.problem}
      footer={<>
        {m && mayWrite && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Mandat löschen?', text: 'Danach lässt sich von diesem Kunden nichts mehr einziehen. Bewahren Sie das unterschriebene Mandat noch 14 Monate nach dem letzten Einzug auf.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, partnerId: m.partnerId })}>Löschen</Button>}
        {m && <Button href={fileUrl(`bank/${client.id}/mandates/${m.partnerId}/form`)}>Zum Unterschreiben</Button>}
        {mayWrite && <Button look="primary" type="submit" form="mandate" disabled={!partnerId} busy={save.isPending}>Speichern</Button>}
      </>}>
      <Form id="mandate" className="grid gap-3.5" onSubmit={() => partnerId && (setError(null), save.mutate({ clientId: client.id, partnerId, iban, ref, date, scheme, once }))}>
        {!m && <Field label="Kunde"><Combobox value={partner} onChange={pick} options={(customers ?? []).map((c) => ({ value: c.account, label: c.name }))} placeholder="Name oder Konto" /></Field>}
        <Field label="IBAN" error={error?.field === 'iban' && error.text}><TextInput value={iban} onChange={setIban} maxLength={42} /></Field>
        <Fields>
          <Field label="Mandatsreferenz" error={error?.field === 'ref' && error.text}><TextInput value={ref} onChange={setRef} maxLength={35} /></Field>
          <Field label="Unterschrieben am"><DateInput value={date} onChange={setDate} /></Field>
        </Fields>
        <Field label="Art" hint={scheme === 'B2B' ? 'Nur zwischen Unternehmen. Keine Rückgabe nach der Einlösung; die Bank des Kunden muss das Mandat kennen.' : 'Für alle. Der Kunde kann den Betrag acht Wochen lang zurückholen.'}>
          <div><Segmented value={scheme} onChange={setScheme} items={[{ value: 'CORE', label: 'Basislastschrift' }, { value: 'B2B', label: 'Firmenlastschrift' }]} /></div>
        </Field>
        <Switch checked={once} onChange={setOnce} label="Nur für eine Lastschrift" />
      </Form>
    </Sheet>
  )
}
