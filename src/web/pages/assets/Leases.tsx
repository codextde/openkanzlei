import { useState } from 'react'
import { FileSignature, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Dialog, Empty, Facts, Field, Fields, Form, Menu, Money, MoneyInput, NumberInput, Sheet, Spinner, Table, Tabs } from '../../kit/index.ts'
import { AssetAccountInput } from './AssetFields.tsx'
import { LeaseForm } from './LeaseForm.tsx'

export type LeaseDetail = Out<'assets', 'lease'>
export const ownerNames = { lessor: 'Leasinggeber', lessee: 'Leasingnehmer', unclear: 'nicht eindeutig' } as const
export const ownerTone = { lessor: 'good', lessee: 'warn', unclear: 'bad' } as const
export const everyNames = { 1: 'monatlich', 3: 'vierteljährlich', 6: 'halbjährlich', 12: 'jährlich' } as const

export function Leases({ onAdd }: { onAdd: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [openId, setOpenId] = useState<number | null>(null)
  const { data } = api.assets.leases.use({ clientId: client.id, fiscalYearId: year.id })
  if (!data) return <Spinner />
  if (!data.length) return <Card><Empty icon={FileSignature} title="Noch kein Leasingvertrag" action={mayWrite && <Button look="primary" onClick={onAdd}>Vertrag anlegen</Button>}>Aus den Vertragsdaten ergibt sich nach den Leasingerlassen, wer den Gegenstand bilanziert, und was im Anhang als Verpflichtung steht.</Empty></Card>
  return (
    <>
      <Card flush>
        <Table rows={data} rowKey={(l) => l.id} onRow={(l) => setOpenId(l.id)} current={openId} columns={[
          { key: 'name', label: 'Vertrag', render: (l) => <div className="py-1.5 min-w-36"><div className="font-medium">{l.name}</div><div className="text-sm text-muted">{l.lessor}{l.contractNo && ` · ${l.contractNo}`}</div></div> },
          { key: 'end', label: 'Läuft bis', type: 'date', wide: true },
          { key: 'payment', label: 'Rate netto', type: 'money', wide: true },
          { key: 'every', label: '', wide: true, value: (l) => everyNames[l.every], className: 'text-muted' },
          { key: 'owner', label: 'Bilanziert beim', wide: true, render: (l) => (l.treatment === 'lessee' ? <Badge tone="accent">Leasingnehmer, aktiviert</Badge> : <Badge tone={ownerTone[l.owner]}>{ownerNames[l.owner]}</Badge>) },
          { key: 'perYear', label: `Aufwand ${year.name}`, type: 'money', total: true, wide: true, value: (l) => (l.treatment === 'lessor' ? l.perYear : null) },
          { key: 'obligation', label: 'Noch zu zahlen', type: 'money', value: (l) => l.obligation?.total ?? null, total: true },
        ]} />
      </Card>
      {openId && <LeaseSheet key={openId} id={openId} onClose={() => setOpenId(null)} />}
    </>
  )
}

function LeaseSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [tab, setTab] = useState<'vertrag' | 'raten' | 'ifrs'>('vertrag')
  const [dialog, setDialog] = useState<'edit' | 'capitalise' | null>(null)
  const { data } = api.assets.lease.use({ clientId: client.id, id, fiscalYearId: year.id }, { keepPrevious: false })
  const remove = api.assets.removeLease.useMutation({ success: 'Vertrag gelöscht', onSuccess: onClose })
  if (!data) return <Sheet open size="lg" title="Leasingvertrag" onClose={onClose}><Spinner /></Sheet>
  const { lease, classification: c, obligation, special } = data
  const mine = lease.treatment === 'lessee'
  return (
    <Sheet open size="lg" onClose={onClose} title={lease.name} hint={`${lease.lessor}${lease.contractNo ? ` · Vertrag ${lease.contractNo}` : ''}`}
      footer={mayWrite && (
        <>
          <Menu align="start" trigger={(p) => <Button {...p} icon={MoreHorizontal} aria-label="Weitere Aktionen" />} items={[
            !mine && { label: 'Im Anlagevermögen aktivieren', onSelect: () => setDialog('capitalise') },
            { label: 'Löschen', icon: Trash2, danger: true, disabled: mine, onSelect: async () => { if (await confirm({ title: 'Vertrag löschen?', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id }) } },
          ]} />
          <span className="flex-1" />
          <Button icon={Pencil} onClick={() => setDialog('edit')}>Bearbeiten</Button>
        </>
      )}>
      <Tabs value={tab} onChange={setTab} items={[{ value: 'vertrag', label: 'Vertrag' }, { value: 'raten', label: `Raten ${year.name}` }, { value: 'ifrs', label: 'IFRS 16' }]} />
      <div className="pt-4 grid grid-cols-1 gap-5">
        {tab === 'vertrag' && (
          <>
            <Callout tone={mine ? 'accent' : ownerTone[c.owner] === 'good' ? 'good' : 'warn'} title={mine ? 'Der Gegenstand ist im Anlagevermögen aktiviert' : c.owner === 'unclear' ? 'Die Zurechnung ist nicht eindeutig' : `Der ${ownerNames[c.owner]} bilanziert den Gegenstand`}>
              {c.reasons.join(' ')}
              <div className="mt-1 text-sm text-faint">{c.source}</div>
            </Callout>
            {!mine && c.owner === 'lessee' && <p className="text-sm text-muted">Wird der Gegenstand Ihnen zugerechnet, gehört er mit der Leasingschuld in die Bilanz. Das erledigt „Im Anlagevermögen aktivieren“.</p>}
            <Facts items={[
              ['Gegenstand', lease.object], ['Grundmietzeit', `${formatDate(lease.start)} bis ${formatDate(data.end)}, ${lease.months} Monate`], ['Rate netto', `${formatEuro(lease.payment)} ${everyNames[lease.every]}`], ['Sonderzahlung netto', lease.special ? formatEuro(lease.special) : null],
              ['Aufwandskonto', lease.account], ['Kostenstelle', lease.cost1], ['Restwert', lease.terms.residual !== null ? formatEuro(lease.terms.residual) : null], ['Zinssatz im Vertrag', data.implied ? `${data.implied.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %` : null], ['Notiz', lease.notes],
            ]} />
            {!mine && (
              <div>
                <h3 className="font-semibold mb-1.5">Verpflichtungen am {formatDate(year.end)}</h3>
                <Facts items={[['bis 1 Jahr', <Money key="1" cents={obligation.upTo1} euro />], ['1 bis 5 Jahre', <Money key="5" cents={obligation.from1To5} euro />], ['über 5 Jahre', <Money key="9" cents={obligation.over5} euro />], ['Zusammen', <strong key="t"><Money cents={obligation.total} euro /></strong>]]} />
                <p className="mt-1.5 text-sm text-muted">Angabe im Anhang nach § 285 Nr. 3a HGB, nicht in der Bilanz.</p>
              </div>
            )}
          </>
        )}
        {tab === 'raten' && (
          <>
            {special && <Callout tone="plain" title={`Sonderzahlung: ${formatEuro(special.year)} gehören in ${year.name}`}>{special.booked === special.year ? 'Der Anteil ist gebucht.' : `Davon sind ${formatEuro(special.booked)} gebucht. Den Rest bucht der Abschreibungslauf.`} Für spätere Jahre bleiben {formatEuro(special.open)} abgegrenzt.</Callout>}
            {!special && lease.special > 0 && !mine && <p className="text-sm text-muted">Die Sonderzahlung ist bei der Einnahmenüberschussrechnung sofort abziehbar, weil der Vertrag höchstens fünf Jahre läuft (§ 11 Abs. 2 Satz 3 EStG).</p>}
            <div className="border border-line rounded-lg overflow-hidden">
              <Table rows={data.payments} rowKey={(p) => p.date} empty={<p className="px-4 py-5 text-muted">In {year.name} ist keine Rate fällig.</p>} columns={[
                { key: 'date', label: 'Fällig', type: 'date', sortable: false },
                { key: 'amount', label: 'Rate netto', type: 'money', sortable: false, total: true },
                { key: 'booked', label: '', sortable: false, render: (p) => (mine ? null : p.booked ? <Badge tone="good">gebucht</Badge> : <Badge>nicht gebucht</Badge>) },
              ]} />
            </div>
            <p className="text-sm text-muted">{mine ? 'Zinsen und Tilgung stehen beim Darlehen zu diesem Vertrag.' : `Raten gelten als gebucht, wenn auf Konto ${lease.account} im selben Monat derselbe Betrag steht. Gebucht wird über die Rechnung des Leasinggebers oder den Bankauszug.`}</p>
          </>
        )}
        {tab === 'ifrs' && (lease.terms.ifrsExempt ? <p className="text-muted py-8 text-center">Für diesen Vertrag gilt die Befreiung nach IFRS 16.5. Die Raten bleiben Aufwand.</p> : data.ifrs ? (
          <>
            <p className="text-muted">Nur zur Ansicht für einen Abschluss nach IFRS. Abgezinst mit {lease.rate!.toLocaleString('de-DE')} %: Leasingverbindlichkeit {formatEuro(data.ifrs.liability)}, Nutzungsrecht {formatEuro(data.ifrs.asset)}.</p>
            <div className="border border-line rounded-lg overflow-hidden">
              <Table rows={data.ifrs.years} rowKey={(y) => y.year} columns={[
                { key: 'from', label: 'Jahr ab', type: 'date', sortable: false },
                { key: 'payments', label: 'Zahlungen', type: 'money', sortable: false, total: true, wide: true },
                { key: 'interest', label: 'Zinsen', type: 'money', sortable: false, total: true },
                { key: 'liability', label: 'Verbindlichkeit', type: 'money', sortable: false },
                { key: 'depreciation', label: 'Abschreibung', type: 'money', sortable: false, total: true, wide: true },
                { key: 'asset', label: 'Nutzungsrecht', type: 'money', sortable: false },
              ]} />
            </div>
          </>
        ) : <Empty title="Zinssatz fehlt" action={mayWrite && <Button onClick={() => setDialog('edit')}>Zinssatz eintragen</Button>}>Für die Sicht nach IFRS 16 braucht der Vertrag den Grenzfremdkapitalzinssatz.</Empty>)}
      </div>
      {dialog === 'edit' && <LeaseForm lease={lease} onClose={() => setDialog(null)} />}
      {dialog === 'capitalise' && <CapitaliseDialog data={data} onClose={() => setDialog(null)} />}
    </Sheet>
  )
}

function CapitaliseDialog({ data: { lease }, onClose }: { data: LeaseDetail; onClose: () => void }) {
  const client = useClient()
  const [i, set] = useState({ assetAccount: '', cost: lease.terms.objectCost, usefulLife: lease.terms.usefulLife })
  const save = api.assets.capitaliseLease.useMutation({ success: (r) => `Aktiviert. Zinssatz des Vertrags ${r.rate.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`, onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Im Anlagevermögen aktivieren" hint="Der Gegenstand kommt ins Verzeichnis, die Schuld wird ein Darlehen mit Zins- und Tilgungsplan."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="capitalise" busy={save.isPending} disabled={!i.assetAccount || !i.cost || !i.usefulLife}>Aktivieren</Button></>}>
      <Form id="capitalise" onSubmit={() => i.cost && i.usefulLife && save.mutate({ clientId: client.id, id: lease.id, assetAccount: i.assetAccount, cost: i.cost, usefulLife: i.usefulLife })}>
        <Fields>
          <Field label="Anlagenkonto"><AssetAccountInput final value={i.assetAccount} onChange={(assetAccount) => set({ ...i, assetAccount })} /></Field>
          <Field label="Anschaffungskosten des Leasinggebers"><MoneyInput value={i.cost} onChange={(cost) => set({ ...i, cost })} /></Field>
          <Field label="Nutzungsdauer in Monaten"><NumberInput digits={0} value={i.usefulLife} onChange={(usefulLife) => set({ ...i, usefulLife })} /></Field>
        </Fields>
        {i.cost && <p className="mt-4 text-sm text-muted">Gebucht wird am {formatDate(lease.start)}: {formatEuro(i.cost)} auf das Anlagenkonto gegen die Leasingverbindlichkeit. Bereits als Aufwand gebuchte Raten bitte umbuchen.</p>}
      </Form>
    </Dialog>
  )
}
