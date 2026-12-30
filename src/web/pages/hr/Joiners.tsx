import { useState } from 'react'
import { UserRoundPlus } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { addMonths, formatDate, startOfMonth, today } from '~/core/dates.ts'
import { type EmploymentKind, employmentKinds, evenWeek } from '~/core/payroll/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Select, Table, TextInput } from '../../kit/index.ts'
import { JoinerSheet } from './JoinerSheet.tsx'
import { LinkBox } from './LinkBox.tsx'
import { WeekInput } from './parts.tsx'

export type Joiner = Out<'hr', 'joiners'>['list'][number]
const state = (j: Joiner): [string, 'plain' | 'accent' | 'good' | 'warn'] => (j.status === 'submitted' ? ['ausgefüllt', 'accent'] : j.status === 'accepted' ? ['übernommen', 'good'] : j.status === 'revoked' ? ['zurückgezogen', 'plain'] : j.expired ? ['abgelaufen', 'warn'] : [j.openedAt ? 'geöffnet' : 'eingeladen', 'plain'])

/** New employees fill in their form by link; here it is checked and taken over. */
export function Joiners({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const client = useClient()
  const write = useCan('lohn:write')
  const { data } = api.hr.joiners.use({ clientId: client.id })
  const [params, setParams] = useSearchParams()
  const shown = Number(params.get('id')) || null
  const show = (id: number | null) => setParams(id ? { tab: 'eintritte', id: String(id) } : { tab: 'eintritte' }, { replace: true })
  const [link, setLink] = useState<{ id: number; token: string } | null>(null)
  const current = data?.list.find((j) => j.id === shown)
  return (
    <>
      <Card flush>
        <Table<Joiner> rows={data?.list} rowKey={(j) => j.id} onRow={(j) => show(j.id)} current={shown} empty={<Empty icon={UserRoundPlus} title="Noch niemand eingeladen">Sie schicken einen Link. Der neue Mitarbeiter gibt seine Daten am Handy ein und unterschreibt. Danach prüfen Sie die Angaben und übernehmen sie in die Lohnabrechnung.</Empty>}
          columns={[
            { key: 'name', label: 'Name' }, { key: 'start', label: 'Beginn', type: 'date', value: (j) => j.offer.start }, { key: 'kind', label: 'Beschäftigung', wide: true, value: (j) => employmentKinds[j.offer.kind] }, { key: 'jobTitle', label: 'Tätigkeit', wide: true, value: (j) => j.offer.jobTitle },
            { key: 'expiresAt', label: 'Link gilt bis', wide: true, value: (j) => (j.status === 'open' ? formatDate(j.expiresAt.slice(0, 10)) : '') }, { key: 'status', label: 'Stand', value: (j) => state(j)[0], render: (j) => <Badge tone={state(j)[1]}>{state(j)[0]}</Badge> },
          ]} />
      </Card>
      {adding && <Invite onClose={onAdded} onDone={(l) => (onAdded(), setLink(l))} />}
      {link && <LinkDialog {...link} joiner={data?.list.find((j) => j.id === link.id)} mail={data?.mail ?? false} onClose={() => setLink(null)} />}
      {current && !link && <JoinerSheet joiner={current} write={write} onClose={() => show(null)} onLink={(l) => (show(null), setLink(l))} />}
    </>
  )
}

export function LinkDialog({ id, token, joiner, mail, onClose }: { id: number; token: string; joiner?: Pick<Joiner, 'email'>; mail: boolean; onClose: () => void }) {
  const client = useClient()
  const send = api.hr.mailJoiner.useMutation({ success: (r) => `An ${r.to} geschickt`, onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Link für den Personalfragebogen" onClose={onClose} footer={<Button onClick={onClose}>Fertig</Button>}>
      <LinkBox link={`${location.origin}/eintritt#${token}`} hint="Gilt 14 Tage und nur für eine Abgabe. Er wird nicht noch einmal gezeigt. Bitte nur an den neuen Mitarbeiter geben." mailing={send.isPending} onMail={mail && joiner?.email ? () => send.mutate({ clientId: client.id, id, token, origin: location.origin }) : undefined} />
    </Dialog>
  )
}

const kinds = (Object.keys(employmentKinds) as EmploymentKind[]).filter((k) => k !== 'owner' && k !== 'official' && k !== 'companyPension')
export function Invite({ applicant, onClose, onDone }: { applicant?: { id: number; name: string; email: string | null; job: string }; onClose: () => void; onDone: (link: { id: number; token: string }) => void }) {
  const client = useClient()
  const [v, setV] = useState({ name: applicant?.name ?? '', email: applicant?.email ?? '', jobTitle: applicant?.job ?? '', kind: 'employee' as EmploymentKind, payKind: 'salary' as 'salary' | 'hourly' })
  const [start, setStart] = useState<string | null>(startOfMonth(addMonths(today(), 1)))
  const [limitedUntil, setLimited] = useState<string | null>(null)
  const [salary, setSalary] = useState<number | null>(null)
  const usual = api.payroll.usualWeek.use({ clientId: client.id })
  const [own, setWeek] = useState<number[] | null>(null)
  const week = own ?? usual.data ?? evenWeek(0)
  const [vacationDays, setVacation] = useState<number | null>(30)
  const [error, setError] = useState<string>()
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch })
  const invite = api.hr.inviteJoiner.useMutation({ onSuccess: onDone, onError: (e) => (setError(e.message), true) })
  const ready = v.name.trim().length > 1 && start && (own || usual.data)
  return (
    <Dialog open size="lg" title={applicant ? `${applicant.name} einstellen` : 'Neuen Mitarbeiter einladen'} hint="Diese Angaben sieht der Mitarbeiter im Fragebogen." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="invite" busy={invite.isPending} disabled={!ready}>Link erzeugen</Button></>}>
      <Form id="invite" className="grid grid-cols-1 gap-3.5" onSubmit={() => ready && invite.mutate({ clientId: client.id, applicantId: applicant?.id ?? null, name: v.name, email: v.email || null, offer: { kind: v.kind, start, limitedUntil, jobTitle: v.jobTitle || null, payKind: v.payKind, salary: salary ?? 0, week, vacationDays: vacationDays ?? 0 } })}>
        <Fields>
          <Field label="Name"><TextInput autoFocus value={v.name} onChange={(name) => set({ name })} /></Field><Field label="E-Mail (freiwillig)"><TextInput type="email" value={v.email} onChange={(email) => set({ email })} /></Field>
          <Field label="Beschäftigung"><Select value={v.kind} onChange={(kind) => (set({ kind }), kind === 'minijob' && setWeek([2, 2, 2, 2, 2, 0, 0]))} options={kinds.map((k) => ({ value: k, label: employmentKinds[k] }))} /></Field><Field label="Tätigkeit"><TextInput value={v.jobTitle} onChange={(jobTitle) => set({ jobTitle })} /></Field>
          <Field label="Beginn"><DateInput value={start} onChange={setStart} /></Field><Field label="Befristet bis (freiwillig)" hint={limitedUntil ? 'Die Befristung muss vor dem ersten Arbeitstag schriftlich vereinbart sein (§ 14 Abs. 4 TzBfG).' : undefined}><DateInput value={limitedUntil} onChange={setLimited} /></Field>
          <Field label="Vergütung"><div className="grid grid-cols-[1fr_120px] gap-2"><MoneyInput value={salary} onChange={setSalary} /><Select aria-label="je" value={v.payKind} onChange={(payKind) => set({ payKind })} options={{ salary: 'je Monat', hourly: 'je Stunde' }} /></div></Field><Field label="Urlaubstage im Jahr"><NumberInput digits={1} value={vacationDays} onChange={setVacation} /></Field>
        </Fields>
        <Field label={`Stunden je Tag, zusammen ${week.reduce((n, h) => n + h, 0).toLocaleString('de-DE')} in der Woche`}><WeekInput value={week} onChange={setWeek} /></Field>
        {error && <Callout tone="bad">{error}</Callout>}
      </Form>
    </Dialog>
  )
}
