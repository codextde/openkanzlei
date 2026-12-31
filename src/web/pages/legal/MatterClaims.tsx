import { type ReactNode, useMemo, useState } from 'react'
import { FileText, Gavel, Landmark, PenLine, Plus, ReceiptEuro } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { type ClaimLine, claimStatement, interestModes, paymentPlan } from '~/core/legal/claim.ts'
import { titleKinds } from '~/core/legal/labels.ts'
import { limitationKinds } from '~/core/legal/periods.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Card, confirm, Empty, Facts, Select, Spacer, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import { useParam } from '../practice/parts.tsx'
import { EntryDialog, NewClaim, PlanDialog } from './ClaimForms.tsx'
import { ClaimSettings } from './ClaimSettings.tsx'
import { CourtOrder } from './CourtOrder.tsx'
import { BailiffBillDialog } from './BailiffCosts.tsx'
import { EnforcementSheet } from './EnforcementForm.tsx'
import { Enforcements } from './Enforcements.tsx'
import type { MatterData, TabProps } from './Matter.tsx'

export type ClaimData = Out<'legal', 'claim'>
type Entry = ClaimData['entries'][number]

export function MatterClaims({ matter, mayWrite }: TabProps) {
  const [param, setParam] = useParam('forderung')
  const [adding, setAdding] = useState(false)
  const id = matter.claims.find((c) => c.id === Number(param))?.id ?? matter.claims[0]?.id
  const { data } = api.legal.claim.use(id ? { id } : false, { keepPrevious: false })
  const add = mayWrite && <Button size="sm" icon={Plus} look={id ? 'plain' : 'primary'} onClick={() => setAdding(true)}>Forderung</Button>
  return (
    <>
      {!id ? <Card><Empty title="Kein Forderungskonto" action={add}>Hauptforderung, Kosten und Zahlungen eintragen; Zinsen und Anrechnung rechnet OpenKanzlei.</Empty></Card> : !data ? <Spinner /> : <Account key={id} matter={matter} claim={data} mayWrite={mayWrite} choose={matter.claims.length > 1 && <Select aria-label="Forderung" className="w-80!" value={id} onChange={(v) => setParam(String(v))} options={matter.claims.map((c) => ({ value: c.id, label: c.title }))} />} add={add} />}
      {adding && <NewClaim matter={matter} onClose={() => setAdding(false)} onDone={(v) => (setAdding(false), setParam(String(v)))} />}
    </>
  )
}

function Account({ matter, claim, mayWrite, choose, add }: { matter: MatterData; claim: ClaimData; mayWrite: boolean; choose: ReactNode; add: ReactNode }) {
  const [entry, setEntry] = useState<Entry | Entry['kind'] | null>(null)
  const [open, setOpen] = useState<'plan' | 'settings' | 'order' | 'bailiff' | null>(null)
  const [enforcing, setEnforcing] = useState<'bailiff' | 'attachment' | null>(null)
  const s = useMemo(() => claimStatement(claim.entries, today(), claim.creditOrder), [claim])
  const plan = claim.plan && paymentPlan(claim.entries, claim.plan.first, claim.plan.monthly, today(), claim.creditOrder)
  const save = api.legal.saveClaim.useMutation({ success: 'Gespeichert' })
  const paper = (name: string) => fileUrl(`legal/matters/${claim.matterId}/claims/${claim.id}/${name}`)
  const stop = async () => (await confirm({ title: 'Beitreibung einstellen?', text: 'Das Konto bleibt in der Akte. Die Verjährung wird nicht mehr überwacht.', action: 'Einstellen' })) && save.mutate({ id: claim.id, status: 'stopped' })
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">{choose || <h2 className="text-lg font-semibold">{claim.title}</h2>}{claim.status !== 'open' && <Badge tone={claim.status === 'paid' ? 'good' : 'plain'}>{claim.status === 'paid' ? 'bezahlt' : 'eingestellt'}</Badge>}<Spacer />{add}</div>
      <Stats>
        <Stat label="Offen heute" value={formatEuro(s.total)} delta={s.perDay ? `je Tag ${formatEuro(s.perDay)} Zinsen` : undefined} /><Stat label="Hauptforderung" value={formatEuro(s.principal)} /><Stat label="Zinsen" value={formatEuro(s.interest)} /><Stat label="Kosten" value={formatEuro(s.costs)} /><Stat label="Schon gezahlt" value={formatEuro(s.paid)} delta={s.surplus ? `${formatEuro(s.surplus)} zu viel` : undefined} />
      </Stats>
      <div className="grid gap-4 items-start xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid gap-4 min-w-0">
          <Enforcements matter={matter} mayWrite={mayWrite} />
          <Card title="Konto" flush actions={<><Button size="sm" icon={FileText} href={paper('konto')}>PDF</Button>{mayWrite && <><Button size="sm" icon={Plus} onClick={() => setEntry('cost')}>Kosten</Button><Button size="sm" look="primary" icon={Plus} onClick={() => setEntry('payment')}>Zahlung</Button></>}</>}>
            <Table<ClaimLine & { key: number }> rows={s.lines.map((l, key) => ({ ...l, key }))} rowKey={(l) => l.key} rowClass={(l) => (l.kind === 'accrued' ? 'text-muted' : undefined)} columns={[
              { key: 'date', label: 'Datum', type: 'date', sortable: false }, { key: 'text', label: 'Vorgang', sortable: false }, { key: 'amount', label: 'Betrag', type: 'money', sortable: false },
              { key: 'costs', label: 'Kosten', type: 'money', wide: true, sortable: false, value: (l) => l.costs || null }, { key: 'interest', label: 'Zinsen', type: 'money', wide: true, sortable: false, value: (l) => l.interest || null }, { key: 'principal', label: 'Hauptforderung', type: 'money', wide: true, sortable: false, value: (l) => l.principal || null }, { key: 'balance', label: 'Offen', type: 'money', sortable: false },
            ]} />
          </Card>
          <Card title="Eingetragene Posten" flush actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setEntry('principal')}>Posten</Button>}>
            <Table<Entry> rows={claim.entries} rowKey={(e) => e.id} onRow={mayWrite ? setEntry : undefined} columns={[{ key: 'date', label: 'Datum', type: 'date' }, { key: 'text', label: 'Posten' }, { key: 'interest', label: 'Verzinst', wide: true, value: (e) => (e.interest === 'none' ? '' : `${e.interest === 'fixed' ? `${e.rate?.toLocaleString('de-DE')} %` : interestModes[e.interest]} seit ${formatDate(e.interestFrom ?? e.date)}`) }, { key: 'amount', label: 'Betrag', type: 'money', value: (e) => (e.kind === 'payment' ? -e.amount : e.amount) }]} />
          </Card>
          {plan && claim.plan && (
            <Card title={`Raten: ${formatEuro(claim.plan.monthly)} im Monat`} flush actions={mayWrite && <Button size="sm" onClick={() => setOpen('plan')}>Ändern</Button>}>
              <Table rows={plan.rates} rowKey={(r) => r.no} height="320px" columns={[{ key: 'no', label: 'Rate', width: 70, sortable: false }, { key: 'date', label: 'Fällig', type: 'date', sortable: false }, { key: 'amount', label: 'Betrag', type: 'money', sortable: false }, { key: 'rest', label: 'Danach offen', type: 'money', sortable: false }]} />
            </Card>
          )}
        </div>
        <div className="grid gap-4 min-w-0">
          <Card title="Grundlage" actions={mayWrite && <Button size="sm" look="quiet" icon={PenLine} aria-label="Grundlage bearbeiten" onClick={() => setOpen('settings')} />}>
            <Facts items={[
              ['Schuldner', claim.debtors.find((d) => d.id === claim.debtorId)?.name ?? 'fehlt'], ['Grund', claim.reason ?? 'fehlt'], ['Titel', claim.titleKind ? `${titleKinds[claim.titleKind]} vom ${formatDate(claim.titleDate)}` : 'keiner'],
              ['Verjährt am', claim.limitationEnd === null ? 'gehemmt' : <span key="l">{formatDate(claim.limitationEnd)}<span className="block text-sm text-muted">{limitationKinds[claim.limitation].label}, {limitationKinds[claim.limitation].law}</span></span>],
            ]} />
          </Card>
          <Card title="Beitreiben">
            <div className="grid gap-2">
              {mayWrite && claim.status === 'open' && (claim.titleKind ? <><Button look="primary" icon={Gavel} onClick={() => setEnforcing('bailiff')}>Gerichtsvollzieher beauftragen</Button><Button icon={Landmark} onClick={() => setEnforcing('attachment')}>Konto, Lohn oder Forderung pfänden</Button><Button icon={ReceiptEuro} onClick={() => setOpen('bailiff')}>Kosten des Gerichtsvollziehers</Button></> : <Button look={claim.orderServed ? 'plain' : 'primary'} icon={FileText} onClick={() => setOpen('order')}>Mahnbescheid beantragen</Button>)}
              {claim.orderServed && !claim.titleKind && <Button look="primary" icon={FileText} href={paper('vollstreckungsbescheid')}>Datenblatt Vollstreckungsbescheid</Button>}
              {mayWrite && !claim.plan && claim.status === 'open' && <Button onClick={() => setOpen('plan')}>Raten vereinbaren</Button>}
              <Button href="/rechner?r=pfaendung">Pfändbaren Lohn berechnen</Button>
              {mayWrite && (claim.status === 'open' ? <Button look="quiet" onClick={() => void stop()}>Einstellen</Button> : <Button look="quiet" onClick={() => save.mutate({ id: claim.id, status: 'open' })}>Wieder aufnehmen</Button>)}
            </div>
            {!claim.titleKind && <p className="text-sm text-muted mt-3">{claim.orderServed ? 'Kommt kein Widerspruch, beantragen Sie den Vollstreckungsbescheid. Danach den Titel unter Grundlage eintragen.' : 'Für die Vollstreckung braucht es einen Titel. Ist er da, bitte unter Grundlage eintragen.'}</p>}
          </Card>
        </div>
      </div>
      {entry && <EntryDialog claim={claim} entry={typeof entry === 'string' ? null : entry} kind={typeof entry === 'string' ? entry : entry.kind} onClose={() => setEntry(null)} />}
      {open === 'plan' && <PlanDialog claim={claim} onClose={() => setOpen(null)} />}
      {open === 'bailiff' && <BailiffBillDialog claimId={claim.id} onClose={() => setOpen(null)} />}
      {open === 'order' && <CourtOrder claim={claim} matter={matter} onClose={() => setOpen(null)} />}
      {enforcing && <EnforcementSheet matter={matter} claimId={claim.id} kind={enforcing} onClose={() => setEnforcing(null)} />}
      {open === 'settings' && <ClaimSettings claim={claim} onClose={() => setOpen(null)} />}
    </>
  )
}
