import { useState } from 'react'
import { HandCoins } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { newClaimNote } from '~/core/payroll/aag.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Dialog, Empty, Facts, Field, Output, Select, Sheet, Spinner, Table } from '../../kit/index.ts'
import { ClaimForm } from './ClaimForm.tsx'
import { file, plural, SubmittedDialog } from './parts.tsx'

type Row = Out<'payroll', 'levyClaims'>[number]
const decisions = { full: ['erstattet', 'good'], part: ['zum Teil', 'warn'], none: ['abgelehnt', 'bad'] } as const
const states = { open: ['offen', 'plain'], submitted: ['beantragt', 'good'], changed: ['geändert', 'warn'], gone: ['entfallen', 'warn'], cancelling: ['Stornierung offen', 'accent'] } as const
const keyOf = (r: Row) => [r.employeeId, r.month, r.type, r.start, r.filed && r.state !== 'open' ? r.filed.id : ''].join(' ')
const period = (r: Pick<Row, 'from' | 'to'>) => `${formatDate(r.from)} bis ${formatDate(r.to)}`
const lost = (r: Row) => (r.unit === 'hours' ? `${r.days.toLocaleString('de-DE')} Stunden` : r.unit === 'workdays' ? plural(r.days, 'Arbeitstag', 'Arbeitstage') : plural(r.days, 'Kalendertag', 'Kalendertage'))

/** Asked once: claims that went out before the program kept a record of them. */
function OldClaims() {
  const client = useClient()
  const { data } = api.payroll.oldLevyClaims.use({ clientId: client.id })
  const [until, setUntil] = useState<string | null>(null)
  const note = api.payroll.noteOldLevyClaims.useMutation({ success: 'Als beantragt vermerkt', onSuccess: () => setUntil(null) })
  if (!data?.length) return null
  const chosen = data.filter((m) => until !== null && m.month <= until)
  const sum = (key: 'count' | 'refund') => chosen.reduce((n, m) => n + m[key], 0)
  return (
    <>
      <Callout tone="warn" title="Haben Sie ältere Anträge schon gestellt?" actions={<Button size="sm" onClick={() => setUntil(data.at(-2)!.month)}>Vermerken</Button>}>{`Hier ist noch kein Antrag als beantragt vermerkt, offen sind Monate ab ${formatMonth(data[0]!.month)}. Frühere Versionen haben das nicht festgehalten. Vermerken Sie die gestellten in einem Schritt, damit keiner doppelt hinausgeht.`}</Callout>
      {until !== null && (
        <Dialog open onClose={() => setUntil(null)} title="Schon gestellte Anträge" size="sm" footer={<><Button onClick={() => setUntil(null)}>Abbrechen</Button><Button look="primary" busy={note.isPending} onClick={() => note.mutate({ clientId: client.id, until })}>Als beantragt vermerken</Button></>}>
          <div className="flex flex-col gap-4">
            <Field label="Alle bis einschließlich"><Select value={until} onChange={(m) => m && setUntil(m)} options={data.map((m) => ({ value: m.month, label: formatMonth(m.month) }))} /></Field>
            <p className="text-muted">{`${plural(sum('count'), 'Antrag', 'Anträge')} über ${formatEuro(sum('refund'))}. Einzelne nehmen Sie in der Zeile mit „Vermerk zurücknehmen“ wieder heraus.`}</p>
          </div>
        </Dialog>
      )}
    </>
  )
}

/** What the health insurers pay back for sickness (U1) and maternity (U2). */
export function LevyTab({ year }: { year: number }) {
  const client = useClient()
  const maySubmit = useCan('lohn:commit')
  const mayWrite = useCan('lohn:write')
  const { data } = api.payroll.levyClaims.use({ clientId: client.id, year })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [shown, setShown] = useState<string | null>(null)
  const [ticking, setTicking] = useState<Row[] | null>(null)
  const [closing, setClosing] = useState<Row | null>(null)
  const [noting, setNoting] = useState<Row | null>(null)
  const done = () => (setTicking(null), setClosing(null), setShown(null), setSelected(new Set()))
  const submit = api.payroll.submitLevyClaims.useMutation({ success: 'Als beantragt vermerkt', onSuccess: done })
  const cancel = api.payroll.cancelLevyClaim.useMutation({ success: 'Stornierung vorbereitet' })
  const close = api.payroll.closeLevyCancellation.useMutation({ success: 'Als storniert vermerkt', onSuccess: done })
  const keep = api.payroll.keepLevyClaim.useMutation({ success: 'Bleibt, wie er ist' })
  const reopen = api.payroll.reopenLevyClaim.useMutation({ success: 'Zurückgenommen', onSuccess: done })
  if (!data) return <Spinner />
  const row = data.find((r) => keyOf(r) === shown)
  const open = data.filter((r) => r.state === 'open' && selected.has(keyOf(r)))
  const changed = data.filter((r) => r.state === 'changed' || r.state === 'gone')
  const id = row?.filed ? { clientId: client.id, id: row.filed.id } : null
  return (
    <>
      <p className="text-muted">Die Krankenkasse erstattet auf Antrag einen Teil der Entgeltfortzahlung (U1) und die Kosten bei Mutterschaft (U2). Der Anspruch verjährt nach vier Jahren.</p>
      {maySubmit && <OldClaims />}
      {changed.length > 0 && <Callout tone="warn" title={plural(changed.length, 'Antrag stimmt nicht mehr', 'Anträge stimmen nicht mehr')}>Zeitraum oder Betrag haben sich nach dem Antrag geändert. Öffnen Sie die Zeile und entscheiden Sie: stornieren und neu beantragen, oder so lassen.</Callout>}
      <Card flush title={`Erstattungen ${year}`} actions={data.length > 0 && <div className="flex gap-2">{maySubmit && <Button size="sm" disabled={!open.length} onClick={() => setTicking(open)}>Beantragt</Button>}<Output size="sm" files={[{ label: 'Excel', href: file(client.id, `levies?year=${year}`) }]} /></div>}>
        <Table rows={data} rowKey={keyOf} onRow={(r) => setShown(keyOf(r))} {...(maySubmit ? { selection: { selected, onChange: setSelected } } : {})} empty={<Empty icon={HandCoins} title="Nichts zu erstatten">Sobald ein Monat mit Krankheitstagen oder Mutterschutz festgeschrieben ist, steht der Betrag hier.</Empty>} columns={[
          { key: 'month', label: 'Monat', width: 130, render: (r) => formatMonth(r.month) }, { key: 'name', label: 'Mitarbeiter', render: (r) => <><div>{r.name}</div><div className="text-sm text-muted">{r.insurer}</div></> },
          { key: 'kind', label: '', width: 50, render: (r) => <Badge>{r.kind}</Badge> }, { key: 'from', label: 'Zeitraum', wide: true, render: (r) => <><div>{period(r)}</div><div className="text-sm text-muted">{r.reason}, {lost(r)}</div></> },
          { key: 'pay', label: 'Entgelt', type: 'money', width: 110, wide: true }, { key: 'refund', label: 'Erstattung', type: 'money', width: 120, total: true },
          { key: 'state', label: 'Stand', width: 150, render: (r) => <Badge tone={r.decision && r.state === 'submitted' ? decisions[r.decision][1] : states[r.state][1]}>{r.decision && r.state !== 'cancelling' ? decisions[r.decision][0] : states[r.state][0]}</Badge> },
        ]} />
      </Card>
      {row && (
        <Sheet open onClose={() => setShown(null)} title={row.reason} hint={`${row.name}, ${period(row)}`} footer={<>
          {mayWrite && row.type !== 'maternity' && (row.state === 'open' || row.state === 'changed') && <Button onClick={() => setNoting(row)}>Angaben</Button>}
          {maySubmit && row.state === 'open' && <Button look="primary" onClick={() => setTicking([row])}>Beantragt</Button>}
          {mayWrite && id && row.state === 'submitted' && !row.filed!.byFile && <Button busy={reopen.isPending} onClick={() => reopen.mutate(id)}>Vermerk zurücknehmen</Button>}
          {mayWrite && id && (row.state === 'changed' || row.state === 'gone') && <Button busy={keep.isPending} onClick={() => keep.mutate(id)}>So lassen</Button>}
          {mayWrite && id && row.state !== 'open' && row.state !== 'cancelling' && <Button look={row.state === 'submitted' ? 'plain' : 'primary'} busy={cancel.isPending} onClick={() => cancel.mutate(id)}>{row.state === 'changed' ? 'Stornieren und neu beantragen' : 'Stornieren'}</Button>}
          {mayWrite && id && row.state === 'cancelling' && <Button busy={reopen.isPending} onClick={() => reopen.mutate(id)}>Doch nicht stornieren</Button>}
          {maySubmit && row.state === 'cancelling' && <Button look="primary" onClick={() => setClosing(row)}>Storniert</Button>}
        </>}>
          <div className="flex flex-col gap-4">
            {row.noPeriod && <Callout tone="warn" title="Beginn und Ende fehlen">Bitte die Fehlzeit „Beschäftigungsverbot“ eintragen. Ohne sie steht hier der ganze Monat.</Callout>}
            {row.offHours === null && <Callout tone="warn" title="Kurzarbeit und Krankheit im selben Monat">Der Betrag ist geschätzt. Bitte tragen Sie unter „Angaben“ ein, wie viele Ausfallstunden auf die Krankheitstage fallen.</Callout>}
            {row.state === 'changed' && <Callout tone="warn" title="Nach dem Antrag geändert">{`Beantragt sind ${formatEuro(row.filed!.refund)} für ${period(row.filed!)}, heute ergeben sich ${formatEuro(row.refund)} für ${period(row)}.`}</Callout>}
            {row.state === 'gone' && <Callout tone="warn" title="Der Anspruch ist entfallen">Für diese Zeit ergibt sich keine Erstattung mehr. Bitte stornieren Sie den Antrag.</Callout>}
            {row.state === 'cancelling' && <Callout tone="accent" title="Stornierung offen">{row.filed!.byFile ? 'Sie steht unter „Dateien“ beim Monat bereit. Wenn Sie den Antrag im SV-Meldeportal stornieren, vermerken Sie es hier.' : 'Der Antrag kam von Hand in das SV-Meldeportal, bitte stornieren Sie ihn auch dort und vermerken es hier.'}</Callout>}
            <Facts items={[
              ['Krankenkasse', row.insurer], ['Ausfallzeit', row.days ? lost(row) : null], ['Letzter Arbeitstag', row.lastWorked ? formatDate(row.lastWorked) : null], ['Fortgezahltes Entgelt', formatEuro(row.pay)], ['Arbeitgeberanteile darauf', row.shares ? formatEuro(row.shares) : null], ['Beiträge des Betriebs zur Betriebsrente', row.pension ? formatEuro(row.pension) : null],
              ['Erstattungssatz', `${row.percent.toLocaleString('de-DE')} %`], ['Erstattung', formatEuro(row.refund)], ['Beantragt', row.filed && `${formatDate(row.filed.submittedAt)}${row.filed.ticket ? `, ${row.filed.ticket}` : ''}`], ['Entscheidung', row.decision && decisions[row.decision][0]],
            ]} />
          </div>
        </Sheet>
      )}
      {noting && <ClaimForm who={noting.name} claim={{ employeeId: noting.employeeId, month: noting.month, kind: noting.type, start: noting.start, note: noting.note ?? newClaimNote, offHours: noting.offHours }} onClose={() => setNoting(null)} />}
      {ticking && <SubmittedDialog title={plural(ticking.length, 'Antrag abgegeben', 'Anträge abgegeben')} text="Eingegeben im SV-Meldeportal. Ändern sich danach Zeitraum oder Betrag, sagt es Ihnen diese Liste." busy={submit.isPending} onClose={() => setTicking(null)} onSave={(v) => submit.mutate({ clientId: client.id, keys: ticking.map((r) => ({ employeeId: r.employeeId, month: r.month, kind: r.type, start: r.start })), ...v })} />}
      {closing?.filed && <SubmittedDialog title="Antrag storniert" text="Storniert im SV-Meldeportal." busy={close.isPending} onClose={() => setClosing(null)} onSave={(v) => close.mutate({ clientId: client.id, id: closing.filed!.id, ...v })} />}
    </>
  )
}
