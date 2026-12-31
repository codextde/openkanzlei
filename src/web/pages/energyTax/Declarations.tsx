import { useState } from 'react'
import { FileDown, PenLine, Table2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { type AidKey, aidQuestions } from '~/core/tax/reliefs/stateAid.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Field, Fields, Segmented, Select, Sheet, Switch } from '../../kit/index.ts'
import { Editor, Group, Line, Missing, Text } from '../dutyReports/shared.tsx'
import { FormView } from '../reliefs/shared.tsx'
import type { Data } from './Energy.tsx'

/** Form 1139 and the reports under the EnSTransV, filled in as far as the program knows. */
export function Declarations({ data, mayWrite }: { data: Data; mayWrite: boolean }) {
  const client = useClient()
  const [open, setOpen] = useState<string | null>(null)
  const [facts, setFacts] = useState(false)
  if (!data.sheets.length) return null
  const sheet = data.sheets.find((s) => s.key === open)
  const file = (name: string) => fileUrl(`reliefs/${client.id}/energy-sheets/${data.year}/${open}/${name}`)
  return (
    <Card flush title="Erklärungen zu Beihilfen" actions={mayWrite && <Button size="sm" icon={PenLine} onClick={() => setFacts(true)}>Angaben zum Unternehmen</Button>}>
      <ul>
        {data.sheets.map((s) => (
          <Line key={s.key} title={s.title} sub={s.kind === 'self' ? `Vordruck 1139, zum ersten Antrag für ${s.year}` : `${formatEuro(s.amount)} ${s.kind === 'refund' ? 'ausgezahlt' : 'Vorteil'} ${s.year}, spätestens am ${formatDate(s.due)}`} onClick={() => setOpen(s.key)}
            value={s.stop.length ? <Badge tone="bad">Ausschlussgrund</Badge> : s.missing.length ? <Badge tone="warn">Angaben fehlen</Badge> : s.due && s.due < today() ? <Badge tone="warn">Frist vorbei</Badge> : <Badge tone="good">Ausgefüllt</Badge>} />
        ))}
      </ul>
      {sheet && (
        <Sheet open size="lg" onClose={() => setOpen(null)} title={sheet.title} hint={`Kalenderjahr ${sheet.year}`} footer={<><Button icon={FileDown} href={file('sheet.pdf')}>PDF</Button><Button icon={Table2} href={file('sheet.csv')}>CSV</Button>{mayWrite && <Button look="primary" onClick={() => setFacts(true)}>Angaben ändern</Button>}</>}>
          <div className="grid gap-5">
            {sheet.stop.length > 0 && <Callout tone="bad" title="Keine Entlastung, solange das gilt">{sheet.stop.map((s) => <p key={s}>{s}</p>)}</Callout>}
            <Missing items={sheet.missing} />
            <Callout>{sheet.kind === 'self' ? 'Zum Übertragen in den Vordruck 1139 oder in den Online-Antrag. Unter 10.000 € je Entlastung und Jahr nur, wenn die Zolldirektion danach fragt.' : 'Zum Übertragen im Zoll-Portal. Die Zollverwaltung nimmt die Angaben nur elektronisch an, und nur vom Unternehmen selbst.'}</Callout>
            <FormView sections={sheet.sections} />
          </div>
        </Sheet>
      )}
      {facts && <FactsEditor data={data} onClose={() => setFacts(false)} />}
    </Card>
  )
}

function FactsEditor({ data, onClose }: { data: Data; onClose: () => void }) {
  const client = useClient()
  const save = api.reliefs.saveEnergyFacts.useMutation({ success: 'Angaben gespeichert', onSuccess: onClose })
  return (
    <Editor start={data.facts} title="Angaben zum Unternehmen" hint={`Für die Erklärungen ${data.year}`} busy={save.isPending} onClose={onClose} onSave={(facts) => save.mutate({ clientId: client.id, year: data.year, facts })}>
      {(f, set) => {
        const answer = (key: AidKey, value: 'yes' | 'no') => set({ answers: { ...f.answers, [key]: value === 'yes' } })
        return <>
          <Fields>
            <Text label="Identifikator" value={f.identifier} onChange={(identifier) => set({ identifier })} hint="So wie das Zoll-Portal ihn verlangt" />
            <Text label="Wirtschaftszweig" value={f.branch} onChange={(branch) => set({ branch })} hint="Nummer und Name nach WZ 2003, nicht nach der neueren Fassung" />
            <Field label="Unternehmensgröße" hint="Klein: unter 50 Personen und höchstens 10 Mio. € Umsatz oder Bilanzsumme"><Select value={f.size ?? ''} onChange={(size) => set({ size: size || null })} options={[{ value: '', label: 'Bitte wählen' }, ...Object.entries(data.sizes).map(([value, label]) => ({ value: value as NonNullable<typeof f.size>, label }))]} /></Field>
          </Fields>
          <div>
            <Switch checked={f.primary} onChange={(primary) => set({ primary })} label="Erzeugt landwirtschaftliche Produkte selbst" hint="Dann gilt die Schwelle von 10.000 € statt 100.000 €" />
            <Switch checked={f.fishery} onChange={(fishery) => set({ fishery })} label="Tätig in Fischerei oder Aquakultur" hint="Auch hier gilt die Schwelle von 10.000 €" />
            <Switch checked={f.young} onChange={(young) => set({ young })} label="Jünger als drei Jahre" />
            <Switch checked={f.covered} onChange={(covered) => set({ covered })} label="Ein anderer muss alle Verluste übernehmen" hint="Zum Beispiel aus einem Gewinnabführungsvertrag. Eine Patronatserklärung genügt seit 2025 nicht mehr." />
          </div>
          <Group title={`Selbsterklärung ${data.year}`}>
            {data.capital && <Callout tone={data.capital.lost ? 'warn' : undefined}>Bilanz zum {formatDate(data.capital.day)}: Stammkapital {formatEuro(data.capital.capital)}, übriges Eigenkapital {formatEuro(data.capital.rest)}. {data.capital.lost ? 'Mehr als die Hälfte des Stammkapitals ist verloren.' : 'Das Stammkapital ist nicht zur Hälfte verloren.'}</Callout>}
            {aidQuestions({ legal: data.legal, size: f.size, young: f.young }).map((q) => (
              <div key={q.key} className="flex items-start justify-between gap-4"><span className="min-w-0">{q.label}</span><Segmented label={q.label} value={f.answers[q.key] === undefined ? ('' as 'no') : f.answers[q.key] ? 'yes' : 'no'} onChange={(v) => answer(q.key, v)} items={[{ value: 'yes', label: 'Ja' }, { value: 'no', label: 'Nein' }]} /></div>
            ))}
          </Group>
        </>
      }}
    </Editor>
  )
}
