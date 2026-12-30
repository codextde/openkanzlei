import { type ReactNode, useState } from 'react'
import { FileText } from 'lucide-react'
import { addMonths, formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Checkbox, DateInput, Dialog, Facts, Field, Fields, Form, Select, Spinner, TextArea, TextInput } from '../../kit/index.ts'
import { file } from './parts.tsx'

type Statement = Out<'payroll', 'debtorStatement'>
type Row = Out<'payroll', 'debtorStatements'>[number]

/** The answer to a garnishment (§ 840 ZPO): state in the list of claims, and the dialog behind it. */
export function useDebtorStatements(employeeId: number) {
  const client = useClient()
  const rows = api.payroll.debtorStatements.use({ clientId: client.id, employeeId }).data
  const [open, setOpen] = useState<number | null>(null)
  return {
    column: {
      key: 'answer', label: 'Erklärung § 840 ZPO', width: 190,
      render: (claim: { id: number }): ReactNode => {
        const row = rows?.find((r) => r.claimId === claim.id)
        return row && <Button size="sm" look="quiet" onClick={() => setOpen(row.claimId)}><State row={row} /></Button>
      },
    },
    dialog: open !== null && <StatementDialog claimId={open} onClose={() => setOpen(null)} />,
  }
}

function State({ row: r }: { row: Row }) {
  if (r.state === 'sent') return <Badge tone="good">{`verschickt ${formatDate(r.sentAt)}`}</Badge>
  if (r.state === 'waived') return <Badge>nicht verlangt</Badge>
  // Garnishments taken over from another program were answered long ago.
  if (r.due < addMonths(today(), -3)) return <Badge>nicht vermerkt</Badge>
  return <Badge tone={r.due < today() ? 'bad' : 'warn'}>{r.due < today() ? `überfällig seit ${formatDate(r.due)}` : `bis ${formatDate(r.due)}`}</Badge>
}

function StatementDialog({ claimId, onClose }: { claimId: number; onClose: () => void }) {
  const client = useClient()
  const [month, setMonth] = useState<string | null>(null)
  const { data } = api.payroll.debtorStatement.use({ clientId: client.id, claimId, month })
  if (!data) return <Dialog open onClose={onClose} title="Drittschuldnererklärung"><Spinner /></Dialog>
  return <StatementForm key={claimId} s={data} onMonth={setMonth} onClose={onClose} />
}

function StatementForm({ s, onMonth, onClose }: { s: Statement; onMonth: (month: string) => void; onClose: () => void }) {
  const client = useClient()
  const may = useCan('lohn:write')
  const [v, setV] = useState(s.data)
  const [sending, setSending] = useState<string | null>(null)
  const key = { clientId: client.id, claimId: s.claimId }
  const save = api.payroll.saveDebtorStatement.useMutation({ success: 'Gespeichert' })
  const send = api.payroll.sendDebtorStatement.useMutation({ success: 'Als verschickt vermerkt', onSuccess: onClose })
  const waive = api.payroll.waiveDebtorStatement.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const reopen = api.payroll.reopenDebtorStatement.useMutation({ success: 'Wieder offen' })
  const locked = !may || s.state !== 'open'
  const address = (patch: Partial<Statement['data']['address']>) => setV({ ...v, address: { ...v.address, ...patch } })
  const f = s.figures
  const start = f?.month ?? s.data.month
  const months = [...new Set([s.data.month, start, ...[0, 1, 2].map((n) => addMonths(`${s.data.month}-01`, n).slice(0, 7))])].sort()
  const pdf = file(client.id, `debtor/${s.claimId}`)
  const rank = (list: NonNullable<Statement['figures']>['earlier']) => list.map((c) => `${c.creditor}, zugestellt ${formatDate(c.served)}, ${c.open === null ? 'laufend' : `offen ${formatEuro(c.open)}`}`).join('; ')
  return (
    <Dialog open onClose={onClose} title="Drittschuldnererklärung" size="lg" footer={
      s.state === 'open'
        ? <>
            {may && <Button look="quiet" busy={waive.isPending} onClick={() => waive.mutate({ ...key, waived: true })}>Nicht verlangt</Button>}
            {may && <Button type="submit" form="debtor" busy={save.isPending}>Speichern</Button>}
            <Button icon={FileText} disabled={s.gaps.length > 0} href={s.gaps.length ? undefined : pdf}>PDF</Button>
            {may && <Button look="primary" disabled={s.gaps.length > 0} onClick={() => setSending(today())}>Verschickt</Button>}
          </>
        : <>
            {may && s.state === 'waived' && <Button onClick={() => waive.mutate({ ...key, waived: false })}>Doch verlangt</Button>}
            {may && s.state === 'sent' && <Button busy={reopen.isPending} onClick={() => reopen.mutate(key)}>Neu erstellen</Button>}
            {s.state === 'sent' && <Button icon={FileText} href={pdf}>Verschicktes PDF</Button>}
          </>
    }>
      <Form id="debtor" onSubmit={() => save.mutate({ ...key, data: { ...v, month: start } })} className="flex flex-col gap-4">
        <p className="text-muted">{`${s.name}, Gläubiger ${s.creditor}, zugestellt am ${formatDate(s.served)}. Verlangt der Gläubiger die Erklärung im Beschluss, muss sie binnen zwei Wochen nach der Zustellung abgegeben sein, also bis ${formatDate(s.due)}. Für eine verspätete oder falsche Auskunft haftet der Arbeitgeber.`}</p>
        {s.state === 'sent' && <p><Badge tone="good">{`verschickt am ${formatDate(s.sentAt)}`}</Badge></p>}
        {f && (
          <Facts items={[
            [`Pfändbares Netto ${formatMonth(f.month)}`, formatEuro(f.net)], ['Davon pfändbar', formatEuro(f.limit)], ['An frühere Gläubiger', formatEuro(f.before)], ['An diesen Gläubiger', formatEuro(f.amount)], ['Offene Forderung', f.open === null ? 'laufend' : formatEuro(f.open)],
            ['Voraussichtlich bezahlt', f.end ? formatMonth(f.end) : f.open === null ? 'kein Ende' : 'bei diesem Entgelt nicht'], ['Frühere Pfändungen', f.earlier.length ? rank(f.earlier) : 'keine'], ['Abtretungen, Insolvenz', f.assignments.length ? rank(f.assignments) : 'keine'],
          ]} />
        )}
        <Fields>
          <Field label="Empfänger" hint="Gläubiger oder sein Vertreter laut Beschluss"><TextInput value={v.address.name} disabled={locked} onChange={(name) => address({ name })} /></Field><Field label="Zusatz"><TextInput value={v.address.contact} disabled={locked} onChange={(contact) => address({ contact })} /></Field>
          <Field label="Straße und Hausnummer"><TextInput value={v.address.street} disabled={locked} onChange={(street) => address({ street })} /></Field>
          <Field label="Postleitzahl und Ort"><div className="grid grid-cols-[90px_1fr] gap-2"><TextInput value={v.address.zip} disabled={locked} onChange={(zip) => address({ zip })} aria-label="Postleitzahl" /><TextInput value={v.address.city} disabled={locked} onChange={(city) => address({ city })} aria-label="Ort" /></div></Field>
          {f && <Field label="Berechnung für"><Select value={start} disabled={locked} onChange={onMonth} options={months.map((m) => ({ value: m, label: formatMonth(m) }))} /></Field>}
          <div className="self-end"><Checkbox checked={v.recognized} disabled={locked} onChange={(recognized) => setV({ ...v, recognized })} label="Forderung wird anerkannt" /></div>
        </Fields>
        {(!v.recognized || v.reason) && <Field label="Begründung oder Einschränkung"><TextArea rows={2} value={v.reason} disabled={locked} onChange={(t) => setV({ ...v, reason: t || null })} /></Field>}
        <Field label="Ansprüche anderer Personen, die nicht in der Lohnabrechnung stehen"><TextArea rows={2} value={v.others} disabled={locked} onChange={(t) => setV({ ...v, others: t || null })} /></Field>
        <Field label="Zusatz am Ende"><TextArea rows={2} value={v.note} disabled={locked} onChange={(t) => setV({ ...v, note: t || null })} /></Field>
        {s.gaps.length > 0 && s.state === 'open' && <p className="text-muted">{`Bitte eintragen und speichern: ${s.gaps.join(', ')}.`}</p>}
      </Form>
      {sending !== null && (
        <Dialog open size="sm" onClose={() => setSending(null)} title="Erklärung verschickt" footer={<><Button onClick={() => setSending(null)}>Abbrechen</Button><Button look="primary" type="submit" form="debtor-sent" busy={send.isPending} disabled={!sending}>Vermerken</Button></>}>
          <Form id="debtor-sent" onSubmit={() => sending && send.mutate({ ...key, date: sending })} className="flex flex-col gap-4">
            <p className="text-muted">Verschickt wird der gespeicherte Stand. Das PDF kommt mit diesem Datum in die Personalakte, der Mitarbeiter sieht es nicht in seinem Zugang.</p>
            <Field label="Verschickt am"><DateInput value={sending || null} onChange={(d) => setSending(d ?? '')} /></Field>
          </Form>
        </Dialog>
      )}
    </Dialog>
  )
}
