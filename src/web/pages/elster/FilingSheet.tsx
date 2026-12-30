import { FileText, MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import { api, fileUrl } from '../../api.ts'
import { Button, Callout, confirm, cx, Details, Facts, Menu, Sheet, Spinner, Table } from '../../kit/index.ts'
import { useMe } from '../../context.tsx'
import { Assessed } from './Assessed.tsx'
import { ApprovalDialog, ManualDialog, SendDialog, SettleDialog } from './dialogs.tsx'
import { day, isDone, logNames, stamp, StatusBadge } from './parts.tsx'

/** One filing from the draft to the ticket: check, release, send or note that it was handed in. */
export function FilingSheet({ clientId, id, onClose, onDone }: { clientId: number; id: number; onClose: () => void; onDone?: () => void }) {
  const staff = useMe().kind === 'staff'
  const { data: f } = api.elster.get.use({ clientId, id }, { keepPrevious: false })
  const [panel, setPanel] = useState<'manual' | 'send' | 'approval' | 'settle' | null>(null)
  const check = api.elster.check.useMutation()
  const remove = api.elster.remove.useMutation({ success: 'Der Entwurf ist gelöscht.', onSuccess: onClose })
  if (!f) return <Sheet open onClose={onClose} size="lg" title="Übermittlung"><Spinner /></Sheet>

  const file = (what: string) => fileUrl(`elster/${clientId}/${id}/${what}`)
  const done = isDone(f.status)
  const { missing, test } = f.sending
  const ready = f.sendable && missing.length === 0
  const checked = f.status === 'checked' || f.status === 'approved' || (f.status === 'failed' && !f.problems.some((p) => p.level === 'error'))
  const released = f.status === 'approved' || !f.needsApproval
  const waits = f.approval?.status === 'open'
  const noCodes = 'Diese Erklärung geht über Mein ELSTER hinaus, denn ihre amtlichen Feldnummern bekommen nur zugelassene Hersteller. '
  const byHand = f.assessable === 'taxes' ? `${noCodes}Die Eingabehilfe zur Erklärung nennt die Werte in der Reihenfolge des Formulars. ` : f.type === 'EUER' ? noCodes : 'OpenKanzlei kann diese Datenart nicht senden. '
  const errors = f.problems.filter((p) => p.level === 'error')
  const hints = f.problems.filter((p) => p.level === 'hint')
  const drop = async () => (await confirm({ title: 'Entwurf löschen?', text: 'Die Zahlen lassen sich aus der Buchführung jederzeit neu vorbereiten.', action: 'Entwurf löschen', danger: true })) && remove.mutate({ clientId, id })

  const main = !staff ? null
    : done ? (f.documentId ? <Button icon={FileText} href={file('protocol')}>Übertragungsprotokoll</Button> : null)
    : f.status === 'sent' ? <Button look="primary" onClick={() => setPanel('settle')}>Klären</Button>
    : !checked ? <Button look="primary" busy={check.isPending} onClick={() => check.mutate({ clientId, id })}>Prüfen</Button>
    : !released ? <Button look="primary" onClick={() => setPanel('approval')}>{waits ? 'Freigabe nachtragen' : 'Freigabe einholen'}</Button>
    : ready ? <Button look="primary" onClick={() => setPanel('send')}>{test ? 'Testfall senden' : 'Senden'}</Button>
    : <Button look="primary" onClick={() => setPanel('manual')}>Von Hand übermittelt</Button>

  return (
    <Sheet open onClose={onClose} size="lg" title={f.title} hint={<span className="flex flex-wrap items-center gap-2 mt-0.5"><StatusBadge status={f.status} />{f.clientNumber} {f.clientName}</span>}
      footer={<>
        <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[
          { label: 'Zahlen als PDF', href: file('pdf') },
          f.sendable && { label: 'XML herunterladen', href: file('xml') },
          staff && !done && f.status !== 'sent' && checked && { label: 'Noch einmal prüfen', onSelect: () => check.mutate({ clientId, id }) },
          staff && !done && f.status !== 'sent' && f.status !== 'approved' && { label: 'Freigabe einholen', onSelect: () => setPanel('approval') },
          staff && !done && f.status !== 'sent' && ready && { label: 'Von Hand übermittelt', onSelect: () => setPanel('manual') },
          staff && !done && f.status !== 'sent' && { label: 'Entwurf löschen', danger: true, onSelect: () => void drop() },
        ]} />
        {main}
      </>}>
      <div className="grid gap-5 *:min-w-0">
        {errors.length > 0 && !done && <Callout tone="bad" title={errors.length === 1 ? 'Ein Fehler' : `${errors.length} Fehler`}><ul className="grid gap-1">{errors.map((p, i) => <li key={i}>{p.text}</li>)}</ul></Callout>}
        {f.error && errors.every((p) => p.text !== f.error) && !done && <Callout tone={f.status === 'sent' ? 'warn' : 'bad'}>{f.error}</Callout>}
        {hints.length > 0 && !done && <Callout title={hints.length === 1 ? 'Hinweis' : 'Hinweise'}><ul className="grid gap-1">{hints.map((p, i) => <li key={i}>{p.text}</li>)}</ul></Callout>}
        {staff && checked && released && !ready && !done && (
          <Callout title="So geben Sie ab">
            {f.sendable ? `Senden aus OpenKanzlei geht noch nicht, es fehlt: ${missing.join(', ')}. ` : byHand}
            Tragen Sie die Zahlen unten in <a className="text-accent underline" href={f.portal} target="_blank" rel="noreferrer">{f.type === 'ZM' ? 'das BZSt-Portal' : 'Mein ELSTER'}</a> ein{f.type === 'ZM' ? ' oder laden Sie dort die CSV-Datei hoch' : ''} und vermerken Sie hier Datum und Ticket.
          </Callout>
        )}
        {waits && !done && <Callout title="Wartet auf Freigabe">Angefragt am {day(f.log.find((l) => l.action === 'asked')?.at ?? null)}. Der Mandant sieht die Zahlen im Portal.</Callout>}
        <Facts columns={2} items={[
          ...f.summary,
          ['Übermittelt', done && f.sentAt ? `${day(f.sentAt)}${f.status === 'manual' ? ', von Hand' : ''}` : null],
          ['Transferticket', f.ticket],
          ['Freigabe', f.approval?.status === 'approved' ? [f.approval.answeredBy, day(f.approval.answeredAt)].filter(Boolean).join(', ') : null],
        ]} />
        <section className="-mx-5 md:mx-0">
          <Table rows={f.lines} rowKey={(l) => `${l.code}${l.label}`} rowClass={(l) => (l.code === '83' ? 'font-semibold' : undefined)} columns={[
            { key: 'code', label: 'Kz', width: 56, sortable: false },
            { key: 'label', label: 'Bezeichnung', sortable: false },
            { key: 'value', label: 'Wert', type: 'number', width: 130, sortable: false, className: 'whitespace-normal! break-words', render: (l) => <span className={cx('tabular-nums', l.value.length < 18 && 'whitespace-nowrap')}>{l.value}</span> },
          ]} />
        </section>
        {done && f.assessable && <Assessed filing={f} mayWrite={staff} />}
        <Details label="Verlauf">
          <ul className="grid gap-1.5">
            {f.log.map((l, i) => <li key={i} className="flex flex-wrap gap-x-3"><span className="text-muted tabular-nums w-36">{stamp(l.at)}</span><span>{logNames[l.action] ?? l.action}{l.userName ? ` von ${l.userName}` : ''}{l.detail ? <span className="text-muted">, {l.detail}</span> : null}</span></li>)}
          </ul>
        </Details>
      </div>
      {panel === 'manual' && <ManualDialog filing={f} onClose={() => setPanel(null)} onDone={onDone} />}
      {panel === 'send' && <SendDialog filing={f} onClose={() => setPanel(null)} onDone={onDone} />}
      {panel === 'approval' && <ApprovalDialog filing={f} onClose={() => setPanel(null)} />}
      {panel === 'settle' && <SettleDialog filing={f} onClose={() => setPanel(null)} onDone={onDone} />}
    </Sheet>
  )
}

