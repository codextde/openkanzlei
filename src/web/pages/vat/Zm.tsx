import { Download, MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { formatEuro, formatWhole } from '~/core/money.ts'
import { periodLabel } from '~/core/vat/periods.ts'
import { zmIssues, zmKinds } from '~/core/vat/zm.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Facts, Menu, Page, Spinner, Table, Tabs, toast } from '../../kit/index.ts'
import { FilingSheet } from '../elster/FilingSheet.tsx'
import { Muted, rhythmOf, Sides, StateBadge, Strip, useCheck, useChosen, useVatYear } from './parts.tsx'
import { SettingsDialog } from './SettingsDialog.tsx'
import { VatIds } from './VatIds.tsx'
import { VatIdSheet } from './VatIdSheet.tsx'

type Detail = Out<'vat', 'zm'>

export default function Zm() {
  const client = useClient()
  const year = useVatYear()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const { data } = api.vat.zmYear.use(client.vatMethod === 'none' ? false : { clientId: client.id, year })
  const items = data?.map((p) => ({ ...p, amount: p.total }))
  const [chosen, choose] = useChosen(items, rhythmOf(items?.[0]?.period))
  const [filing, setFiling] = useState<number | null>(null)
  const [settings, setSettings] = useState(false)
  const [proofs, setProofs] = useState<string | true | null>(null)
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'nummern' ? 'nummern' : 'meldung'
  if (client.vatMethod === 'none') return <Page title="Zusammenfassende Meldung"><Empty title="Für Kleinunternehmer entfällt die Meldung">Wer die Kleinunternehmer-Regelung nutzt, gibt keine Zusammenfassende Meldung ab (§ 18a Abs. 4 UStG).</Empty></Page>
  const any = items?.some((i) => i.state !== 'none')
  return (
    <Page title={`Zusammenfassende Meldung ${year}`} hint="Lieferungen und Leistungen an Unternehmen in anderen EU-Staaten"
      actions={tab === 'meldung' && <Menu trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Funktionen" />} items={[
        { label: 'Eine USt-IdNr. prüfen', onSelect: () => setProofs(true) },
        mayWrite && { label: 'Einstellungen', onSelect: () => setSettings(true) },
      ]} />}>
      <Tabs value={tab} onChange={(t) => setParams(t === 'nummern' ? { tab: t } : {}, { replace: true })} items={[{ value: 'meldung', label: 'Meldung' }, { value: 'nummern', label: 'USt-IdNrn. der Kunden' }]} />
      {tab === 'nummern' ? <VatIds /> : !items ? <Spinner /> : !any ? (
        <Card><Empty title={`${year} gibt es nichts zu melden`}>Sobald Umsätze an Unternehmen in anderen EU-Staaten gebucht sind, erscheinen sie hier von selbst.</Empty></Card>
      ) : (
        <>
          <Strip whole items={items} value={chosen} onChange={choose} />
          {chosen && <PeriodView key={chosen} period={chosen} mayWrite={mayWrite} onFiling={setFiling} onProof={setProofs} onMany={() => setParams({ tab: 'nummern' }, { replace: true })} />}
        </>
      )}
      {filing && <FilingSheet clientId={client.id} id={filing} onClose={() => setFiling(null)} />}
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
      {proofs && <VatIdSheet vatId={proofs === true ? null : proofs} onClose={() => setProofs(null)} />}
    </Page>
  )
}

function PeriodView({ period, mayWrite, onFiling, onProof, onMany }: { period: string; mayWrite: boolean; onFiling: (id: number) => void; onProof: (vatId: string) => void; onMany: () => void }) {
  const client = useClient()
  const { data: d, refetch } = api.vat.zm.use({ clientId: client.id, period }, { keepPrevious: false })
  const open = useCheck(client.id, onFiling)
  const prepare = api.vat.prepareZm.useMutation({ onSuccess: (r) => open(r.filingId) })
  const queue = api.vat.queueVatIds.useMutation({ success: (r) => `${r.queued} Nummern werden nacheinander geprüft.`, onSuccess: onMany })
  const [checking, setChecking] = useState(false)
  if (!d) return <Spinner />
  const fresh = d.rows.filter((r) => !r.check)
  const checkAll = async () => {
    // A few are answered while one waits; many go on the list, which keeps to the pace of the BZSt.
    if (new Set(fresh.map((r) => r.vatId)).size > 10) return queue.mutate({ clientId: client.id, which: 'open' })
    setChecking(true)
    let bad = 0
    try {
      for (const vatId of new Set(fresh.map((r) => r.vatId))) if ((await api.vat.checkVatId.call({ clientId: client.id, vatId, service: 'evatr' })).result === 'invalid') bad++
      toast(bad ? `${bad} ${bad === 1 ? 'Nummer ist' : 'Nummern sind'} nicht gültig.` : 'Alle Nummern sind gültig.', bad ? 'bad' : 'plain')
    } catch (error) {
      toast((error as Error).message, 'bad')
    } finally {
      setChecking(false)
      void refetch()
    }
  }
  const canPrepare = mayWrite && !d.closed && d.issues === 0 && (d.state === 'ready' || d.state === 'changed')
  const compared = d.reconcile.filter((r) => r.declared !== 0 || r.reported !== 0)
  return (
    <Sides side={
      <>
        <Card title={periodLabel(period)} actions={<StateBadge state={d.state} due={d.due} />}>
          <div className="grid gap-3">
            <Facts items={[['Summe', <strong key="s" className="tabular-nums">{formatWhole(d.total)} €</strong>], ['Fällig', formatDate(d.due)], ['Abgegeben', d.filed ? formatDate(d.filed.at) : null], ['Ticket', d.filed?.reference ? <span key="t" className="text-sm break-all">{d.filed.reference}</span> : null]]} />
            <div className="flex flex-wrap gap-2">
              {canPrepare && <Button look="primary" busy={prepare.isPending} onClick={() => prepare.mutate({ clientId: client.id, period })}>{d.state === 'changed' ? 'Berichtigen' : 'Vorbereiten'}</Button>}
              {d.state === 'prepared' && d.filingId && <Button look="primary" onClick={() => onFiling(d.filingId!)}>Prüfen und abgeben</Button>}
              {(d.state === 'filed' || d.state === 'corrected' || d.state === 'unclear') && d.filingId && <Button onClick={() => onFiling(d.filingId!)}>Übermittlung ansehen</Button>}
              {d.lines > 0 && d.issues === 0 && !d.closed && <Button icon={Download} href={fileUrl(`vat/${client.id}/zm/${period}/csv`)}>CSV für das BZSt</Button>}
            </div>
          </div>
        </Card>
        {compared.length > 0 && (
          <Card flush title="Abgleich mit der Voranmeldung" className="overflow-hidden">
            <Table rows={compared} rowKey={(r) => r.kz} columns={[
              { key: 'kind', label: 'Art', sortable: false, render: (r) => `${zmKinds[r.kind]} (Kz ${r.kz})` },
              { key: 'reported', label: 'Meldung', type: 'number', width: 90, sortable: false, className: 'tabular-nums', render: (r) => formatWhole(r.reported) },
              { key: 'difference', label: 'Differenz', type: 'number', width: 90, sortable: false, className: 'tabular-nums', render: (r) => (r.difference === 0 ? <span className="text-good">keine</span> : formatWhole(r.difference)) },
            ]} />
            {compared.some((r) => r.difference !== 0) && <p className="px-4 py-2.5 text-sm text-muted">Bis zu einem Euro je Kunde sind Rundung. Mehr deutet auf Umsätze ohne USt-IdNr. oder auf ein falsches Konto hin.</p>}
          </Card>
        )}
      </>
    }>
      <>
        {d.closed && <Callout title={`Enthält auch Umsätze: ${d.closed.name}`}>{d.closed.lines} {d.closed.lines === 1 ? 'Zeile' : 'Zeilen'} über {formatWhole(d.closed.amount)} € kommen aus Büchern, die Sie nicht sehen dürfen. Die Meldung nennt jeden Kunden. Vorbereiten und abgeben kann sie deshalb nur, wer Rechte bei allen Betrieben hat.</Callout>}
        {d.problems.length > 0 && <Problems problems={d.problems} />}
        <Card flush className="overflow-hidden" title="Zeilen der Meldung" actions={mayWrite && fresh.length > 0 && <Button size="sm" busy={checking} onClick={() => void checkAll()}>Nummern beim BZSt prüfen</Button>}>
          <Table rows={d.rows} rowKey={(r) => `${r.vatId}${r.kind}`} onRow={(r) => onProof(r.vatId)} empty={<p className="px-4 pb-4 text-muted">In diesem Zeitraum gibt es keine meldepflichtigen Umsätze. Eine Nullmeldung ist nicht nötig.</p>} columns={[
            { key: 'vatId', label: 'USt-IdNr.', width: 150, render: (r) => <span className="tabular-nums">{r.vatId}</span> },
            { key: 'partner', label: 'Kunde', wide: true },
            { key: 'kind', label: 'Art', width: 150, wide: true, render: (r) => zmKinds[r.kind] },
            { key: 'check', label: 'Bestätigt', width: 130, sortable: false, render: (r) => (r.check ? <Badge tone={r.check.result === 'valid' ? 'good' : 'bad'}>{r.check.result === 'valid' ? formatDate(r.check.at.slice(0, 10)) : 'ungültig'}</Badge> : <span className="text-faint">noch nicht</span>) },
            { key: 'amount', label: 'Betrag', type: 'number', width: 110, className: 'tabular-nums', value: (r) => r.amount, render: (r) => formatWhole(r.amount) },
          ]} />
        </Card>
        {d.correction.length > 0 && <Muted>Die Berichtigung enthält nur die {d.correction.length === 1 ? 'geänderte Zeile' : `${d.correction.length} geänderten Zeilen`} mit dem neuen Betrag. Ein Betrag von 0 löscht die Zeile.</Muted>}
      </>
    </Sides>
  )
}

function Problems({ problems }: { problems: Detail['problems'] }) {
  return (
    <Card flush className="overflow-hidden" title={problems.length === 1 ? 'Eine Buchung ohne gültige USt-IdNr.' : `${problems.length} Buchungen ohne gültige USt-IdNr.`}>
      <Table rows={problems} rowKey={(p) => p.entryId} columns={[
        { key: 'date', label: 'Datum', type: 'date', width: 96 }, { key: 'doc1', label: 'Beleg', width: 110, wide: true }, { key: 'partner', label: 'Kunde', render: (p) => p.partner ?? p.text }, { key: 'issue', label: 'Grund', sortable: false, render: (p) => zmIssues[p.issue] }, { key: 'base', label: 'Betrag', type: 'money', width: 110 },
      ]} />
      <div className="px-4 py-3 border-t border-line"><Callout tone="warn" actions={<Button size="sm" href="/adressen">Zu den Adressen</Button>}>Tragen Sie die Nummer beim Kunden ein. Sie gilt dann für alle seine Buchungen ohne eigene Nummer. Ohne Nummer ist eine Lieferung nicht steuerfrei ({formatEuro(problems.reduce((n, p) => n + p.base, 0))} betroffen).</Callout></div>
    </Card>
  )
}
