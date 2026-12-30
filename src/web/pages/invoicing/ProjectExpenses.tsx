import { useState } from 'react'
import { Paperclip, Plus, Receipt, Trash2 } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { api, documentUrl, upload } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Card, confirm, DateInput, Dialog, DropZone, Empty, Field, Fields, Form, MoneyInput, Select, Spacer, Switch, Table, TextInput, toast, Toolbar } from '../../kit/index.ts'
import { BilledBadge, type Project, type ProjectExpense, ProjectInput } from './projectParts.tsx'

/** What was paid for a project and goes on to the customer. */
export function ProjectExpenses({ projects }: { projects: Project[] }) {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('auftrag:write')
  const [open, setOpen] = useState<ProjectExpense | 'new' | null>(null)
  const { data } = api.invoicing.projectExpenses.use({ clientId: client.id, from: period.from, to: period.to })
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Neue Auslage</Button>
  return (
    <>
      {data?.length !== 0 && <Toolbar><span className="text-muted">{period.label}</span><Spacer />{add}</Toolbar>}
      <Card flush>
        <Table rows={data} rowKey={(e) => e.id} height="calc(100dvh - 280px)" onRow={mayWrite ? (e) => (e.docId ? toast(e.invoice ? `Steht auf der Rechnung ${e.invoice}.` : 'Steht schon auf einem Rechnungsentwurf.') : setOpen(e)) : undefined}
          empty={<Empty icon={Receipt} title={`Keine Auslagen in ${period.label}`} action={add}>Fahrkarten, Material oder Porto für ein Projekt. Der Beleg geht zugleich in den Eingang der Belege.</Empty>} columns={[
            { key: 'date', label: 'Tag', type: 'date', width: 110 }, { key: 'text', label: 'Wofür', render: (e) => <>{e.text}<span className="block md:hidden text-sm text-muted">{e.project}</span></> }, { key: 'project', label: 'Projekt', wide: true }, { key: 'customer', label: 'Kunde', wide: true },
            { key: 'documentId', label: 'Beleg', width: 80, wide: true, sortable: false, render: (e) => e.documentId && <a href={documentUrl(client.id, e.documentId)} target="_blank" rel="noreferrer" className="inline-flex text-accent" aria-label="Beleg ansehen"><Paperclip size={16} /></a> },
            { key: 'invoice', label: 'Rechnung', width: 130, wide: true, render: (e) => <BilledBadge row={e} /> }, { key: 'amount', label: 'Betrag', type: 'money', width: 110, total: true },
          ]} />
      </Card>
      {open && <ExpenseDialog expense={open === 'new' ? null : open} projects={projects} onClose={() => setOpen(null)} />}
    </>
  )
}

function ExpenseDialog({ expense, projects, onClose }: { expense: ProjectExpense | null; projects: Project[]; onClose: () => void }) {
  const client = useClient()
  const choice = projects.filter((p) => !p.closed || p.id === expense?.projectId)
  const settings = api.invoicing.settings.use({ clientId: client.id }).data
  const [form, setForm] = useState({
    date: expense?.date ?? today(), projectId: expense?.projectId ?? (choice.length === 1 ? choice[0]!.id : null), text: expense?.text ?? '', amount: expense?.amount ?? null, vatRate: expense?.vatRate ?? 19, billable: expense ? Boolean(expense.billable) : true, documentId: expense?.documentId ?? null,
  })
  const [file, setFile] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.invoicing.saveProjectExpense.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.invoicing.removeProjectExpense.useMutation({ success: 'Auslage gelöscht', onSuccess: onClose })
  const attach = async (f: File) => {
    setBusy(true)
    try {
      const { id } = await upload<{ id: number }>(`/invoicing/${client.id}/receipt`, [f])
      set({ documentId: id })
      setFile(f.name)
    } catch (e) {
      setError(e as Error)
    } finally {
      setBusy(false)
    }
  }
  const at = (field: string) => error?.field === field && error.message
  return (
    <Dialog open title={expense ? 'Auslage ändern' : 'Neue Auslage'} onClose={onClose} footer={<>
      {expense && <Button look="danger" icon={Trash2} aria-label="Auslage löschen" className="mr-auto" onClick={async () => { if (await confirm({ title: 'Auslage löschen?', text: 'Der Beleg bleibt bei den Belegen.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: expense.id }) }} />}
      <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="project-expense" busy={save.isPending} disabled={!form.projectId || !form.amount || !form.text.trim()}>Speichern</Button>
    </>}>
      <Form id="project-expense" className="grid gap-4" onSubmit={() => form.projectId && form.amount && save.mutate({ clientId: client.id, id: expense?.id, ...form, projectId: form.projectId, amount: form.amount, workerId: expense?.workerId ?? null })}>
        <DropZone compact multiple={false} accept="image/jpeg,image/png,application/pdf" busy={busy} onFiles={([f]) => f && void attach(f)}>{file ?? (form.documentId ? 'Beleg liegt vor, anderen wählen' : 'Beleg wählen oder hierher ziehen')}</DropZone>
        <Fields>
          <Field label="Projekt" error={at('projectId')}><ProjectInput value={form.projectId} projects={choice} onChange={(projectId) => set({ projectId })} /></Field>
          <Field label="Tag"><DateInput value={form.date} onChange={(date) => date && set({ date })} /></Field>
        </Fields>
        <Field label="Wofür" error={at('text')}><TextInput autoFocus={!expense} placeholder="Bahnfahrt Stuttgart" value={form.text} onChange={(text) => set({ text })} /></Field>
        <Fields>
          <Field label={`Betrag ${settings?.grossPrices ? 'brutto' : 'netto'}`} error={at('amount')} hint="Ohne die Vorsteuer, die Sie zurückbekommen."><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Umsatzsteuer auf der Rechnung" hint="Auslagen teilen den Satz Ihrer Leistung, auch wenn auf dem Beleg ein anderer steht."><Select value={form.vatRate} options={[19, 7, 0].map((r) => ({ value: r, label: `${r} %` }))} onChange={(vatRate) => set({ vatRate })} /></Field>
        </Fields>
        <Switch label="Kommt auf die Rechnung" checked={form.billable} onChange={(billable) => set({ billable })} />
        {error && !['projectId', 'text', 'amount'].includes(error.field ?? '') && <p className="text-bad">{error.message}</p>}
      </Form>
    </Dialog>
  )
}
