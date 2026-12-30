import { useState } from 'react'
import { Eye, FileDown, Mail, MoreHorizontal, Send, Trash2 } from 'lucide-react'
import { addMonths, formatDate, formatMonth, today } from '~/core/dates.ts'
import type { PackageItem } from '~/server/modules/reports/package.ts'
import type { ReportKind } from '~/server/modules/reports/print.ts'
import { api, documentUrl, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, Empty, Field, Form, Menu, Select, Spinner, Switch, Table, TextArea, TextInput } from '../../kit/index.ts'

type Run = Out<'reports', 'runs'>[number]
const choices: { kind: ReportKind; label: string; hint: string; proof?: boolean }[] = [
  { kind: 'bwa', label: 'BWA', hint: 'Monat und Jahr mit Anteilen', proof: true },
  { kind: 'bwaCompare', label: 'BWA mit Vorjahr', hint: 'Abweichungen in Euro und Prozent', proof: true },
  { kind: 'bwaMonths', label: 'BWA, Entwicklung', hint: 'alle Monate nebeneinander, Querformat' },
  { kind: 'bwaPlan', label: 'BWA mit Plan', hint: 'nur wenn es eine Planung gibt' },
  { kind: 'trial', label: 'Summen und Salden', hint: 'Sachkonten, Querformat' },
  { kind: 'openItems', label: 'Offene Posten', hint: 'Forderungen und Verbindlichkeiten' },
  { kind: 'ratios', label: 'Kennzahlen', hint: 'mit Formel und Vorjahr' },
  { kind: 'industry', label: 'Branchenvergleich', hint: 'nur wenn eine Vergleichsgruppe gewählt ist' },
  { kind: 'cashflow', label: 'Kapitalflussrechnung', hint: 'nach DRS 21, mit Bewegungsbilanz' },
  { kind: 'statement', label: 'Bilanz und GuV', hint: 'Zwischenabschluss zum Monatsende', proof: true },
  { kind: 'eur', label: 'Einnahmenüberschussrechnung', hint: 'Zeilen der Anlage EÜR', proof: true },
]

/** Reports of a month as one PDF: choose, comment, file, hand over. */
export function MonthlyPackage() {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.reports.packageSettings.use({ clientId: client.id })
  const templates = api.reports.templates.use({ clientId: client.id }).data ?? []
  const last = addMonths(`${today().slice(0, 7)}-01`, -1).slice(0, 7)
  const [picked, setPicked] = useState<string | null>(null)
  const month = picked && period.months.includes(picked) ? picked : (period.month ?? (period.months.includes(last) ? last : period.months.at(-1)!))
  const [comment, setComment] = useState('')
  const save = api.reports.savePackageSettings.useMutation()
  const create = api.reports.createPackage.useMutation({ success: (run) => `${run.title} ist abgelegt`, onSuccess: () => setComment('') })
  if (!data) return <Spinner />
  const same = (a: PackageItem, b: PackageItem) => a.kind === b.kind && a.options?.templateId === b.options?.templateId
  const all: (PackageItem & { label: string; hint: string; proof?: boolean })[] = [...choices.filter((c) => c.kind !== (client.profitMethod === 'euer' ? 'statement' : 'eur')), ...templates.map((t) => ({ kind: 'custom' as const, options: { templateId: t.id }, label: t.name, hint: 'eigener Bericht' }))]
  const store = (change: Partial<Pick<typeof data, 'items' | 'explain' | 'charts'>>) => {
    const items = change.items ?? data.items
    // Keep the order of the list, so that every package reads the same.
    save.mutate({ clientId: client.id, items: all.flatMap((c) => items.filter((i) => same(i, c))), explain: change.explain ?? data.explain, charts: change.charts ?? data.charts, mailTo: data.mailTo })
  }
  const request = { month, items: data.items, explain: data.explain, charts: data.charts, comment: comment || null }
  const preview = fileUrl(`reports/${client.id}/package?${new URLSearchParams({ month, items: JSON.stringify(data.items), explain: data.explain ? '1' : '0', charts: data.charts ? '1' : '0', comment })}`)
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
      {mayWrite && (
        <Card title="Neuer Monatsbericht">
          <div className="grid gap-4">
            <Field label="Monat" className="max-w-56"><Select value={month} onChange={setPicked} options={period.months.map((m) => ({ value: m, label: formatMonth(m) }))} /></Field>
            <div>
              <div className="text-sm font-medium text-muted mb-1">Inhalt</div>
              <div className="grid sm:grid-cols-2 gap-x-5">
                {all.map((c) => {
                  const chosen = data.items.find((i) => same(i, c))
                  return (
                    <div key={`${c.kind}${c.options?.templateId ?? ''}`} className="py-0.5">
                      <Checkbox checked={Boolean(chosen)} disabled={save.isPending} label={c.label} onChange={(on) => store({ items: on ? [...data.items, { kind: c.kind, options: c.kind === 'trial' ? { people: false } : c.options }] : data.items.filter((i) => !same(i, c)) })} />
                      <div className="pl-6 text-sm text-muted -mt-1">
                        {chosen && c.proof ? <Checkbox checked={Boolean(chosen.options?.proof)} disabled={save.isPending} label="mit Konten" onChange={(proof) => store({ items: data.items.map((i) => (same(i, c) ? { ...i, options: { ...i.options, proof } } : i)) })} /> : c.hint}
                      </div>
                    </div>
                  )
                })}
              </div>
              <p className="text-sm text-faint mt-2">Die Auswahl gilt auch für die nächsten Monate.</p>
            </div>
            <Switch checked={data.explain} onChange={(explain) => store({ explain })} label="Das Wichtigste in Worten" hint="Steht auf der ersten Seite, aus den Zahlen gebildet." />
            <Switch checked={data.charts} onChange={(charts) => store({ charts })} label="Das Jahr im Bild" hint="Umsatz, Ergebnis, Kosten und Geldbestand als Diagramme auf der ersten Seite." />
            <Field label="Anmerkung für den Mandanten"><TextArea value={comment} onChange={setComment} placeholder="Zum Beispiel, was im Monat besonders war" /></Field>
            <div className="flex flex-wrap gap-2">
              <Button look="primary" busy={create.isPending} disabled={data.items.length === 0} onClick={() => create.mutate({ clientId: client.id, ...request })}>Bericht erstellen und ablegen</Button>
              {data.items.length > 0 && <Button icon={Eye} href={preview}>Vorschau</Button>}
            </div>
          </div>
        </Card>
      )}
      <Runs />
    </div>
  )
}

/** Finished packages with what happened to them. */
export function Runs() {
  const client = useClient()
  const me = useMe()
  const mayWrite = useCan('rewe:write') && me.kind === 'staff'
  const { data } = api.reports.runs.use({ clientId: client.id })
  const [mailing, setMailing] = useState<Run | null>(null)
  const publish = api.reports.publishRun.useMutation({ success: 'Der Bericht steht im Portal, der Mandant hat eine Nachricht' })
  const remove = api.reports.removeRun.useMutation({ success: 'Bericht gelöscht' })
  return (
    <Card title="Fertige Berichte" flush className="overflow-hidden">
      <Table rows={data} rowKey={(r) => r.id} onRow={(r) => window.open(documentUrl(client.id, r.documentId), '_blank')}
        empty={<Empty title="Noch keine Berichte">{me.kind === 'staff' ? 'Ein Bericht fasst die Auswertungen eines Monats in einem PDF zusammen.' : 'Sobald Ihre Kanzlei einen Bericht bereitstellt, steht er hier.'}</Empty>}
        columns={[
          { key: 'month', label: 'Monat', render: (r) => <span className="font-medium">{formatMonth(r.month)}</span> },
          { key: 'createdAt', label: 'Erstellt', wide: true, render: (r) => formatDate(r.createdAt.slice(0, 10)) },
          { key: 'state', label: 'Stand', sortable: false, render: (r) => <span className="flex flex-wrap gap-1.5">{r.publishedAt && <Badge tone="good">im Portal</Badge>}{r.sentAt && <Badge tone="good">gesendet {formatDate(r.sentAt.slice(0, 10))}</Badge>}{!r.publishedAt && !r.sentAt && <Badge>abgelegt</Badge>}</span> },
          { key: 'actions', label: '', width: 48, render: (r) => (
            <Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label="Aktionen" {...p} />} items={[
              { label: 'Herunterladen', icon: FileDown, href: documentUrl(client.id, r.documentId, true) },
              mayWrite && !r.publishedAt && { label: 'Ins Portal stellen', icon: Send, onSelect: () => publish.mutate({ clientId: client.id, id: r.id }) },
              mayWrite && { label: 'Per E-Mail senden', icon: Mail, onSelect: () => setMailing(r) },
              mayWrite && !r.publishedAt && !r.sentAt && { label: 'Löschen', icon: Trash2, danger: true, onSelect: async () => (await confirm({ title: `${r.title} löschen?`, text: 'Das PDF verschwindet auch aus den Dokumenten.', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: r.id }) },
            ]} />
          ) },
        ]} />
      {mailing && <MailDialog run={mailing} onClose={() => setMailing(null)} />}
    </Card>
  )
}

function MailDialog({ run, onClose }: { run: Run; onClose: () => void }) {
  const client = useClient()
  const { data } = api.reports.packageSettings.use({ clientId: client.id })
  const [typed, setTyped] = useState<string | null>(null)
  const send = api.reports.mailRun.useMutation({ success: 'E-Mail gesendet', onSuccess: onClose })
  const to = typed ?? (data?.mailTo || data?.address || '')
  const submit = () => send.mutate({ clientId: client.id, id: run.id, to })
  return (
    <Dialog open onClose={onClose} title={`${run.title} senden`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="mail-run" busy={send.isPending} disabled={!data?.mailReady || !to}>Senden</Button></>}>
      <Form id="mail-run" onSubmit={submit} className="grid gap-4">
        {data && !data.mailReady && <Callout tone="warn" title="Es ist noch kein Postausgang eingerichtet">Die Zugangsdaten stehen unter Verwaltung, E-Mail. Bis dahin geht der Weg über das Portal oder den Download.</Callout>}
        <Field label="An"><TextInput type="email" value={to} onChange={setTyped} /></Field>
        <p className="text-muted">Das PDF hängt an der E-Mail an. E-Mails sind unterwegs nicht sicher verschlüsselt. Für vertrauliche Zahlen ist das Portal der bessere Weg.</p>
      </Form>
    </Dialog>
  )
}
