import { ListFilter, Plus, Share2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import { formatCents } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { FirmRules, FirmRuleSheet } from './FirmRules.tsx'
import { AccountInput, Badge, Button, Card, confirm, CostInput, Empty, Field, Fields, Form, MoneyInput, SearchInput, Select, Sheet, Spacer, Switch, Table, TaxKeyInput, TextInput, Toolbar } from '../../kit/index.ts'

type Rule = Out<'bank', 'rules'>[number]
const directions = { in: 'nur Eingänge', out: 'nur Ausgänge' }

const condition = (r: Rule) => [r.name, r.text && `Text „${r.text}“`, r.iban && formatIban(r.iban), (r.minAmount !== null || r.maxAmount !== null) && `${r.minAmount !== null ? `ab ${formatCents(r.minAmount)} ` : ''}${r.maxAmount !== null ? `bis ${formatCents(r.maxAmount)}` : ''}`.trim()].filter(Boolean).join(', ')

/** Where a payment goes: rules written by people, and what OpenKanzlei learned from accepted bookings. */
export function RulesTab() {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const staff = useMe().kind === 'staff'
  const { data } = api.bank.rules.use({ clientId: client.id })
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState<Rule | 'new' | null>(null)
  const [sharing, setSharing] = useState<Rule | null>(null)
  const rows = useMemo(() => data?.filter((r) => `${condition(r)} ${r.account} ${r.accountName}`.toLowerCase().includes(search.trim().toLowerCase())), [data, search])
  return (
    <>
      <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Name, Text oder Konto" /><Spacer />{mayWrite && <Button icon={Plus} onClick={() => setOpen('new')}>Regel</Button>}</Toolbar>
      <Card flush className="overflow-hidden">
        <Table rows={rows} rowKey={(r) => r.id} onRow={mayWrite ? (r) => setOpen(r) : undefined} height="max(320px, calc(100dvh - 420px))" empty={<Empty icon={ListFilter} title={search ? 'Keine Regel passt zur Suche.' : 'Noch keine Regel'}>{search ? undefined : 'OpenKanzlei merkt sich, wohin Sie einen Umsatz buchen, und schlägt es beim nächsten Mal vor. Eigene Regeln gehen immer vor.'}</Empty>} columns={[
          { key: 'name', label: 'Wenn der Umsatz enthält', value: condition, render: (r) => <div className={`py-1 ${r.active ? '' : 'text-faint line-through'}`}>{condition(r)}</div> },
          { key: 'direction', label: '', width: 116, wide: true, sortable: false, render: (r) => <span className="text-muted">{r.direction ? directions[r.direction] : ''}</span> },
          { key: 'account', label: 'Dann buchen auf', render: (r) => <div className="py-1"><span className="font-medium">{r.account}</span> {r.accountName}</div> },
          { key: 'taxKey', label: 'Steuer', width: 72, wide: true },
          { key: 'bookingText', label: 'Text', wide: true },
          { key: 'source', label: '', width: 136, wide: true, sortable: false, render: (r) => (r.source === 'learned' ? <Badge>gelernt, {r.hits}-mal</Badge> : <Badge tone="accent">eigene Regel</Badge>) },
        ]} />
      </Card>
      <FirmRules search={search} />
      {open && <RuleSheet rule={open === 'new' ? null : open} onClose={() => setOpen(null)} onShare={staff && open !== 'new' ? () => (setOpen(null), setSharing(open)) : undefined} />}
      {sharing && <FirmRuleSheet from={sharing} onClose={() => setSharing(null)} />}
    </>
  )
}

function RuleSheet({ rule: r, onClose, onShare }: { rule: Rule | null; onClose: () => void; onShare?: () => void }) {
  const client = useClient()
  const [name, setName] = useState(r?.name ?? '')
  const [text, setText] = useState(r?.text ?? '')
  const [iban, setIban] = useState(r?.iban ?? '')
  const [direction, setDirection] = useState<'in' | 'out' | ''>(r?.direction ?? '')
  const [minAmount, setMin] = useState<number | null>(r?.minAmount ?? null)
  const [maxAmount, setMax] = useState<number | null>(r?.maxAmount ?? null)
  const [account, setAccount] = useState(r?.account ?? '')
  const [taxKey, setTaxKey] = useState(r?.taxKey ?? '')
  const [bookingText, setBookingText] = useState(r?.bookingText ?? '')
  const [cost1, setCost1] = useState(r?.cost1 ?? '')
  const [active, setActive] = useState(r?.active ?? true)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const save = api.bank.saveRule.useMutation({ success: 'Regel gespeichert.', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.bank.removeRule.useMutation({ success: 'Regel gelöscht.', onSuccess: onClose })
  // The name of a learned rule comes from the last payment; the rule itself goes by the IBAN.
  const learnedByIban = r?.source === 'learned' && Boolean(r.iban)
  return (
    <Sheet open onClose={onClose} title={r ? 'Regel' : 'Neue Regel'} hint={r?.source === 'learned' ? 'Gelernt aus Ihren Buchungen. Mit dem Speichern wird sie zur eigenen Regel.' : 'Alle ausgefüllten Merkmale müssen zutreffen.'}
      footer={<>{r && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Regel löschen?', text: 'Gebuchtes bleibt, wie es ist.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: r.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="rule" busy={save.isPending}>Speichern</Button></>}>
      <Form id="rule" className="grid gap-5" onSubmit={() => (setError(null), save.mutate({ clientId: client.id, id: r?.id, name: learnedByIban && name === r.name ? null : name, text, iban, direction: direction || null, minAmount, maxAmount, account, taxKey, bookingText, cost1, active }))}>
        <section className="grid gap-3.5">
          <h3 className="font-semibold">Wenn</h3>
          <Fields>
            <Field label="Name enthält" error={error?.field === 'name' && error.text}><TextInput value={name} onChange={setName} maxLength={70} placeholder="Stadtwerke" /></Field>
            <Field label="Text enthält"><TextInput value={text} onChange={setText} maxLength={100} placeholder="Abschlag Strom" /></Field>
            <Field label="IBAN"><TextInput value={iban} onChange={setIban} maxLength={42} /></Field>
            <Field label="Richtung"><Select value={direction} empty="Eingänge und Ausgänge" onChange={setDirection} options={directions} /></Field>
            <Field label="Betrag ab" error={error?.field === 'minAmount' && error.text}><MoneyInput value={minAmount} onChange={setMin} /></Field>
            <Field label="Betrag bis"><MoneyInput value={maxAmount} onChange={setMax} /></Field>
          </Fields>
        </section>
        <section className="grid gap-3.5">
          <h3 className="font-semibold">Dann</h3>
          <Fields>
            <Field label="Gegenkonto" error={error?.field === 'account' && error.text}><AccountInput value={account} onChange={setAccount} /></Field>
            <Field label="Steuer" error={error?.field === 'taxKey' && error.text}><TaxKeyInput value={taxKey} onChange={setTaxKey} /></Field>
            <Field label="Buchungstext" hint="Leer: Text vom Auszug"><TextInput value={bookingText} onChange={setBookingText} maxLength={60} /></Field>
            <Field label="Kostenstelle"><CostInput dimension={1} value={cost1} onChange={setCost1} /></Field>
          </Fields>
        </section>
        <Switch checked={active} onChange={setActive} label="Regel anwenden" />
        {onShare && <section className="grid gap-2 justify-items-start border-t border-line pt-4"><h3 className="font-semibold">Auch bei anderen Mandanten</h3><p className="text-muted">Machen Sie daraus eine Regel der Kanzlei. Diese hier bleibt und geht bei diesem Mandanten vor.</p><Button icon={Share2} onClick={onShare}>Für mehrere Mandanten übernehmen</Button></section>}
      </Form>
    </Sheet>
  )
}
