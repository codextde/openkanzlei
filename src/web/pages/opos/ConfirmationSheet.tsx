import { FileText } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type ApiError, documentUrl, upload } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, confirm, DateInput, DropZone, Facts, Field, Fields, Form, MoneyInput, Segmented, Sheet, Switch, TextArea, toast } from '../../kit/index.ts'
import type { Confirmation } from './Confirmations.tsx'
import { typeNames } from './parts.tsx'

/** One letter: note the answer, see where a difference may come from. */
export function ConfirmationSheet({ row, onClose }: { row: Confirmation; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [answeredAt, setAnsweredAt] = useState<string | null>(row.answeredAt ?? today())
  const [agrees, setAgrees] = useState<'yes' | 'no'>(row.theirBalance === null || row.theirBalance === row.balance ? 'yes' : 'no')
  const [their, setTheir] = useState(row.theirBalance)
  const [resolved, setResolved] = useState(row.resolved)
  const [note, setNote] = useState(row.note ?? '')
  const [uploading, setUploading] = useState(false)
  const save = api.opos.answerConfirmation.useMutation({ success: (_, i) => (i.answeredAt ? 'Die Antwort ist eingetragen.' : 'Die Antwort ist zurückgenommen.'), onSuccess: onClose })
  const remove = api.opos.removeConfirmation.useMutation({ success: 'Aus der Liste genommen.', onSuccess: onClose })
  const theirBalance = agrees === 'yes' ? row.balance : their
  const difference = theirBalance === null ? 0 : row.balance - theirBalance
  const attach = async (files: File[]) => {
    setUploading(true)
    await upload(`opos/${client.id}/confirmations/${row.id}/answer`, files.slice(0, 1)).then(() => toast('Die Antwort ist abgelegt.'), (e: ApiError) => toast(e.message, 'bad'))
    setUploading(false)
  }
  const takeOut = async () => {
    if (await confirm({ title: 'Aus der Liste nehmen?', text: 'Der Brief bleibt bei den Dokumenten. Für das Konto lässt sich danach ein neuer schreiben.', action: 'Herausnehmen' })) remove.mutate({ clientId: client.id, id: row.id })
  }
  return (
    <Sheet open onClose={onClose} title={row.name} hint={`${row.kind === 'customer' ? 'Debitor' : 'Kreditor'} ${row.account}, Saldo zum ${formatDate(row.asOf)}`}
      footer={<>
        {row.documentId && <Button icon={FileText} href={documentUrl(client.id, row.documentId)}>Brief öffnen</Button>}
        {mayWrite && (row.answeredAt
          ? <Button onClick={() => save.mutate({ clientId: client.id, id: row.id, answeredAt: null, theirBalance: null, note: note || null, resolved: false })}>Antwort zurücknehmen</Button>
          : <Button onClick={() => void takeOut()}>Aus der Liste nehmen</Button>)}
        {mayWrite && <Button look="primary" type="submit" form="answer" busy={save.isPending}>Speichern</Button>}
      </>}>
      <div className="grid gap-5">
        <Facts items={[
          ['Saldo im Brief', <strong key="b">{formatEuro(row.balance)}</strong>], ['Saldo in den Büchern heute', row.now === row.balance ? null : formatEuro(row.now)],
          ['Verschickt', formatDate(row.sentAt)], ['Erinnert', row.reminders ? `${formatDate(row.remindedAt)}${row.reminders > 1 ? `, ${row.reminders} Mal` : ''}` : null], ['Antwort bis', formatDate(row.replyBy)],
        ]} />
        <Form id="answer" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, id: row.id, answeredAt: answeredAt ?? today(), theirBalance, note: note.trim() || null, resolved: agrees === 'no' && resolved })}>
          <div><Segmented label="Antwort" value={agrees} onChange={setAgrees} items={[{ value: 'yes', label: 'Saldo stimmt' }, { value: 'no', label: 'Saldo weicht ab' }]} /></div>
          <Fields>
            <Field label="Antwort vom"><DateInput disabled={!mayWrite} value={answeredAt} onChange={setAnsweredAt} /></Field>
            {agrees === 'no' && <Field label="Saldo laut Antwort"><MoneyInput autoFocus disabled={!mayWrite} value={their} onChange={setTheir} /></Field>}
          </Fields>
          {agrees === 'no' && theirBalance !== null && difference !== 0 && (
            <Callout tone="warn" title={`Differenz ${formatEuro(difference)}`}>
              {row.theirBalance !== theirBalance ? 'Nach dem Speichern sucht OpenKanzlei passende Posten.' : row.clues.length === 0 ? 'Kein einzelner Posten hat diesen Betrag.' : (
                <ul className="grid gap-1">{row.clues.map((c, n) => <li key={n}>{typeNames[c.type]} {c.doc1 ?? c.text} vom {formatDate(c.date)} hat genau diesen Betrag. {c.kind === 'missing' ? 'Sie ist dort wohl noch nicht gebucht oder schon bezahlt.' : 'Gebucht nach dem Stichtag, also vielleicht unterwegs gewesen.'}</li>)}</ul>
              )}
            </Callout>
          )}
          {agrees === 'no' && <Switch label="Differenz geklärt" hint="Bitte notieren, woher sie kommt. Wird sie bei uns zum Stichtag berichtigt, gilt sie von selbst als geklärt." checked={resolved} disabled={!mayWrite} onChange={setResolved} />}
          <Field label="Bemerkung"><TextArea rows={3} maxLength={500} disabled={!mayWrite} value={note} onChange={setNote} /></Field>
        </Form>
        {row.answerId && <Button className="justify-self-start" icon={FileText} href={documentUrl(client.id, row.answerId)}>Unterschriebene Antwort öffnen</Button>}
        {mayWrite && <DropZone compact multiple={false} accept="application/pdf,image/*" busy={uploading} onFiles={(files) => void attach(files)}>{row.answerId ? 'Andere Datei ablegen' : 'Unterschriebene Antwort ablegen'}</DropZone>}
      </div>
    </Sheet>
  )
}
