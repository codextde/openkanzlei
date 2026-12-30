import { useState } from 'react'
import { FileText, Plus } from 'lucide-react'
import { emptyForeignItem, foreignEvents, type ForeignItem, foreignKinds, foreignProblems, foreignState } from '~/core/tax/reliefs/foreignHoldings.ts'
import { fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, Checkbox, DateInput, Empty, Field, Fields, MoneyInput, Spinner, Table } from '../../kit/index.ts'
import { Cash, Num } from '../advisory/shared.tsx'
import { Choice, Editor, Missing, newId, State, stateName, Text, useReport, type View } from './shared.tsx'

export default function ForeignHoldings({ year, mayWrite }: View) {
  const client = useClient()
  const { report, data, save, busy } = useReport('foreign', year)
  const [item, setItem] = useState<ForeignItem | null>(null)
  const [other, setOther] = useState<number | null>(null)
  if (!report || !data) return <Spinner />
  const known = data.items.some((x) => x.id === item?.id)
  const keep = (items: ForeignItem[]) => save({ ...data, items }, () => setItem(null))
  const rows = foreignState(data)
  const add = mayWrite && <Button size="sm" look={rows.length ? 'plain' : 'primary'} icon={Plus} onClick={() => setItem(emptyForeignItem(newId()))}>Vorgang</Button>
  return (
    <>
      <Missing items={foreignProblems(data)} />
      <Card flush title={`Vorgänge ${year}`} actions={rows.length > 0 && add}>
        {rows.length === 0 ? <Empty title="Noch kein Vorgang" action={add}>Tragen Sie ein, was der Mandant in diesem Jahr im Ausland gegründet, erworben, verändert oder verkauft hat. Das Programm prüft, was mitzuteilen ist.</Empty> : (
          <Table rows={rows} rowKey={(r) => r.item.id} onRow={(r) => setItem(r.item)} columns={[
            { key: 'name', label: 'Vorgang', value: (r) => r.item.name, render: (r) => <><span className="block">{r.item.name || 'Ohne Namen'}</span><span className="block text-sm text-muted">{[foreignEvents[r.item.event], foreignKinds[r.item.kind], r.item.country && stateName(r.item.country)].filter(Boolean).join(', ')}</span></> },
            { key: 'date', label: 'Tag', type: 'date', wide: true, value: (r) => r.item.date },
            { key: 'report', label: 'Mitteilen', value: (r) => (r.report ? 0 : 1), render: (r) => <><Badge tone={r.report ? 'warn' : 'good'}>{r.report ? 'Ja' : 'Nein'}</Badge><span className="block text-sm text-muted">{r.why}</span></> },
          ]} />
        )}
      </Card>
      {rows.some((r) => r.item.kind === 'corporation') && <Card>
        <Field label="Anschaffungskosten älterer Beteiligungen" hint="Alle Anteile an ausländischen Körperschaften, die schon vorher da waren. Über 150.000 € zusammen ist jeder Vorgang mitzuteilen."><MoneyInput disabled={!mayWrite} value={other ?? data.other} onChange={setOther} onBlur={() => other !== null && other !== data.other && save({ ...data, other })} /></Field>
      </Card>}
      {rows.some((r) => r.report) && <div><Button icon={FileText} href={fileUrl(`reliefs/${client.id}/duty-sheets/foreign/${year}/sheet.pdf`)}>Angaben als PDF</Button></div>}
      {item && <Editor start={item} title={item.name || 'Vorgang'} busy={busy} onClose={() => setItem(null)} onSave={mayWrite ? (x) => keep(known ? data.items.map((y) => (y.id === x.id ? x : y)) : [...data.items, x]) : undefined} onRemove={known && mayWrite ? () => keep(data.items.filter((x) => x.id !== item.id)) : undefined}>
        {(x, set) => <>
          <Fields>
            <Choice label="Woran" value={x.kind} onChange={(kind) => set({ kind })} options={foreignKinds} /><Choice label="Was" value={x.event} onChange={(event) => set({ event })} options={foreignEvents} />
            <Field label="Tag"><DateInput value={x.date} onChange={(date) => set({ date })} /></Field><Text label="Name" value={x.name} onChange={(name) => set({ name })} />
            <Text label="Art der wirtschaftlichen Tätigkeit" value={x.activity} onChange={(activity) => set({ activity })} /><Text label="Rechtsform" value={x.legalForm} onChange={(legalForm) => set({ legalForm })} />
            <Text label="Straße" value={x.street} onChange={(street) => set({ street })} /><Text label="PLZ" value={x.zip} onChange={(zip) => set({ zip })} /><Text label="Ort" value={x.city} onChange={(city) => set({ city })} /><State label="Staat" value={x.country} onChange={(country) => set({ country })} />
            <Text label="Steuernummer im Ausland" value={x.taxNumber} onChange={(taxNumber) => set({ taxNumber })} hint="Wenn bekannt" />
          </Fields>
          {x.kind !== 'business' && <Fields>
            <Num label="Beteiligung in Prozent, unmittelbar" digits={2} value={x.share} onChange={(share) => set({ share })} hint="Nach dem Vorgang" /><Num label="Mittelbar über andere" digits={2} value={x.indirect} onChange={(indirect) => set({ indirect })} />
            {x.event !== 'start' && <Num label="Zusammen vorher" digits={2} value={x.before} onChange={(before) => set({ before })} />}<Cash label="Anschaffungskosten" value={x.cost} onChange={(cost) => set({ cost })} />
          </Fields>}
          {x.kind === 'corporation' && <Checkbox checked={x.listed} onChange={(listed) => set({ listed })} label="Die Aktien werden regelmäßig an einer anerkannten Börse gehandelt" />}
        </>}
      </Editor>}
    </>
  )
}
