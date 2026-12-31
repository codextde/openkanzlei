import { Building2 } from 'lucide-react'
import { useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, Card, confirm, Empty, Field, Fields, Form, Select, Sheet, Spinner, Switch, Table, TaxKeyInput, TextInput } from '../../kit/index.ts'

type FirmRule = Out<'bank', 'firmRules'>[number]
type Own = Out<'bank', 'rules'>[number]
const directions = { in: 'nur Eingänge', out: 'nur Ausgänge' }
const condition = (r: FirmRule) => [r.text && `Text „${r.text}“`, r.iban && formatIban(r.iban), r.vatId && `USt-IdNr. ${r.vatId}`].filter(Boolean).join(', ')
const reach = (r: FirmRule) => (r.groupId === null ? 'alle Mandanten' : (r.group ?? 'eine Gruppe'))

/** Rules a person of the firm made for many clients; a client's own rule goes first. */
export function FirmRules({ search }: { search: string }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('bank:write')
  const { data } = api.bank.firmRules.use(staff ? { clientId: client.id } : false)
  const [open, setOpen] = useState<FirmRule | 'new' | null>(null)
  if (!staff) return null
  const rows = data?.filter((r) => `${condition(r)} ${r.account} ${r.accountName}`.toLowerCase().includes(search.trim().toLowerCase()))
  return (
    <>
      <Card flush title={`Regeln der Kanzlei, ${client.chart.toUpperCase()}`} actions={mayWrite && <Button size="sm" onClick={() => setOpen('new')}>Regel der Kanzlei</Button>}>
        <Table rows={rows} rowKey={(r) => r.id} onRow={mayWrite ? (r) => setOpen(r) : undefined} empty={<Empty icon={Building2} title={search ? 'Keine Regel der Kanzlei passt zur Suche.' : 'Noch keine Regel der Kanzlei'}>{search ? undefined : 'Sie gilt für alle Mandanten mit demselben Kontenrahmen oder für eine Gruppe. Die eigene Regel eines Mandanten geht vor.'}</Empty>} columns={[
          { key: 'text', label: 'Wenn der Umsatz enthält', value: condition, render: (r) => <div className={`py-1 ${r.active ? '' : 'text-faint line-through'}`}>{condition(r)}</div> },
          { key: 'direction', label: '', width: 116, wide: true, sortable: false, render: (r) => <span className="text-muted">{r.direction ? directions[r.direction] : ''}</span> },
          { key: 'account', label: 'Dann buchen auf', render: (r) => <div className="py-1"><span className="font-medium">{r.account}</span> {r.accountName ?? <span className="text-warn">fehlt bei diesem Mandanten</span>}</div> },
          { key: 'taxKey', label: 'Steuer', width: 72, wide: true },
          { key: 'group', label: 'Gilt für', width: 170, wide: true, value: reach, render: (r) => <Badge>{reach(r)}</Badge> },
        ]} />
      </Card>
      {open && <FirmRuleSheet rule={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  )
}

/** Makes or changes a rule of the firm; `from` is the rule of this client it starts with. */
export function FirmRuleSheet({ rule: r, from, onClose }: { rule?: FirmRule; from?: Own; onClose: () => void }) {
  const client = useClient()
  const { data: draft } = api.bank.firmRuleDraft.use(from?.iban ? { clientId: client.id, iban: from.iban } : false)
  if (from?.iban && !draft) return <Sheet open onClose={onClose} title="Regel der Kanzlei"><Spinner /></Sheet>
  // Without an IBAN the text on the statement is all there is to go by.
  const start = r ?? { iban: from?.iban ?? null, vatId: draft?.vatId ?? null, text: from ? (from.text ?? (from.iban ? null : from.name)) : null, direction: from?.direction ?? null, account: from?.account ?? '', taxKey: from?.taxKey ?? null, bookingText: null, groupId: null, active: true, mayChange: true, id: undefined }
  return <FirmRuleForm start={start} onClose={onClose} />
}

type Start = Pick<FirmRule, 'iban' | 'vatId' | 'text' | 'direction' | 'account' | 'taxKey' | 'bookingText' | 'groupId' | 'active' | 'mayChange'> & { id?: number }
function FirmRuleForm({ start, onClose }: { start: Start; onClose: () => void }) {
  const client = useClient()
  const { data: groups } = api.bank.firmRuleGroups.use({ clientId: client.id })
  const [f, setF] = useState({ iban: start.iban ?? '', vatId: start.vatId ?? '', text: start.text ?? '', direction: start.direction ?? ('' as 'in' | 'out' | ''), account: start.account, taxKey: start.taxKey ?? '', bookingText: start.bookingText ?? '', groupId: start.groupId, active: start.active })
  const set = (change: Partial<typeof f>) => setF({ ...f, ...change })
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const save = api.bank.saveFirmRule.useMutation({ success: 'Die Regel der Kanzlei gilt ab sofort.', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.bank.removeFirmRule.useMutation({ success: 'Regel gelöscht.', onSuccess: onClose })
  const wrong = (field: string) => error?.field === field && error.text
  const text = (key: 'iban' | 'vatId' | 'text' | 'bookingText', maxLength: number) => ({ value: f[key], disabled: !start.mayChange, maxLength, onChange: (value: string) => set({ [key]: value }) })
  const send = () => {
    setError(null)
    save.mutate({ clientId: client.id, id: start.id, iban: f.iban, vatId: f.vatId, text: f.text, direction: f.direction || null, account: f.account, taxKey: f.taxKey, bookingText: f.bookingText, groupId: f.groupId, active: f.active })
  }
  return (
    <Sheet open onClose={onClose} title={start.id ? 'Regel der Kanzlei' : 'Neue Regel der Kanzlei'} hint={`Gilt für Mandanten mit ${client.chart.toUpperCase()}. Deren eigene Regeln gehen vor.`}
      footer={<>{start.id && start.mayChange && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Regel für alle löschen?', text: 'Sie gilt dann bei keinem Mandanten mehr. Gebuchtes bleibt, wie es ist.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: start.id! })}>Löschen</Button>}<Button onClick={onClose}>{start.mayChange ? 'Abbrechen' : 'Schließen'}</Button>{start.mayChange && <Button look="primary" type="submit" form="firmRule" busy={save.isPending}>Speichern</Button>}</>}>
      <Form id="firmRule" className="grid gap-5" onSubmit={send}>
        {!start.mayChange && <Callout>Diese Regel gilt auch für Mandanten, für die Ihnen das Recht an der Bank fehlt. Ändern kann sie, wer bei allen davon buchen darf.</Callout>}
        {start.mayChange && (f.text.trim() || f.bookingText.trim()) && <Callout tone="warn">Diese Texte stehen danach auch bei anderen Mandanten. Teilen Sie nur Namen von Geschäften und Lieferanten, nie von Kunden, Baustellen oder Beschäftigten.</Callout>}
        <section className="grid gap-3.5">
          <h3 className="font-semibold">Wenn</h3>
          <Fields>
            <Field label="IBAN" error={wrong('iban')}><TextInput {...text('iban', 42)} /></Field>
            <Field label="Text oder Name enthält" error={wrong('text')}><TextInput {...text('text', 60)} /></Field>
            <Field label="Richtung"><Select value={f.direction} disabled={!start.mayChange} empty="Eingänge und Ausgänge" onChange={(direction) => set({ direction })} options={directions} /></Field>
            <Field label="USt-IdNr. des Lieferanten" hint="Für seine Rechnungen unter Belege" error={wrong('vatId')}><TextInput {...text('vatId', 20)} /></Field>
          </Fields>
        </section>
        <section className="grid gap-3.5">
          <h3 className="font-semibold">Dann</h3>
          <Fields>
            <Field label="Gegenkonto" error={wrong('account')}><AccountInput value={f.account} disabled={!start.mayChange} onChange={(account) => set({ account })} /></Field>
            <Field label="Steuer" error={wrong('taxKey')}><TaxKeyInput value={f.taxKey} onChange={(taxKey) => set({ taxKey })} /></Field>
            <Field label="Buchungstext" hint="Leer: Text vom Auszug" error={wrong('bookingText')}><TextInput {...text('bookingText', 60)} /></Field>
          </Fields>
        </section>
        <Field label="Gilt für" error={wrong('groupId')} hint="Gruppen von Mandanten legen Sie in der Verwaltung an."><Select value={f.groupId === null ? '' : String(f.groupId)} disabled={!start.mayChange} onChange={(id) => set({ groupId: id ? Number(id) : null })} options={[{ value: '', label: `Alle Mandanten mit ${client.chart.toUpperCase()}` }, ...(groups ?? []).map((g) => ({ value: String(g.id), label: `Gruppe ${g.name}` })), ...(start.groupId !== null && groups && !groups.some((g) => g.id === start.groupId) ? [{ value: String(start.groupId), label: 'Eine Gruppe' }] : [])]} /></Field>
        <Switch checked={f.active} onChange={(active) => set({ active })} label="Regel anwenden" />
      </Form>
    </Sheet>
  )
}
