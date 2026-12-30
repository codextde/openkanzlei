import { FileText, Link2, UserCheck, X } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { insurerName } from '~/core/payroll/params.ts'
import { employmentKinds } from '~/core/payroll/kinds.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, confirm, Facts, Sheet, Spinner } from '../../kit/index.ts'
import type { Joiner } from './Joiners.tsx'
import { moment } from './parts.tsx'

/** What the new employee has sent, with what is missing before the first pay run. */
export function JoinerSheet({ joiner: j, write, onClose, onLink }: { joiner: Joiner; write: boolean; onClose: () => void; onLink: (link: { id: number; token: string }) => void }) {
  const client = useClient()
  const [, go] = useLocation()
  const ids = { clientId: client.id, id: j.id }
  const renew = api.hr.renewJoiner.useMutation({ onSuccess: (r) => onLink({ id: j.id, token: r.token }) })
  const revoke = api.hr.revokeJoiner.useMutation({ success: 'Zurückgezogen', onSuccess: onClose })
  const accept = api.hr.acceptJoiner.useMutation({ success: 'Übernommen. Die Anmeldung zur Sozialversicherung wartet in der Lohnabrechnung.', onSuccess: (r) => go(`/personalakte/${r.employeeId}`) })
  const leaving = [accept, revoke].some((m) => m.isPending || m.isSuccess)
  const { data } = api.hr.joiner.use(j.status === 'submitted' && !leaving ? ids : false)
  const f = data?.form
  const stop = async () => (await confirm({ title: j.status === 'submitted' ? 'Fragebogen verwerfen?' : 'Einladung zurückziehen?', text: j.status === 'submitted' ? 'Alle Angaben des Bewerbers werden gelöscht.' : 'Der Link gilt dann nicht mehr.', action: j.status === 'submitted' ? 'Verwerfen' : 'Zurückziehen', danger: true })) && revoke.mutate(ids)
  return (
    <Sheet open title={j.name} onClose={onClose}
      footer={write && <>
        {(j.status === 'open' || j.status === 'submitted') && <Button look="danger" icon={X} onClick={stop}>{j.status === 'submitted' ? 'Verwerfen' : 'Zurückziehen'}</Button>}
        {(j.status === 'open' || j.status === 'revoked') && <Button icon={Link2} busy={renew.isPending} onClick={() => renew.mutate(ids)}>Neuer Link</Button>}
        {j.status === 'submitted' && <><Button icon={FileText} href={`/api/hr/joiner/${client.id}/${j.id}`}>PDF</Button><Button look="primary" icon={UserCheck} busy={accept.isPending} onClick={() => accept.mutate(ids)}>In den Lohn übernehmen</Button></>}
        {j.status === 'accepted' && j.employeeId && <Button href={`/personalakte/${j.employeeId}`}>Personalakte</Button>}
      </>}>
      <div className="grid grid-cols-1 gap-5">
        <Facts items={[['Beschäftigung', employmentKinds[j.offer.kind]], ['Tätigkeit', j.offer.jobTitle], ['Beginn', formatDate(j.offer.start)], ['Befristet bis', j.offer.limitedUntil && formatDate(j.offer.limitedUntil)], ['Vergütung', j.offer.salary ? `${formatEuro(j.offer.salary)} je ${j.offer.payKind === 'hourly' ? 'Stunde' : 'Monat'}` : null], ['E-Mail', j.email], ['Link gilt bis', j.status === 'open' ? formatDate(j.expiresAt.slice(0, 10)) : null], ['Geöffnet', j.openedAt && moment(j.openedAt)], ['Ausgefüllt', j.submittedAt && moment(j.submittedAt)]]} />
        {j.status === 'submitted' && !data && <Spinner />}
        {data && f && (
          <>
            {data.gaps.length > 0 && <Callout tone="warn" title="Vor der ersten Abrechnung klären">{data.gaps.map((g) => <div key={g}>{g}</div>)}</Callout>}
            <Facts items={[['Name', `${f.firstName} ${f.lastName}`], ['Geburtsname', f.birthName], ['Geboren', [formatDate(f.birthDate), f.birthPlace].filter(Boolean).join(' in ')], ['Staatsangehörigkeit', new Intl.DisplayNames('de', { type: 'region' }).of(f.nationality)], ['Arbeitserlaubnis', [f.permit, f.permitUntil && `bis ${formatDate(f.permitUntil)}`].filter(Boolean).join(' ')], ['Anschrift', `${f.street}, ${f.zip} ${f.city}`], ['Telefon', f.phone], ['E-Mail', f.email], ['Grad der Behinderung', f.disability]]} />
            <Facts items={[['Steuer-ID', f.taxId], ['Hauptarbeitgeber', j.offer.kind === 'minijob' ? null : f.mainJob ? 'ja' : 'nein, Steuerklasse 6'], ['Rentenversicherungsnummer', f.svNumber], ['Krankenversicherung', f.insurance === 'private' ? 'privat' : `${insurerName(f.insurer)}${f.insurance === 'family' ? ' (familienversichert)' : ''}`], ['Rentenversicherung im Minijob', j.offer.kind === 'minijob' ? (f.pensionOptOut ? 'Befreiung beantragt' : 'pflichtversichert') : null], ['Kinder', f.children.map((c) => `${c.name || 'Kind'}, ${formatDate(c.birthDate)}`).join('; ')], ['IBAN', f.iban]]} />
            {f.otherJobs.length > 0 && <Facts items={f.otherJobs.map((o) => [o.employer, `${data.jobs[o.kind]}, ${formatEuro(o.pay)} im Monat`])} />}
            {data.uploads.length > 0 && <div className="flex flex-wrap gap-2">{data.uploads.map((name, i) => <Button key={name + i} size="sm" icon={FileText} href={`/api/hr/joiner/${client.id}/${j.id}/${i + 1}`}>{name}</Button>)}</div>}
            <figure><img src={data.signature} alt={`Unterschrift ${f.firstName} ${f.lastName}`} className="h-16 bg-white rounded-md border border-line p-1" /><figcaption className="text-sm text-muted mt-1">Unterschrieben am {moment(data.submittedAt)}</figcaption></figure>
          </>
        )}
      </div>
    </Sheet>
  )
}
