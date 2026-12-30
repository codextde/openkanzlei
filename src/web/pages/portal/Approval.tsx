import { useState } from 'react'
import { Bell, Check, ExternalLink, FileSignature, FileText, X } from 'lucide-react'
import { useLocation, useParams } from 'wouter'
import { today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Button, Callout, Card, confirm, DateInput, Dialog, Empty, Facts, Field, Form, Page, Preview, Segmented, Spinner, TextArea, TextInput } from '../../kit/index.ts'
import { ApprovalBadge, Due, portalFile, when } from './parts.tsx'

type ApprovalView = Out<'portal', 'approval'>
type Decision = 'approved' | 'rejected'
const methods = { password: 'mit Passwort bestätigt', totp: 'mit Einmalcode bestätigt', paper: 'Unterschrift auf Papier' }

export default function Approval() {
  const client = useClient()
  const { id } = useParams<{ id: string }>()
  const [, navigate] = useLocation()
  const staff = useMe().kind === 'staff'
  const [deciding, setDeciding] = useState<Decision | null>(null)
  const approval = api.portal.approval.use({ clientId: client.id, id: Number(id) }, { keepPrevious: false })
  if (approval.error) return <Empty title={approval.error.message} action={<Button onClick={() => navigate('/freigaben')}>Alle Freigaben</Button>} />
  if (!approval.data) return <Spinner />
  const a = approval.data
  const url = a.documentId && portalFile(client.id, a.documentId)
  return (
    <Page title={a.title} hint={<span className="inline-flex items-center gap-2 mt-1"><ApprovalBadge status={a.status} />{a.status === 'open' && <Due date={a.due} />}</span>} fill={Boolean(url)}>
      <div className={url ? 'flex-1 min-h-0 grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] max-lg:auto-rows-max' : 'grid gap-4 max-w-[720px]'}>
        <div className="grid gap-4 content-start lg:order-2 lg:overflow-y-auto">
          <Card>
            {a.message && <p className="whitespace-pre-wrap mb-4">{a.message}</p>}
            {url && <Button icon={ExternalLink} href={url} className="w-full lg:hidden mb-4">Dokument öffnen</Button>}
            {a.mayAnswer ? (
              <div className="grid gap-2">
                <Button look="primary" icon={Check} className="w-full" onClick={() => setDeciding('approved')}>Freigeben</Button>
                <Button icon={X} className="w-full" onClick={() => setDeciding('rejected')}>Nicht freigeben</Button>
                <p className="text-sm text-muted">{a.needed > 1 ? `Es müssen ${a.needed} Personen freigeben. ` : ''}Zur Sicherheit fragen wir noch einmal nach {a.twoFactor ? 'einem Code aus Ihrer App' : 'Ihrem Passwort'}.</p>
              </div>
            ) : a.status === 'open' && !staff && <p className="text-muted">{a.answers.some((w) => w.mine) ? 'Sie haben freigegeben. Es fehlt noch eine zweite Person.' : 'Freigeben darf in Ihrem Unternehmen eine andere Person.'}</p>}
            {staff && a.status === 'open' && <StaffActions a={a} />}
            {a.proofId && <Button icon={FileText} className="w-full" href={portalFile(client.id, a.proofId)}>Nachweis als PDF</Button>}
          </Card>
          {a.answers.map((w) => (
            <Card key={w.hash} title={w.decision === 'approved' ? 'Freigegeben' : 'Abgelehnt'}>
              <Facts items={[['Von', w.name], ['Am', when(w.at, true)], ['Bestätigung', methods[w.method]]]} />
              {w.comment && <p className="mt-3 whitespace-pre-wrap">{w.comment}</p>}
            </Card>
          ))}
        </div>
        {url && <div className="min-h-0 max-lg:hidden lg:order-1"><Preview url={url} mime={a.mime!} name={a.documentName!} /></div>}
      </div>
      {deciding && <Decide a={a} decision={deciding} onClose={() => setDeciding(null)} />}
    </Page>
  )
}

function Decide({ a, decision, onClose }: { a: ApprovalView; decision: Decision; onClose: () => void }) {
  const [comment, setComment] = useState('')
  const [secret, setSecret] = useState('')
  const [error, setError] = useState<{ field?: string; text: string }>()
  const answer = api.portal.answerApproval.useMutation({ success: decision === 'approved' ? 'Vielen Dank, Ihre Freigabe ist gespeichert' : 'Ihre Kanzlei weiß Bescheid', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const yes = decision === 'approved'
  return (
    <Dialog open size="sm" title={yes ? 'Freigeben' : 'Nicht freigeben'} hint={a.title} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="decide" look={yes ? 'primary' : 'danger'} busy={answer.isPending}>{yes ? 'Verbindlich freigeben' : 'Ablehnen'}</Button></>}>
      <Form id="decide" className="grid gap-3.5" onSubmit={() => (setError(undefined), answer.mutate({ clientId: a.clientId, id: a.id, decision, comment: comment || undefined, ...(a.twoFactor ? { code: secret } : { password: secret }) }))}>
        <p className="text-muted">{yes ? 'Sie bestätigen, dass die Angaben richtig und vollständig sind.' : 'Ihre Kanzlei ändert den Entwurf und fragt dann noch einmal.'}</p>
        <Field label={a.twoFactor ? 'Code aus der Authenticator-App' : 'Ihr Passwort'} error={error && error.field !== 'comment' && error.text}>
          {a.twoFactor ? <TextInput inputMode="numeric" autoComplete="one-time-code" value={secret} onChange={setSecret} /> : <TextInput type="password" autoComplete="current-password" value={secret} onChange={setSecret} />}
        </Field>
        <Field label={yes ? 'Bemerkung (freiwillig)' : 'Was stimmt nicht?'} error={error?.field === 'comment' && error.text}><TextArea rows={3} value={comment} onChange={setComment} /></Field>
      </Form>
    </Dialog>
  )
}

function StaffActions({ a }: { a: ApprovalView }) {
  const [paper, setPaper] = useState(false)
  const remind = api.portal.remindApproval.useMutation({ success: (r) => `${r.people === 1 ? 'Eine Person' : `${r.people} Personen`} erinnert` })
  const withdraw = api.portal.withdrawRequest.useMutation({ success: 'Zurückgezogen' })
  const ids = { clientId: a.clientId, id: a.id }
  return (
    <div className="grid gap-2">
      {a.people === 0 && <Callout tone="warn" title="Niemand kann freigeben">Beim Mandanten hat keine Person Zugang zu diesem Bereich und darf freigeben.</Callout>}
      <Button icon={Bell} disabled={a.people === 0} busy={remind.isPending} onClick={() => remind.mutate(ids)}>Mandant erinnern</Button>
      <Button icon={FileSignature} onClick={() => setPaper(true)}>Unterschrift auf Papier erfassen</Button>
      <Button look="quiet" onClick={async () => (await confirm({ title: 'Anfrage zurückziehen?', text: 'Der Mandant kann danach nicht mehr entscheiden. Sie können jederzeit neu anfragen.', action: 'Zurückziehen' })) && withdraw.mutate(ids)}>Anfrage zurückziehen</Button>
      {a.remindedAt && <p className="text-sm text-muted">Zuletzt erinnert am {when(a.remindedAt, true)}</p>}
      {paper && <Paper a={a} onClose={() => setPaper(false)} />}
    </div>
  )
}

function Paper({ a, onClose }: { a: ApprovalView; onClose: () => void }) {
  const client = useClient()
  const [name, setName] = useState(client.contact ?? '')
  const [date, setDate] = useState<string | null>(today())
  const [decision, setDecision] = useState<Decision>('approved')
  const [comment, setComment] = useState('')
  const [error, setError] = useState<string>()
  const record = api.portal.recordPaper.useMutation({ success: 'Erfasst, der Nachweis liegt bei den Dokumenten', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" title="Unterschrift erfassen" hint="Der Mandant hat auf Papier entschieden." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={record.isPending} disabled={!date} onClick={() => record.mutate({ clientId: a.clientId, id: a.id, name, date: date!, decision, comment: comment || undefined })}>Erfassen</Button></>}>
      <div className="grid gap-3.5">
        <Segmented value={decision} onChange={setDecision} items={[{ value: 'approved', label: 'Freigegeben' }, { value: 'rejected', label: 'Abgelehnt' }]} />
        <Field label="Unterschrieben von"><TextInput value={name} onChange={setName} /></Field>
        <Field label="Datum der Unterschrift"><DateInput value={date} onChange={setDate} /></Field>
        <Field label="Bemerkung" error={error}><TextArea rows={2} value={comment} onChange={setComment} /></Field>
      </div>
    </Dialog>
  )
}
