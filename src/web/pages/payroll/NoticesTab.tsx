import { useState } from 'react'
import { Download, FileCheck2, FileText } from 'lucide-react'
import { formatDate, localDay, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, cx, Empty, Facts, Segmented, Sheet, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { file, movedFrom, plural, SubmittedDialog } from './parts.tsx'
import { SocialCertificates } from './SocialCertificates.tsx'

type Notice = Out<'payroll', 'notices'>[number]

export function NoticesTab() {
  const client = useClient()
  const maySubmit = useCan('lohn:commit')
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.notices.use({ clientId: client.id })
  const [view, setView] = useState<'open' | 'done'>('open')
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [shown, setShown] = useState<Notice | null>(null)
  const [ticking, setTicking] = useState<number[] | null>(null)
  const submit = api.payroll.submitNotice.useMutation({ success: 'Als abgegeben vermerkt', onSuccess: () => (setTicking(null), setShown(null), setSelected(new Set())) })
  const drop = api.payroll.removeAsked.useMutation({ success: 'Entfernt', onSuccess: () => setShown(null) })
  if (!data) return <Spinner />
  const rows = data.filter((n) => (n.state === 'open') === (view === 'open'))
  const late = view === 'open' ? rows.filter((n) => n.cancels === null && n.due < localDay(n.createdAt)).length : 0
  const ids = [...selected].filter((id) => rows.some((r) => r.id === id)) as number[]
  const ready = ids.every((id) => rows.find((r) => r.id === id)?.gaps.length === 0)
  return (
    <>
      <Toolbar>
        <Segmented value={view} onChange={setView} label="Stand" items={[{ value: 'open', label: 'Offen' }, { value: 'done', label: 'Abgegeben' }]} />
        <Spacer />
        {maySubmit && view === 'open' && !ready && <span className="text-sm text-muted">In der Auswahl fehlen noch Angaben</span>}
        <Button icon={FileText} disabled={!ids.length} href={ids.length ? file(client.id, `notices?ids=${ids.join(',')}`) : undefined}>Blatt zum Eingeben</Button>
        <Button icon={Download} disabled={!ids.length} href={ids.length ? file(client.id, `notices?ids=${ids.join(',')}&format=csv`) : undefined}>CSV</Button>
        {maySubmit && view === 'open' && <Button look="primary" disabled={!ids.length || !ready} onClick={() => setTicking(ids)}>Abgegeben</Button>}
      </Toolbar>
      <Reviews mayWrite={mayWrite} />
      {late > 0 && <Callout title={`${plural(late, 'Meldung betrifft', 'Meldungen betreffen')} frühere Zeiten`}>Die Frist war bei der Entstehung schon vorbei. Daten haben sich nachträglich geändert, oder das Programm erkennt den Fall erst seit einer Aktualisierung. Prüfen Sie, ob Sie das schon auf anderem Weg gemeldet haben.</Callout>}
      <Card flush>
        <Table rows={rows} rowKey={(n) => n.id} onRow={setShown} selection={{ selected, onChange: setSelected }}
          empty={<Empty icon={FileCheck2} title={view === 'open' ? 'Keine Meldung offen' : 'Noch nichts abgegeben'}>{view === 'open' ? 'Bei Eintritt, Austritt, Kassenwechsel, langen Fehlzeiten und zum Jahresende entstehen die Meldungen von selbst.' : 'Hier stehen die Meldungen mit Datum und Ticket.'}</Empty>}
          columns={[
            { key: 'due', label: view === 'open' ? 'Bis' : 'Abgegeben', type: 'date', width: 120, value: (n) => n.submittedAt ?? n.due, render: (n) => <span className={cx(n.state === 'open' && n.due < today() && 'text-bad font-medium')}>{formatDate(n.submittedAt ?? n.due)}{n.state === 'open' && n.moved && <span className="block text-sm text-muted">{movedFrom(n.moved)}</span>}</span> },
            { key: 'name', label: 'Mitarbeiter', render: (n) => <><div>{n.name}</div><div className="text-sm text-muted">Nr. {n.number}</div></> },
            { key: 'title', label: 'Meldung', render: (n) => <><div>{n.reason} {n.title}</div><div className="text-sm text-muted">{n.fields.find(([k]) => k === 'Zeitraum' || k === 'Beginn')?.join(' ')}</div></> },
            { key: 'gaps', label: 'Stand', width: 200, value: (n) => n.gaps.length, render: (n) => (n.state !== 'open' ? <Badge tone={n.state === 'replaced' ? 'plain' : 'good'}>{n.state === 'replaced' ? 'später storniert' : (n.ticket ?? 'abgegeben')}</Badge> : n.gaps.length ? <Badge tone="bad">{plural(n.gaps.length, 'Angabe fehlt', 'Angaben fehlen')}</Badge> : <Badge>bereit</Badge>) },
          ]} />
      </Card>
      <SocialCertificates />
      {shown && (
        <Sheet open onClose={() => setShown(null)} title={`${shown.reason} ${shown.title}`} hint={`${shown.name}, bis ${formatDate(shown.due)}${shown.moved ? `, ${movedFrom(shown.moved)}` : ''}`} footer={<>{(shown.reason === '57' || shown.reason === '58') && shown.state === 'open' && mayWrite && <Button look="quiet" busy={drop.isPending} onClick={() => drop.mutate({ clientId: client.id, noticeId: shown.id })}>Wird nicht gebraucht</Button>}<Button icon={FileText} href={file(client.id, `notices?ids=${shown.id}`)}>Blatt zum Eingeben</Button>{maySubmit && shown.state === 'open' && <Button look="primary" disabled={shown.gaps.length > 0} onClick={() => setTicking([shown.id])}>Abgegeben</Button>}</>}>
          <div className="flex flex-col gap-4">
            {shown.gaps.length > 0 && shown.state === 'open' && <Callout tone="bad" title="Es fehlt noch"><ul>{shown.gaps.map((g) => <li key={g}>{g}</li>)}</ul></Callout>}
            <Facts items={shown.fields} />
          </div>
        </Sheet>
      )}
      {ticking && <SubmittedDialog title={plural(ticking.length, 'Meldung abgegeben', 'Meldungen abgegeben')} text="Eingegeben im SV-Meldeportal. Ändert sich danach etwas, entstehen Stornierung und neue Meldung von selbst." busy={submit.isPending} onClose={() => setTicking(null)} onSave={(v) => submit.mutate({ clientId: client.id, ids: ticking, ...v })} />}
    </>
  )
}

/** Notices that are out and that the program works out differently today. */
function Reviews({ mayWrite }: { mayWrite: boolean }) {
  const client = useClient()
  const { data } = api.payroll.noticeReviews.use({ clientId: client.id })
  const [open, setOpen] = useState(false)
  const decide = api.payroll.decideNoticeReview.useMutation({ success: 'Gespeichert' })
  if (!data?.length) return null
  return (
    <>
      <Callout tone="warn" title={`${plural(data.length, 'abgegebene Meldung sähe', 'abgegebene Meldungen sähen')} heute anders aus`} actions={<Button size="sm" onClick={() => setOpen(true)}>Ansehen</Button>}>Die Daten sind gleich geblieben, aber das Programm rechnet inzwischen anders. Es ändert nichts von selbst.</Callout>
      {open && (
        <Sheet open onClose={() => setOpen(false)} title="Heute anders gemeldet" hint="Entscheiden Sie für jede Person: stornieren und neu melden, oder so lassen">
          <div className="flex flex-col gap-4">
            {data.map((r) => (
              <Card key={r.ids[0]} title={r.name}>
                <div className="flex flex-col gap-3">
                  <Facts items={[['Gemeldet', <ul key="s">{r.sent.map((t) => <li key={t}>{t}</li>)}</ul>], ['Heute', r.wait ? `Steht erst fest, wenn ${r.wait} nachgerechnet ist: Dort wechselten mitten im Monat Versicherung und Entgelt. Wählen Sie die Person unter Lohnabrechnung, „Mehr“, „Festgeschriebene Monate prüfen“.` : r.now.length ? <ul key="n">{r.now.map((t) => <li key={t}>{t}</li>)}</ul> : 'Diese Meldung entfällt']]} />
                  {mayWrite && <div className="flex flex-wrap gap-2">{!r.wait && <Button size="sm" look="primary" busy={decide.isPending} onClick={() => decide.mutate({ clientId: client.id, ids: r.ids, correct: true })}>Stornieren und neu melden</Button>}<Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ clientId: client.id, ids: r.ids, correct: false })}>So lassen</Button></div>}
                </div>
              </Card>
            ))}
          </div>
        </Sheet>
      )}
    </>
  )
}
