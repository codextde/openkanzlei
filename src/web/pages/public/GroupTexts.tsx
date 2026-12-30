import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Details, Empty, Facts, Money, Spinner, Table, TextArea } from '../../kit/index.ts'
import { percent } from '../costing/shared.tsx'
import { NoBodies } from './GroupStatements.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

type Block = NonNullable<Out<'public', 'groupTexts'>>['notes'][number]

/** Notes and report of the group accounts: the program writes what it knows, people change it and fill the gaps. */
export function GroupTexts({ clientId, year }: TownScope) {
  const { data, error } = api.public.groupTexts.use({ clientId, year })
  if (error) return <Card><Empty title={error.message} /></Card>
  if (data === null) return <NoBodies />
  if (!data) return <Spinner />
  return (
    <>
      {data.open.length > 0 ? <Callout tone="warn" title="Vor der Endfassung zu klären">{data.open.join(', ')}</Callout> : <Callout tone="good">Alles ausgefüllt, die Endfassung kann ausgegeben werden.</Callout>}
      <Blocks clientId={clientId} year={year} title="Gesamtanhang" list={data.notes} />
      <Blocks clientId={clientId} year={year} title="Bericht zum Abschluss" list={data.report} />
    </>
  )
}

function Blocks({ clientId, year, title, list }: { clientId: number; year: number; title: string; list: Block[] }) {
  const mayWrite = useCan('abschluss:write')
  const [editing, setEditing] = useState<Block | null>(null)
  const reset = api.public.saveGroupText.useMutation({ success: 'Text des Programms ist zurück' })
  return (
    <Card title={title}>
      <ul className="flex flex-col divide-y divide-line">
        {list.map((t) => (
          <li key={t.id} className="flex flex-col sm:flex-row gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="flex-1 min-w-0"><p className="font-medium flex flex-wrap gap-2 items-center">{t.title}{t.gap && <Badge tone="warn">Lücke</Badge>}{t.own && <Badge>Geändert</Badge>}</p><p className="whitespace-pre-line text-muted max-w-[95ch] mt-1">{t.text}</p></div>
            {mayWrite && <div className="flex gap-2 items-start shrink-0">{t.own && <Button size="sm" look="quiet" onClick={() => reset.mutate({ clientId, year, id: t.id, text: null })}>Zurücksetzen</Button>}<Button size="sm" onClick={() => setEditing(t)}>Bearbeiten</Button></div>}
          </li>
        ))}
      </ul>
      {editing && <BlockDialog clientId={clientId} year={year} block={editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}
function BlockDialog({ clientId, year, block, onClose }: { clientId: number; year: number; block: Block; onClose: () => void }) {
  const [text, setText] = useState(block.text)
  const save = api.public.saveGroupText.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return <FormDialog size="lg" title={block.title} hint={block.gap ? 'Was in eckigen Klammern steht, fehlt noch' : 'Zahlen im eigenen Text ändern sich nicht mehr von selbst'} action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, year, id: block.id, text })}><TextArea rows={14} value={text} onChange={setText} aria-label={block.title} /></FormDialog>
}

/** The report on holdings as it will be printed. */
export function Holdings({ clientId, year }: TownScope) {
  const { data, error } = api.public.holdings.use({ clientId, year })
  if (error) return <Callout tone="bad">{error.message}</Callout>
  if (!data) return <Spinner />
  if (!data.table.length) return <Card><Empty title="Keine Beteiligungen für den Bericht" action={<Button look="primary" href="/gesamtabschluss">Zu den Aufgabenträgern</Button>}>Tragen Sie die Aufgabenträger ein. In den Bericht kommen alle, die nach dem Landesrecht hineingehören.</Empty></Card>
  return (
    <>
      {data.missing.length > 0 && <Callout tone="warn" title={data.missing.length === 1 ? 'Eine Angabe fehlt noch' : `${data.missing.length} Angaben fehlen noch`}>{data.missing.join(', ')}</Callout>}
      <Card flush className="overflow-hidden" title="Übersicht der Beteiligungen">
        <Table rows={data.table} rowKey={(r) => r.name} columns={[{ key: 'name', label: 'Beteiligung' }, { key: 'kind', label: 'Rechtsform', wide: true }, { key: 'share', label: 'Anteil', type: 'number', render: (r) => percent(r.share, 2) }, { key: 'way', label: 'Beteiligungsart', wide: true }, { key: 'nominal', label: 'Stammkapital', type: 'money', wide: true }, { key: 'part', label: 'Anteil der Kommune', type: 'money', wide: true }, { key: 'result', label: 'Jahresergebnis', type: 'money' }]} />
      </Card>
      <Card flush className="overflow-hidden" title="Finanz- und Leistungsbeziehungen">
        <Table rows={data.relations} rowKey={(r) => `${r.from}-${r.to}`} empty={<Empty title="Keine Beziehungen">Sie kommen aus den verknüpften Konten oder aus den Angaben zum Jahr.</Empty>} columns={[{ key: 'from', label: 'Von' }, { key: 'to', label: 'Gegenüber' }, { key: 'claims', label: 'Forderungen', type: 'money', wide: true }, { key: 'debts', label: 'Verbindlichkeiten', type: 'money', wide: true }, { key: 'income', label: 'Erträge', type: 'money' }, { key: 'expense', label: 'Aufwendungen', type: 'money' }]} />
      </Card>
      <Blocks clientId={clientId} year={year} title="Einleitung" list={data.texts} />
      {data.sheets.map((s) => (
        <Card key={s.id} title={s.name}>
          <div className="flex flex-col gap-4">
            <Facts columns={2} items={[...s.facts, ...s.ratios.map(([label, now, before]): [string, string] => [label, `${percent(now)}${before === null ? '' : ` (Vorjahr ${percent(before)})`}`])]} />
            {s.result.length > 0 && <p>Bilanzsumme <Money cents={s.assets.at(-1)![1]} />, Eigenkapital <Money cents={s.capital[0]![1]} />, Jahresergebnis {formatEuro(s.result.at(-1)![1])}</p>}
            <Details label="Texte">{s.texts.map((t) => <div key={t.title} className="mb-3 max-w-[95ch]"><p className="font-medium">{t.title}</p><p className="whitespace-pre-line text-muted">{t.text}</p></div>)}</Details>
          </div>
        </Card>
      ))}
    </>
  )
}
