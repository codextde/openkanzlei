import { useState } from 'react'
import { FileText, PenLine } from 'lucide-react'
import { girProblems, type GirInput } from '~/core/tax/reliefs/gir.ts'
import { accountBases, type BlockResult, type Filing, filingRoles, type Globe } from '~/core/tax/reliefs/globe.ts'
import { blockName, blockSteps, groupSteps, type GlobeStep, reliefNames } from '~/core/tax/reliefs/globeText.ts'
import { fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Facts, Field, Fields, Sheet, Switch, Table, TextArea } from '../../kit/index.ts'
import { Num, percent, whole } from '../advisory/shared.tsx'
import { Choice, Editor, Files, Missing, type Report, stateName, Text } from './shared.tsx'

const Steps = ({ steps }: { steps: GlobeStep[] }) => (
  <dl>{steps.map((s, n) => <div key={s.label} className={`flex justify-between gap-4 py-2 border-t border-line first:border-t-0 ${n === steps.length - 1 ? 'font-semibold' : ''}`}><dt>{s.label}<span className="block text-sm font-normal text-muted">{s.law} MinStG</span></dt><dd className="tabular-nums whitespace-nowrap">{typeof s.value === 'number' ? whole(s.value) : s.value}</dd></div>)}</dl>
)
interface Props {
  input: GirInput
  year: number
  busy: boolean
  mayWrite: boolean
  onSave: (globe: Globe, done: () => void) => void
  /** Year of the report, `year` is the one the financial year begins in. */
  sheetYear: number
}
const regimes = { none: 'Keine', side: 'Side-by-Side-Safe-Harbour, § 81a', parent: 'Sitzstaat der obersten Muttergesellschaft, §§ 81b, 89' } as const

export function GlobeCalculation({ input, year, sheetYear, busy, mayWrite, onSave }: Props) {
  const client = useClient()
  const [block, setBlock] = useState<BlockResult | null>(null)
  const { globe: g, result: r } = input
  if (!g.units.length) return <Card><Empty title="Noch nichts zu berechnen">Tragen Sie zuerst unter „Einheiten“ die Gesellschaften der Gruppe ein.</Empty></Card>
  const set = (change: Partial<Globe>) => onSave({ ...g, ...change }, () => {})
  return (
    <>
      <Card flush title="Je Staat">
        <Table rows={r.blocks} rowKey={(b) => b.key} onRow={setBlock} columns={[
          { key: 'country', label: 'Staat', value: (b) => stateName(b.country), render: (b) => <>{stateName(b.country)}{blockName(b) && <span className="block text-sm text-muted">{blockName(b)}</span>}</> },
          { key: 'income', label: 'Gewinn', type: 'money', wide: true, render: (b) => whole(b.income) }, { key: 'taxes', label: 'Erfasste Steuern', type: 'money', wide: true, render: (b) => whole(b.taxes) },
          { key: 'rate', label: 'Effektiver Satz', type: 'number', render: (b) => percent(b.rate === null ? null : b.rate * 100, 2) }, { key: 'allowance', label: 'Freibetrag', type: 'money', wide: true, render: (b) => whole(b.allowance) },
          { key: 'topUp', label: 'Erhöhungsbetrag', type: 'money', render: (b) => (b.relief ? <Badge tone="good">{reliefNames[b.relief]}</Badge> : whole(b.topUp)) },
        ]} />
      </Card>
      <div className="grid gap-4 items-start lg:grid-cols-2">
        <Card title="Mindeststeuer in Deutschland"><Steps steps={groupSteps(r)} /></Card>
        <Card title="Besonderheiten der Gruppe">
          <div className="grid gap-3.5">
            <Switch checked={g.minor} disabled={!mayWrite || busy} onChange={(minor) => set({ minor })} label="Untergeordnete Auslandstätigkeit, § 83" hint="Höchstens sechs Staaten und 50 Mio. € Sachanlagen außerhalb des größten, fünf Jahre lang. Die Primärergänzungssteuer auf Einheiten im Ausland bleibt." />
            <Choice label="Safe Harbour des Sitzstaats der obersten Muttergesellschaft" value={g.parentRegime} onChange={(parentRegime) => mayWrite && set({ parentRegime })} options={regimes} hint={g.parentRegime === 'side' && year < 2026 ? 'Erst für Geschäftsjahre ab 2026' : undefined} />
            {g.parentRegime === 'parent' && year < 2026 && <Num label="Körperschaftsteuersatz dort in %" value={g.parentRate} onChange={(parentRate) => mayWrite && set({ parentRate })} hint="Mindestens 20 %, § 89" />}
          </div>
        </Card>
      </div>
      {r.payable.length > 0 && <Card flush title="Je Einheit in Deutschland" actions={<Button size="sm" icon={FileText} href={fileUrl(`reliefs/${client.id}/duty-sheets/globe/${sheetYear}/sheet.pdf`)}>Berechnung als PDF</Button>}>
        <Table rows={r.payable} rowKey={(p) => p.unit.id} columns={[
          { key: 'name', label: 'Einheit', value: (p) => p.unit.name }, { key: 'national', label: 'Nationale', type: 'money', wide: true, render: (p) => whole(p.national) }, { key: 'primary', label: 'Primäre', type: 'money', wide: true, render: (p) => whole(p.primary) }, { key: 'secondary', label: 'Sekundäre', type: 'money', wide: true, render: (p) => whole(p.secondary) },
          { key: 'sum', label: 'Zusammen', type: 'money', value: (p) => p.national + p.primary + p.secondary, render: (p) => whole(p.national + p.primary + p.secondary) },
        ]} />
      </Card>}
      <Callout title="Der Gruppenträger schuldet die Steuer und meldet sie an">Die Steueranmeldung geht elektronisch an das Finanzamt, frühestens mit Ablauf der Frist für den Bericht. Die Steuer ist einen Monat danach fällig (§ 95 MinStG). Die Beträge stehen im PDF.</Callout>
      {block && <Sheet open onClose={() => setBlock(null)} title={stateName(block.country)} hint={blockName(block) || undefined}>
        <div className="grid gap-5">
          <Steps steps={blockSteps(block)} />
          <section className="grid gap-2"><h3 className="font-semibold">Einheiten</h3>
            <ul>{block.units.map((u) => <li key={u.unit.id} className="flex justify-between gap-4 py-2 border-t border-line first:border-t-0"><span>{u.unit.name}<span className="block text-sm text-muted">Gewinn {whole(u.income)}, Steuern {whole(u.taxes)}</span></span><span className="tabular-nums">{whole(u.topUp)}</span></li>)}</ul>
          </section>
        </div>
      </Sheet>}
    </>
  )
}

export function GlobeReport({ input, report, busy, mayWrite, onSave }: Omit<Props, 'year' | 'sheetYear'> & { report: Report }) {
  const [head, setHead] = useState(false)
  const { globe: g } = input
  const f = g.filing
  const problems = girProblems(input)
  const home = Object.fromEntries(g.units.filter((u) => u.country === 'DE' && u.kind !== 'excluded').map((u) => [u.id, u.name]))
  return (
    <>
      <Missing items={problems} />
      <Card title="Angaben zum Bericht" actions={mayWrite && g.units.length > 0 && <Button size="sm" icon={PenLine} onClick={() => setHead(true)}>Ändern</Button>}>
        <Facts columns={2} items={[['Unternehmensgruppe', f.group || 'fehlt'], ['Berichtende Einheit', home[f.unit] ?? 'fehlt'], ['Rolle', filingRoles[f.role]], ['Konzernabschluss', `${f.standard}, ${accountBases[f.basis]}`]]} />
      </Card>
      <Files report={report} kind="mintax" ready={problems.length === 0} mayWrite={mayWrite}>
        XML nach dem amtlichen Datensatz des BZSt (GIR-Schema 1.0) mit Struktur, Berechnung und Verteilung. Hochladen im BZSt online.portal über das Formular zum Massendaten-Upload, Zielverfahren PILLAR II. Ändert sich später etwas, enthält die nächste Datei nur die geänderten Teile.
      </Files>
      {head && <Editor<Filing> start={f} title="Angaben zum Bericht" busy={busy} onClose={() => setHead(false)} onSave={(filing) => onSave({ ...g, filing }, () => setHead(false))}>
        {(x, set) => <>
          <Fields>
            <Text label="Name der Unternehmensgruppe" value={x.group} onChange={(group) => set({ group })} /><Choice label="Berichtende Einheit" value={x.unit} onChange={(unit) => set({ unit })} options={home} />
            <Choice label="Rolle" value={x.role} onChange={(role) => set({ role })} options={filingRoles} /><Text label="Rechnungslegungsstandard" value={x.standard} onChange={(standard) => set({ standard })} />
            <Choice label="Grundlage" value={x.basis} onChange={(basis) => set({ basis })} options={accountBases} />
          </Fields>
          <Field label="Erläuterungen"><TextArea rows={3} value={x.info} onChange={(info) => set({ info })} /></Field>
        </>}
      </Editor>}
    </>
  )
}
