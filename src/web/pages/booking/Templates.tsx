import { useMemo, useState } from 'react'
import { LayoutTemplate, Plus } from 'lucide-react'
import { api } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, Card, type Column, confirm, Empty, Field, Fields, Form, Page, Segmented, Sheet, Table, TextInput } from '../../kit/index.ts'
import type { Template } from './line.ts'
import { alt } from './OptionsDialog.tsx'
import { AccountName, Turnover, useAccountNames } from './shared.tsx'
import { type LineDraft, readDraft, TemplateFields, writeDraft } from './TemplateFields.tsx'

export default function Templates() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const names = useAccountNames()
  const [form, setForm] = useState<Template | 'new' | null>(null)
  const list = api.booking.templates.use({ clientId: client.id })
  const { data: frame } = api.ledger.clientChart.use({ clientId: client.id })
  const chart = frame?.own ? `„${frame.own.name}“` : client.chart === 'skr03' ? 'SKR03' : 'SKR04'
  const columns = useMemo<Column<Template>[]>(
    () => [
      { key: 'name', label: 'Vorlage', className: 'font-medium', render: (t) => <span className="block py-1">{t.name}</span> },
      { key: 'code', label: 'Kürzel', width: 90 },
      { key: 'amount', label: 'Umsatz', type: 'money', width: 130, value: (t) => t.entry.amount, render: (t) => (t.entry.amount ? <Turnover amount={t.entry.amount} side={t.entry.side ?? 'S'} /> : <span className="text-faint">{t.entry.side}</span>) },
      { key: 'account', label: 'Konto', wide: true, value: (t) => t.entry.account, render: (t) => t.entry.account && <AccountName nr={t.entry.account} name={names.get(t.entry.account)} /> },
      { key: 'contra', label: 'Gegenkonto', value: (t) => t.entry.contra, render: (t) => t.entry.contra && <AccountName nr={t.entry.contra} name={names.get(t.entry.contra)} /> },
      { key: 'taxKey', label: 'Schl.', width: 60, wide: true, value: (t) => t.entry.taxKey },
      { key: 'text', label: 'Buchungstext', wide: true, value: (t) => t.entry.text },
      { key: 'scope', label: 'Gilt für', width: 170, value: (t) => (t.clientId === null ? 1 : 0), render: (t) => <span className="text-muted">{t.clientId === null ? `alle mit ${chart}` : 'diesen Mandanten'}</span> },
    ],
    [names, chart],
  )
  return (
    <Page title="Vorlagen" hint={`Füllen beim Buchen die Zeile, aufgerufen mit ${alt} V oder ihrem Kürzel`} actions={mayWrite && <Button look="primary" icon={Plus} onClick={() => setForm('new')}>Neue Vorlage</Button>}>
      <Card flush className="overflow-hidden">
        <Table rows={list.data} columns={columns} rowKey={(t) => t.id} onRow={mayWrite ? setForm : undefined}
          empty={<Empty icon={LayoutTemplate} title="Noch keine Vorlagen" action={mayWrite && <Button look="primary" onClick={() => setForm('new')}>Erste Vorlage</Button>}>Für Buchungen, die oft vorkommen, aber nicht regelmäßig: Porto, Bewirtung, Bankgebühren.</Empty>} />
      </Card>
      {form && <TemplateForm template={form === 'new' ? null : form} chart={chart} onClose={() => setForm(null)} />}
    </Page>
  )
}

function TemplateForm({ template, chart, onClose }: { template: Template | null; chart: string; onClose: () => void }) {
  const client = useClient()
  const me = useMe()
  const [name, setName] = useState(template?.name ?? '')
  const [code, setCode] = useState(template?.code ?? '')
  const [firmWide, setFirmWide] = useState(template ? template.clientId === null : false)
  const [line, setLine] = useState<LineDraft>(() => readDraft(template?.entry ?? {}))
  const [error, setError] = useState('')
  const staff = me.kind === 'staff'
  const mayChange = staff || template?.clientId !== null
  const save = api.booking.saveTemplate.useMutation({ success: 'Vorlage gespeichert', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const remove = api.booking.removeTemplate.useMutation({ success: 'Vorlage gelöscht', onSuccess: onClose })
  const submit = () => {
    setError('')
    save.mutate({ clientId: client.id, id: template?.id, name, code: code || null, firmWide, entry: { ...writeDraft(line), ...(line.amount && { amount: line.amount }), ...(line.account && { account: line.account }), ...(line.contra && { contra: line.contra }) } })
  }
  const askRemove = async () => {
    if (template && (await confirm({ title: `Vorlage „${template.name}“ löschen?`, text: template.clientId === null ? `Sie verschwindet bei allen Mandanten mit ${chart}.` : undefined, action: 'Löschen', danger: true }))) remove.mutate({ clientId: client.id, id: template.id })
  }
  return (
    <Sheet open size="lg" onClose={onClose} title={template?.name ?? 'Neue Vorlage'}
      footer={mayChange && <>{template && <Button look="danger" className="mr-auto" onClick={() => void askRemove()}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="template" busy={save.isPending} disabled={!name.trim()}>Speichern</Button></>}>
      <Form id="template" onSubmit={submit} className="grid gap-6">
        {error && <Callout tone="bad">{error}</Callout>}
        {!mayChange && <Callout tone="plain">Diese Vorlage gehört der Kanzlei und lässt sich hier nur ansehen.</Callout>}
        <Fields>
          <Field label="Name"><TextInput autoFocus={!template} maxLength={60} value={name} onChange={setName} /></Field>
          <Field label="Kürzel (kann leer bleiben)" hint="Beim Buchen als Buchungstext getippt, bringt es Text, Konten und Schlüssel."><TextInput maxLength={12} value={code} onChange={(v) => setCode(v.replace(/\s/g, ''))} /></Field>
        </Fields>
        <TemplateFields optional hint="{Monat}, {MM}, {Quartal} und {Jahr} werden beim Buchen ersetzt. Endet der Text mit …, tippen Sie dort weiter." value={line} onChange={(change) => setLine((l) => ({ ...l, ...change }))} />
        {staff && <Field label="Gilt für" hint={firmWide ? 'Kontonummern unterscheiden sich je Kontenrahmen, deshalb gilt sie nur bei gleichem Rahmen.' : undefined}><Segmented value={firmWide ? 'firm' : 'client'} onChange={(v) => setFirmWide(v === 'firm')} items={[{ value: 'client', label: 'Diesen Mandanten' }, { value: 'firm', label: `Alle mit ${chart}` }]} /></Field>}
      </Form>
    </Sheet>
  )
}
