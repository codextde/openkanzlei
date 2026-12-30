import { useState } from 'react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { incomeReturn } from '~/core/tax/incomeReturn.ts'
import type { LegalForm } from '~/server/module.ts'
import { channels, postKinds, taxKinds } from '~/server/modules/practice/kinds.ts'
import { api, fileUrl, type Out, upload } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Button, Callout, confirm, cx, DateInput, Dialog, DropZone, Field, Fields, Form, Menu, MoneyInput, NumberInput, Preview, Select, Sheet, Switch, TextInput, toast } from '../../kit/index.ts'
import { NewLetter } from './LetterSheet.tsx'
import { Actions, ClientInput, StaffSelect } from './parts.tsx'

type Item = Out<'practice', 'postItem'>
type Delivery = 'post' | 'electronic' | 'abroad' | 'served'
export const deliveries: Record<Delivery, string> = { post: 'Brief', electronic: 'Elektronisch', abroad: 'Brief ins Ausland', served: 'Förmliche Zustellung' }
const list = <K extends string>(o: Record<K, string>) => Object.entries(o).map(([value, label]) => ({ value: value as K, label: label as string }))

/** The tax most letters to this client are about. */
function usualTax(form: LegalForm | undefined): NonNullable<Item['taxKind']> {
  const own = form ? incomeReturn(form) : 'est'
  return own === 'fest' ? 'feststellung' : (own ?? 'other')
}

export function IncomingSheet({ item, onClose }: { item?: Item; onClose: () => void }) {
  const me = useMe()
  const mayWrite = useCan('kanzlei:write')
  const [, navigate] = useLocation()
  const [form, setForm] = useState({
    date: (item?.date ?? today()) as string | null, clientId: item?.clientId ?? null, kind: item?.kind ?? ('letter' as Item['kind']), channel: item?.channel ?? ('post' as Item['channel']), partner: item?.partner === 'Noch offen' ? '' : (item?.partner ?? ''), subject: item?.subject ?? '', userId: item ? item.userId : me.id,
  })
  const [notice, setNotice] = useState({ noticeDate: item?.noticeDate ?? null, taxKind: item?.taxKind ?? null, taxYear: (item?.taxYear ?? Number(today().slice(0, 4)) - 1) as number | null, amount: item?.amount ?? null, delivery: item?.delivery ?? ('post' as Delivery), received: item?.received ?? null, missingInstruction: Boolean(item?.missingInstruction) })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const [dialog, setDialog] = useState<'deadline' | 'letter' | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const setN = (change: Partial<typeof notice>) => (setNotice({ ...notice, ...change }), setError(null))
  const assessment = form.kind === 'assessment'
  const of = api.clients.list.use().data?.find((c) => c.id === form.clientId)
  const taxKind = notice.taxKind ?? usualTax(of?.legalForm)
  const period = api.practice.objection.use(assessment && notice.noticeDate ? { clientId: form.clientId, date: notice.noticeDate, received: notice.received, delivery: notice.delivery, missingInstruction: notice.missingInstruction } : false)
  const save = api.practice.savePost.useMutation({
    success: (o) => (o.due ? `Gespeichert. Einspruchsfrist bis ${formatDate(o.due)} steht im Fristenbuch.` : 'Gespeichert.'),
    onSuccess: async (o) => {
      if (files.length) await upload('/practice/post', files.slice(0, 1), { postId: String(o.id) }).catch((e: Error) => toast(e.message, 'bad'))
      onClose()
    },
    onError: (e) => (setError(e), true),
  })
  const finish = api.practice.finishPost.useMutation({ success: (_, i) => (i.done === false ? 'Wieder offen.' : 'Erledigt.'), onSuccess: onClose })
  const wrong = (field: string) => error?.field === field && error.message
  const submit = () => {
    if (!form.date) return setError({ field: 'date', message: 'Wann kam es an?' })
    if (assessment && !notice.noticeDate) return setError({ field: 'noticeDate', message: 'Das Datum auf dem Bescheid fehlt.' })
    save.mutate({ ...form, id: item?.id, date: form.date, assessment: assessment ? { ...notice, taxKind, noticeDate: notice.noticeDate! } : null })
  }
  const attach = async (picked: File[]) => {
    if (!item) return setFiles(picked)
    await upload('/practice/post', picked.slice(0, 1), { postId: String(item.id) }).then(() => toast('Datei abgelegt.'), (e: Error) => toast(e.message, 'bad'))
  }
  const url = item?.documentId ? fileUrl(`/practice/post/${item.id}/file`) : null
  const known = ['date', 'clientId', 'partner', 'subject', 'noticeDate']
  return (
    <>
      <Sheet open size={url ? 'xl' : 'md'} onClose={onClose} title={item ? item.subject : 'Eingang eintragen'} hint={item && [item.clientName, item.doneAt && `erledigt am ${formatDate(item.doneAt.slice(0, 10))}`].filter(Boolean).join(', ')}
        footer={mayWrite && <Actions>
          {item && <Menu trigger={(p) => <Button {...p}>Weitere Schritte</Button>} items={[!item.deadlineId && !assessment && { label: 'Frist dazu eintragen', onSelect: () => setDialog('deadline') }, item.deadlineId !== null && { label: 'Frist ansehen', onSelect: () => navigate(`/fristen?id=${item.deadlineId}`) }, item.clientId !== null && { label: 'Antwort schreiben', onSelect: () => setDialog('letter') }, item.status === 'done' && { label: 'Wieder öffnen', onSelect: () => finish.mutate({ ids: [item.id], done: false }) }]} />}
          {item && item.status !== 'done' && <Button busy={finish.isPending} onClick={async () => (!item.deadlineDue || item.deadlineStatus !== 'open' || (await confirm({ title: 'Schreiben als erledigt ablegen?', text: `Die Frist bis ${formatDate(item.deadlineDue)} bleibt im Fristenbuch offen.`, action: 'Ablegen' }))) && finish.mutate({ ids: [item.id] })}>Erledigt</Button>}
          <Button type="submit" form="incoming" look="primary" busy={save.isPending}>Speichern</Button>
        </Actions>}>
        <div className={cx('grid gap-6', url && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] h-full')}>
          <Form id="incoming" className="grid gap-3.5 content-start" onSubmit={submit}>
            {error && !known.includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
            <Field label="Betreff" error={wrong('subject')}><TextInput autoFocus={!item} value={form.subject} onChange={(subject) => set({ subject })} placeholder="Einkommensteuerbescheid 2024" /></Field>
            <Fields>
              <Field label="Absender" error={wrong('partner')}><TextInput autoFocus={item?.partner === 'Noch offen'} value={form.partner} onChange={(partner) => set({ partner })} placeholder="Finanzamt Musterstadt" /></Field>
              <Field label="Mandant" error={wrong('clientId')}><ClientInput value={form.clientId} onChange={(clientId) => set({ clientId })} none="Kanzlei oder noch offen" /></Field>
              <Field label="Eingang am" error={wrong('date')}><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
              <Field label="Weg"><Select value={form.channel} onChange={(channel) => (set({ channel }), channel !== 'post' && channel !== 'fax' && setNotice({ ...notice, delivery: channel === 'hand' ? 'served' : 'electronic' }))} options={list(channels)} /></Field>
              <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={list(postKinds)} /></Field>
              <Field label="Zuständig"><StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /></Field>
            </Fields>
            {assessment && (
              <div className="grid gap-3.5 border-t border-line pt-4">
                <Fields>
                  <Field label="Datum des Bescheids" error={wrong('noticeDate')}><DateInput value={notice.noticeDate} onChange={(noticeDate) => setN({ noticeDate })} /></Field>
                  <Field label="Bekannt gegeben durch"><Select value={notice.delivery} onChange={(delivery) => setN({ delivery })} options={list(deliveries)} /></Field>
                  <Field label="Steuer"><Select value={taxKind} onChange={(taxKind) => setN({ taxKind })} options={list(taxKinds)} /></Field>
                  <Field label="Jahr"><NumberInput digits={0} value={notice.taxYear} onChange={(taxYear) => setN({ taxYear })} /></Field>
                  <Field label="Nachzahlung" hint="Erstattung mit Minus"><MoneyInput value={notice.amount} onChange={(amount) => setN({ amount })} /></Field>
                  <Field label="Nachweislich später erhalten" hint="Nur mit Beleg, z. B. Umschlag"><DateInput value={notice.received} onChange={(received) => setN({ received })} /></Field>
                </Fields>
                <Switch checked={notice.missingInstruction} onChange={(missingInstruction) => setN({ missingInstruction })} label="Rechtsbehelfsbelehrung fehlt oder ist falsch" hint="Dann gilt ein Jahr statt eines Monats (§ 356 AO)." />
                {notice.noticeDate && period.data && <Callout tone={period.data.end < today() ? 'bad' : 'accent'} title={`Einspruch möglich bis ${formatDate(period.data.end)}`}>Bekannt gegeben am {formatDate(period.data.delivered)}. {period.data.law}</Callout>}
              </div>
            )}
            {!url && mayWrite && <DropZone compact multiple={false} accept=".pdf,image/*" onFiles={attach}>{files[0] ? files[0].name : 'Scan dazulegen'}</DropZone>}
          </Form>
          {url && <Preview url={url} mime={item!.mime ?? 'application/pdf'} name={item!.fileName ?? item!.subject} className="min-h-[70vh]" />}
        </div>
      </Sheet>
      {dialog === 'deadline' && item && <PostDeadline item={item} onClose={() => setDialog(null)} />}
      {dialog === 'letter' && item && <NewLetter clientId={item.clientId} postId={item.id} deadlineId={item.deadlineId} suggested={item.kind === 'assessment' ? 'bescheid-mandant' : undefined} onClose={() => setDialog(null)} />}
    </>
  )
}

function PostDeadline({ item, onClose }: { item: Item; onClose: () => void }) {
  const [form, setForm] = useState({ title: item.subject, due: null as string | null, strict: item.kind === 'court', userId: item.userId })
  const [error, setError] = useState('')
  const save = api.practice.postDeadline.useMutation({ success: 'Frist steht im Fristenbuch.', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Frist zum Schreiben" footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="post-deadline" look="primary" busy={save.isPending}>Eintragen</Button></>}>
      <Form id="post-deadline" className="grid gap-3.5" onSubmit={() => (form.due ? save.mutate({ id: item.id, ...form, due: form.due }) : setError('Wann läuft die Frist ab?'))}>
        <Field label="Frist" error={error}><DateInput autoFocus value={form.due} onChange={(due) => (setForm({ ...form, due }), setError(''))} /></Field>
        <Field label="Wofür"><TextInput value={form.title} onChange={(title) => setForm({ ...form, title })} /></Field>
        <Field label="Zuständig"><StaffSelect value={form.userId} onChange={(userId) => setForm({ ...form, userId })} /></Field>
        <Switch checked={form.strict} onChange={(strict) => setForm({ ...form, strict })} label="Ausschlussfrist" hint="Eine zweite Person prüft, ob sie erledigt ist." />
      </Form>
    </Dialog>
  )
}
