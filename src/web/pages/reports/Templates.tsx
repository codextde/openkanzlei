import { useState } from 'react'
import { ArrowLeft, MoreHorizontal, Pencil, Plus, TableProperties, Trash2 } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import type { CustomDefinition, CustomTable } from '~/core/reports/custom.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, type Column, confirm, Empty, Menu, Output, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { percentText, reportUrl } from './parts.tsx'
import { TemplateEditor } from './TemplateEditor.tsx'

type Template = Out<'reports', 'templates'>[number]

/** Reports people put together themselves: list, result, editor. */
export function Templates() {
  const client = useClient()
  const me = useMe()
  const mayWrite = useCan('rewe:write') && me.kind === 'staff'
  const { data } = api.reports.templates.use({ clientId: client.id })
  const [open, setOpen] = useState<number | null>(null)
  const [editing, setEditing] = useState<Template | 'new' | null>(null)
  if (!data) return <Spinner />
  if (editing) return <TemplateEditor template={editing === 'new' ? null : editing} onClose={(id) => (setEditing(null), setOpen(id ?? open))} />
  const template = data.find((t) => t.id === open)
  if (template) return <Result template={template} mayWrite={mayWrite} onBack={() => setOpen(null)} onEdit={() => setEditing(template)} />
  return (
    <>
      {mayWrite && data.length > 0 && <Toolbar><Spacer /><Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Neuer Bericht</Button></Toolbar>}
      <Card flush className="overflow-hidden">
        <Table rows={data} rowKey={(t) => t.id} onRow={(t) => setOpen(t.id)}
          empty={<Empty icon={TableProperties} title="Eigene Berichte" action={mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Neuer Bericht</Button>}>Wählen Sie Konten für die Zeilen und Zeiträume für die Spalten. Der Bericht rechnet sich dann jeden Monat selbst.</Empty>}
          columns={[
            { key: 'name', label: 'Bericht', className: 'font-medium' },
            { key: 'scope', label: 'Gilt für', render: (t) => (t.clientId === null ? <Badge tone="accent">alle Mandanten mit {t.chart.toUpperCase()}</Badge> : 'diesen Mandanten') },
            { key: 'updatedAt', label: 'Geändert', wide: true, render: (t) => formatDate(t.updatedAt.slice(0, 10)) },
          ]} />
      </Card>
    </>
  )
}

function Result({ template, mayWrite, onBack, onEdit }: { template: Template; mayWrite: boolean; onBack: () => void; onEdit: () => void }) {
  const client = useClient()
  const period = usePeriod()
  const [proof, setProof] = useState(false)
  const remove = api.reports.removeTemplate.useMutation({ success: 'Bericht gelöscht', onSuccess: onBack })
  const params = { templateId: template.id, month: period.month, proof }
  return (
    <>
      <Toolbar>
        <Button icon={ArrowLeft} onClick={onBack}>Alle Berichte</Button>
        <h2 className="text-lg font-semibold ml-2">{template.name}</h2>
        <Spacer />
        <Checkbox label="Konten zeigen" checked={proof} onChange={setProof} />
        <Output files={[{ label: 'PDF', href: reportUrl(client.id, period.year.id, 'custom', params) }, { label: 'Excel', href: reportUrl(client.id, period.year.id, 'custom', { ...params, format: 'xlsx' }) }]} />
        {mayWrite && (
          <Menu trigger={(p) => <Button icon={MoreHorizontal} aria-label="Weitere Aktionen" {...p} />} items={[
            { label: 'Bearbeiten', icon: Pencil, onSelect: onEdit },
            { label: 'Löschen', icon: Trash2, danger: true, onSelect: async () => (await confirm({ title: `„${template.name}“ löschen?`, text: template.clientId === null ? 'Der Bericht gilt für alle Mandanten mit diesem Kontenrahmen.' : undefined, action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: template.id }) },
          ]} />
        )}
      </Toolbar>
      <Preview definition={template.definition} proof={proof} />
    </>
  )
}

type Line = CustomTable['rows'][number] & { key: string; account?: boolean }
/** The report with the figures of the chosen month. */
export function Preview({ definition, proof }: { definition: CustomDefinition; proof?: boolean }) {
  const client = useClient()
  const period = usePeriod()
  const { data, error } = api.reports.preview.use({ clientId: client.id, fiscalYearId: period.year.id, month: period.month, definition })
  if (error) return <Card><Empty title="Der Bericht lässt sich noch nicht rechnen">{error.message}</Empty></Card>
  if (!data) return <Spinner />
  const rows = data.rows.flatMap((r): Line[] => [{ ...r, key: r.id }, ...(proof ? r.accounts.map((a) => ({ id: a.nr, key: `${r.id}/${a.nr}`, kind: r.kind, label: `${a.nr} ${a.name}`, values: a.values, accounts: [], account: true })) : [])])
  const dense = data.columns.length > 7
  const columns: Column<Line>[] = [
    { key: 'label', label: period.month ? formatMonth(period.month) : 'Bezeichnung', sortable: false, render: (r) => <span className={r.account ? 'pl-4' : ''}>{r.label}</span> },
    ...data.columns.map((c, i): Column<Line> => ({
      key: String(i), label: c.label, type: 'money', sortable: false, className: dense ? 'text-sm px-1.5!' : undefined,
      render: (r) => {
        const v = r.values[i]
        if (v === null || v === undefined) return null
        if (c.unit === 'percent' || r.kind === 'percent') return `${percentText(v)} %`
        return dense ? Math.round(v / 100).toLocaleString('de-DE') : formatCents(v)
      },
    })),
  ]
  return <Card flush className="overflow-hidden"><Table rows={rows} columns={columns} rowKey={(r) => r.key} rowClass={(r) => (r.account ? 'text-sm text-muted' : r.kind === 'sum' || r.kind === 'heading' ? 'font-semibold' : undefined)} /></Card>
}
