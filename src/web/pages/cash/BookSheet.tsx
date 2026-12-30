import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { startOfMonth, today } from '~/core/dates.ts'
import { api, type ApiError } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Button, Callout, CostInput, DateInput, Dialog, Field, Fields, Form, MoneyInput, Segmented, Select, Sheet, Switch, Table, TaxKeyInput, TextInput } from '../../kit/index.ts'
import type { Book, Template } from './shared.ts'

export function BookSheet({ book, onClose, onCreated }: { book: Book | null; onClose: () => void; onCreated?: (id: number) => void }) {
  const client = useClient()
  const accountant = useCan('rewe:read')
  const [form, setForm] = useState(() => ({ name: book?.name ?? 'Ladenkasse', account: book?.account ?? '', start: (book?.start ?? startOfMonth(today())) as string | null, opening: book?.opening ?? null as number | null, kind: book?.kind ?? ('drawer' as Book['kind']), transfer: book?.transfer ?? ('day' as Book['transfer']), cardAccount: book?.cardAccount ?? null, costCenter: book?.costCenter ?? null, active: book ? Boolean(book.active) : true }))
  const [error, setError] = useState<ApiError | null>(null)
  const suggestions = api.cash.suggest.use(form.start && !book ? { clientId: client.id, date: form.start } : false).data ?? []
  const choice = suggestions.find((s) => s.nr === form.account) ?? suggestions[0]
  const opening = form.opening ?? Math.max(0, choice?.balance ?? 0)
  const save = api.cash.saveBook.useMutation({ success: 'Gespeichert', onSuccess: (id) => (onCreated?.(id), onClose()), onError: (e) => (setError(e), Boolean(e.field)) })
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const problem = (field: string) => error?.field === field && error.message
  const fixed = Boolean(book?.used)
  return (
    <Sheet open title={book ? 'Einstellungen der Kasse' : 'Kasse einrichten'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="book" busy={save.isPending}>Speichern</Button></>}>
      <Form id="book" className="grid gap-5" onSubmit={() => form.start && save.mutate({ clientId: client.id, id: book?.id, book: { ...form, start: form.start, account: book ? form.account : (choice?.nr ?? ''), opening: book ? form.opening ?? 0 : opening } })}>
        <Field label="Name"><TextInput autoFocus={!book} value={form.name} onChange={(name) => set({ name })} /></Field>
        <div className="grid gap-1.5">
          <div><Segmented value={form.kind} onChange={(kind) => set({ kind })} items={[{ value: 'drawer', label: 'Offene Ladenkasse' }, { value: 'till', label: 'Registrierkasse' }]} /></div>
          <p className="text-muted text-sm">{form.kind === 'drawer' ? 'Geldschublade ohne elektronische Kasse. Die Tageseinnahme ergibt sich aus der täglichen Zählung.' : 'Die Kasse druckt am Abend einen Z-Bericht. Er kommt getippt oder als Datei hierher.'}</p>
        </div>
        <Fields>
          <Field label="Kassenbuch beginnt am" error={problem('start')}><DateInput disabled={fixed} value={form.start} onChange={(start) => set({ start })} /></Field>
          <Field label="Bargeld an diesem Morgen" error={problem('opening')} hint={!book && choice ? 'Vorschlag aus der Buchführung' : undefined}><MoneyInput disabled={fixed} value={book ? form.opening : opening} onChange={(v) => set({ opening: v ?? 0 })} /></Field>
          <Field label="Kassenkonto" error={problem('account')}>{book ? <TextInput disabled value={form.account} onChange={() => undefined} /> : <Select value={choice?.nr} options={suggestions.map((s) => ({ value: s.nr, label: `${s.nr} ${s.name}` }))} onChange={(account) => set({ account, opening: null })} />}</Field>
          <Field label="In die Buchführung"><Select value={form.transfer} options={{ day: 'mit jedem Tagesabschluss', month: 'am Ende des Monats' }} onChange={(transfer) => set({ transfer })} /></Field>
          {accountant && <><Field label="Konto für Kartenzahlungen" error={problem('cardAccount')} hint="Leer: ein eigenes Verrechnungskonto wird angelegt."><AccountInput only="ledger" value={form.cardAccount} onChange={(v) => set({ cardAccount: v || null })} /></Field>
            <Field label="Kostenstelle"><CostInput dimension={1} value={form.costCenter} onChange={(v) => set({ costCenter: v || null })} /></Field></>}
        </Fields>
        {!book && !suggestions.length && <Callout tone="warn" title="Kein freies Kassenkonto">Legen Sie im Kontenplan ein weiteres Kassenkonto an.</Callout>}
        {book && <Switch label="In Benutzung" hint="Eine stillgelegte Kasse nimmt keine Einträge mehr an. Ihr Kassenbuch bleibt." checked={form.active} onChange={(active) => set({ active })} />}
      </Form>
    </Sheet>
  )
}

/** The buttons in the entry form: what the client sees instead of accounts. */
export function TemplatesDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { data } = api.cash.templates.use({ clientId: client.id })
  const [open, setOpen] = useState<Template | 'new' | null>(null)
  if (open) return <TemplateForm template={open === 'new' ? null : open} onClose={() => setOpen(null)} />
  return (
    <Dialog open size="lg" title="Vorlagen" hint="Die Knöpfe beim Eintragen. Wer sie drückt, muss kein Konto kennen." onClose={onClose} footer={<><Button icon={Plus} onClick={() => setOpen('new')}>Neue Vorlage</Button><Button look="primary" onClick={onClose}>Fertig</Button></>}>
      <Table rows={data} rowKey={(t) => t.id} onRow={setOpen} height={460} columns={[
        { key: 'direction', label: 'Art', width: 110, render: (t) => (t.direction === 'in' ? 'Einnahme' : 'Ausgabe') }, { key: 'name', label: 'Name' }, { key: 'account', label: 'Konto', render: (t) => (t.account ? <>{t.account} <span className="text-muted">{t.accountName}</span></> : <span className="text-muted">ordnet die Kanzlei zu</span>) }, { key: 'taxKey', label: 'Schlüssel', width: 100, wide: true },
      ]} />
    </Dialog>
  )
}

function TemplateForm({ template, onClose }: { template: Template | null; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({ name: template?.name ?? '', direction: template?.direction ?? ('out' as Template['direction']), account: template?.account ?? null, taxKey: template?.taxKey ?? null, costCenter: template?.costCenter ?? null })
  const save = api.cash.saveTemplate.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.cash.removeTemplate.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  return (
    <Dialog open title={template?.name ?? 'Neue Vorlage'} onClose={onClose} footer={<>{template && <Button look="danger" icon={Trash2} aria-label="Vorlage löschen" className="mr-auto" onClick={() => remove.mutate({ clientId: client.id, id: template.id })} />}<Button onClick={onClose}>Zurück</Button><Button look="primary" type="submit" form="template" busy={save.isPending}>Speichern</Button></>}>
      <Form id="template" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, id: template?.id, template: form })}>
        <div><Segmented value={form.direction} onChange={(direction) => set({ direction })} items={[{ value: 'in', label: 'Einnahme' }, { value: 'out', label: 'Ausgabe' }]} /></div>
        <Fields>
          <Field label="Name"><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Konto"><AccountInput value={form.account} onChange={(v) => set({ account: v || null })} /></Field>
          <Field label="Steuerschlüssel" hint="Leer, wenn das Konto die Steuer schon kennt."><TaxKeyInput value={form.taxKey} onChange={(v) => set({ taxKey: v || null })} /></Field>
          <Field label="Kostenstelle"><CostInput dimension={1} value={form.costCenter} onChange={(v) => set({ costCenter: v || null })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
