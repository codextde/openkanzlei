import { useState } from 'react'
import { Check, Pencil, Trash2, X } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Facts, Sheet, Spinner } from '../../kit/index.ts'
import { AbsenceDialog, certificates } from './AbsenceDialog.tsx'
import { daysText, moment, ReasonDialog, spanText, statusText, statusTone } from './parts.tsx'

/** One entry with everything that matters for the decision. */
export function AbsenceSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const write = useCan('lohn:write')
  const [mode, setMode] = useState<'edit' | 'refuse' | 'cancel' | null>(null)
  const { data: a } = api.hr.absence.use({ clientId: client.id, id }, { keepPrevious: false })
  const decide = api.hr.decideAbsence.useMutation({ success: 'Entschieden', onSuccess: onClose })
  const cancel = api.hr.cancelAbsence.useMutation({ success: 'Gestrichen', onSuccess: onClose })
  const ids = { clientId: client.id, id }
  const waiting = a && (a.status === 'requested' || a.cancelAsked)
  const valid = a && (a.status === 'approved' || a.status === 'requested')
  return (
    <Sheet open title={a ? `${a.label}: ${a.name}` : 'Abwesenheit'} onClose={onClose}
      footer={write && a && valid && (
        waiting ? <><Button look="danger" icon={X} onClick={() => setMode('refuse')}>Ablehnen</Button><Button look="primary" icon={Check} busy={decide.isPending} onClick={() => decide.mutate({ ...ids, approve: true })}>{a.cancelAsked ? 'Zurücknahme annehmen' : 'Genehmigen'}</Button></>
          : <><Button look="danger" icon={Trash2} onClick={() => setMode('cancel')}>Streichen</Button><Button icon={Pencil} onClick={() => setMode('edit')}>Ändern</Button></>
      )}>
      {!a ? <Spinner /> : (
        <div className="grid grid-cols-1 gap-4">
          <Facts items={[
            ['Zeitraum', spanText(a.start, a.end)], ['Arbeitstage', `${daysText(a.days)}${a.halfStart || a.halfEnd ? ' (mit halbem Tag)' : ''}`], ['Stand', <Badge key="s" tone={statusTone[a.status]}>{a.cancelAsked ? 'soll zurückgenommen werden' : statusText[a.status]}</Badge>],
            ['Beantragt', a.status === 'requested' ? moment(a.createdAt) : null], ['Entschieden', a.decidedAt && `${moment(a.decidedAt)}${a.decidedName ? `, ${a.decidedName}` : ''}`], ['Begründung', a.reason], ['Notiz', a.note], ['Anlass', a.data.occasion], ['Kind', a.data.child], ['Lohn gezahlt bis', a.kind === 'childSick' && a.data.pay === 'until' ? formatDate(a.data.paidUntil) : null], ['Unfall in Kita oder Schule', a.kind === 'childSick' && a.data.cause === 'accident' ? 'Ja' : null],
          ]} />
          {a.account && <Facts items={[['Anspruch im Jahr', daysText(a.account.entitlement)], ['Noch frei', daysText(a.account.rest)], ['Offene Anträge', a.account.asked ? daysText(a.account.asked) : null]]} />}
          {a.sick && (
            <>
              <Facts items={[
                ['Krankschreibung', `${certificates[a.certificate]}${a.certificate === 'received' && a.data.certifiedUntil ? ` bis ${formatDate(a.data.certifiedUntil)}` : ''}`], ['Krankgemeldet', a.data.reported === false ? 'nein, kein Abruf' : null], ['Nachweis ab', a.sick.due && a.certificate !== 'received' ? formatDate(a.sick.due) : null], ['Krankheit', a.illness], ['Lohnfortzahlung', a.sick.paidUntil ? `${a.sick.paidDays} Kalendertage bis ${formatDate(a.sick.paidUntil)}` : 'keine'], ['Schon verbraucht', a.sick.usedBefore ? `${a.sick.usedBefore} von 42 Tagen` : null], ['Krankengeld ab', a.sick.insurerFrom && formatDate(a.sick.insurerFrom)],
              ]} />
              <p className="text-sm text-muted">{a.sick.reason}</p>
              {a.documentId && <div><Button href={`/api/hr/file/${client.id}/${a.employeeId}/${a.documentId}`}>Krankmeldung ansehen</Button></div>}
              {a.sick.others.length > 0 && <div><div className="text-sm font-medium text-muted mb-1">Weitere Krankheitszeiten</div>{a.sick.others.map((o) => <div key={o.id} className="flex justify-between gap-4"><span>{spanText(o.start, o.end)}</span><span className="text-muted">{o.illness}</span></div>)}</div>}
            </>
          )}
          {a.child && <Facts items={[['Tage in diesem Jahr', `${a.child.used} von ${a.child.total}`], ['Höchstens je Kind', daysText(a.child.perChild)], ...a.child.children.map((c): [string, string] => [c.child, daysText(c.days)])]} />}
          {a.maternity && <Facts items={[['Entbindung erwartet', formatDate(a.data.expected)], ['Geburt', a.data.born && formatDate(a.data.born)], ['Schutzfrist', spanText(a.maternity.from, a.maternity.to)], ['Kündigungsschutz bis', formatDate(a.maternity.dismissalUntil)]]} />}
          {a.parental && <Facts items={[['Antrag spätestens', formatDate(a.parental.askBy)], ['Hinweis', a.parental.problems.join(' ')]]} />}
          {a.sameTime.length > 0 && <Callout tone="plain" title="Zur gleichen Zeit weg">{a.sameTime.map((s) => <div key={s.name + s.start}>{s.name}, {spanText(s.start, s.end)}</div>)}</Callout>}
        </div>
      )}
      {mode === 'edit' && a && <AbsenceDialog entry={a} onClose={() => setMode(null)} />}
      {mode === 'refuse' && <ReasonDialog title="Ablehnen" action="Ablehnen" busy={decide.isPending} onClose={() => setMode(null)} onDone={(reason) => decide.mutate({ ...ids, approve: false, reason })} />}
      {mode === 'cancel' && <ReasonDialog title="Eintrag streichen" action="Streichen" busy={cancel.isPending} onClose={() => setMode(null)} onDone={(reason) => cancel.mutate({ ...ids, reason })} />}
    </Sheet>
  )
}
