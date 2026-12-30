import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatReference } from '~/core/public/reference.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { Badge, Button, Card, Menu, Table } from '../../kit/index.ts'
import { ArrestDialog } from './ArrestDialogs.tsx'
import type { TownScope } from './shared.tsx'

export type Arrest = Out<'public', 'arrests'>[number]
export type ArrestAct = Arrest['acts'][number]
export type ArrestStep = 'answer' | 'serve' | 'act' | 'collect' | 'lift' | 'end'
const actNames = { bank: 'Konto', wage: 'Arbeitseinkommen', other: 'Andere Forderung', goods: 'Bewegliche Sachen', land: 'Arresthypothek' }
const over = (a: Arrest) => a.liftedOn !== null || a.endedOn !== null || a.refusedOn !== null
function state(a: Arrest, day: string) {
  if (a.liftedOn) return <Badge>Aufgehoben {formatDate(a.liftedOn)}</Badge>
  if (a.endedOn) return <Badge tone="good">Wird eingezogen</Badge>
  if (a.refusedOn) return <Badge tone="bad">Abgelehnt</Badge>
  if (!a.signedOn) return <Badge tone="warn">Beim Amtsgericht</Badge>
  if (a.void) return <Badge tone="bad">Zu spät zugestellt</Badge>
  if (!a.servedOn) return <Badge tone={a.serveBy && a.serveBy < day ? 'bad' : 'warn'}>{a.serveBy ? `Zustellen bis ${formatDate(a.serveBy)}` : 'Zustellung fehlt'}</Badge>
  if (!a.acts.length && a.actBy) return <Badge tone={a.actBy < day ? 'bad' : 'warn'}>{a.actBy < day ? 'Frist abgelaufen' : `Vollziehen bis ${formatDate(a.actBy)}`}</Badge>
  return a.acts.some((x) => !x.servedOn && x.kind !== 'goods') ? <Badge tone="warn">Pfändung zustellen</Badge> : <Badge tone="accent">Vollzogen</Badge>
}

/** Claims that are secured before they can be enforced. */
export function Arrests({ scope, may }: { scope: TownScope; may: boolean }) {
  const { clientId, day } = scope
  const { data } = api.public.arrests.use({ clientId })
  const [asked, setAsked] = useState<{ step: ArrestStep; arrest: Arrest; act?: ArrestAct } | null>(null)
  if (!data?.length) return null
  const open = (id: number | null) => id && window.open(documentUrl(clientId, id), '_blank')
  return (
    <Card title="Arrest" flush>
      <Table<Arrest>
        rows={data} rowKey={(a) => a.id} height={320}
        columns={[
          { key: 'nr', label: 'Nr.', width: 60 },
          { key: 'name', label: 'Person', render: (a) => <span className="block py-1">{a.name}<span className="block text-sm text-muted">{[a.reference && formatReference(a.reference), ...a.acts.map((x) => (x.kind === 'goods' ? actNames.goods : `${actNames[x.kind]}, ${x.holder.name}`)), a.refusedOn && a.note].filter(Boolean).join('; ')}</span></span> },
          { key: 'date', label: 'Vom', type: 'date', wide: true }, { key: 'amount', label: 'Forderungen', type: 'money', wide: true }, { key: 'deposit', label: 'Hinterlegung', type: 'money', wide: true }, { key: 'state', label: 'Stand', sortable: false, render: (a) => state(a, day) },
          { key: 'x', label: '', sortable: false, width: 60, render: (a) => {
            const ask = (step: ArrestStep, act?: ArrestAct) => () => setAsked({ step, arrest: a, act })
            return <Menu trigger={(props) => <Button size="sm" look="quiet" aria-label={`Arrest ${a.nr} bearbeiten`} {...props}>…</Button>} items={[
              { label: a.court ? 'Antrag ansehen' : 'Anordnung ansehen', onSelect: () => open(a.documentId) }, a.liftId !== null && { label: 'Aufhebung ansehen', onSelect: () => open(a.liftId) },
              ...a.acts.flatMap((x) => [{ label: `Schreiben an ${x.holder.name}`, onSelect: () => open(x.documentId) }, x.copyId !== null && { label: `Mitteilung an die Person, ${actNames[x.kind]}`, onSelect: () => open(x.copyId) }, may && !x.endedOn && !x.servedOn && x.kind !== 'goods' && { label: `Zustellung bei ${x.holder.name} eintragen`, onSelect: ask('serve', x) }, may && a.endedOn !== null && !x.endedOn && { label: x.kind === 'land' ? 'Arresthypothek beenden' : 'Pfändung der Sachen beenden', onSelect: ask('end', x) }, x.liftId !== null && { label: `Aufhebung an ${x.holder.name}`, onSelect: () => open(x.liftId) }]),
              ...(may && !over(a) ? [
                a.court !== null && !a.signedOn && { label: 'Entscheidung des Gerichts eintragen', onSelect: ask('answer') }, a.signedOn !== null && !a.servedOn && { label: 'Zustellung der Anordnung eintragen', onSelect: ask('serve') },
                a.signedOn !== null && (a.early || a.servedOn !== null) && { label: 'Pfänden oder Hypothek eintragen lassen', onSelect: ask('act') }, a.acts.some((x) => !x.endedOn) && { label: 'Forderung ist vollstreckbar', onSelect: ask('collect') }, { label: a.signedOn ? 'Arrest aufheben' : 'Antrag zurücknehmen', onSelect: ask('lift') },
              ] : []),
            ]} />
          } },
        ]}
      />
      {asked && <ArrestDialog scope={scope} {...asked} onClose={() => setAsked(null)} />}
    </Card>
  )
}
