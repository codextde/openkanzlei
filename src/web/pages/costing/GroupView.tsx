import { type ReactNode, useState } from 'react'
import { ChevronLeft, Pencil, Plus, Trash2 } from 'lucide-react'
import { methods } from '~/core/costing/methods.ts'
import { formatDate, today } from '~/core/dates.ts'
import { formatCents, formatEuro, formatWhole, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, cx, Details, Empty, Menu, Page, Segmented, Select, Spinner, Stat, Stats, Table, Tabs } from '../../kit/index.ts'
import { AdjustmentForm, LinkForm, StockForm } from './GroupForms.tsx'
import { GroupReport } from './GroupReport.tsx'
import { GroupForm } from './Groups.tsx'
import { MemberForm } from './MemberForm.tsx'
import { memberOn, type Step, StepForm } from './StepForm.tsx'
import { Dense, ExportMenu, percent, sumRow, Whole } from './shared.tsx'

export type GroupData = Out<'costing', 'group'>
type SheetData = Out<'costing', 'consolidation'>
type Row = SheetData['rows'][number]
const checkNames = { debts: 'Forderungen und Schulden', operating: 'Umsätze und Aufwendungen', financial: 'Zinsen und Beteiligungserträge', dividends: 'Ausschüttungen' }

export function GroupView({ id, onBack, onAdd, children }: { id: number; onBack?: () => void; onAdd?: () => void; children?: ReactNode }) {
  const mayWrite = useCan('abschluss:write')
  const { data: group, error } = api.costing.group.use({ id })
  const [end, setEnd] = useState<string | null>(null)
  const [tab, setTab] = useState<'statement' | 'report' | 'members' | 'checks' | 'interim'>('statement')
  const [editing, setEditing] = useState(false)
  const day = end ?? (group?.years.find((y) => y.start <= today()) ?? group?.years[0])?.end ?? null
  const sheet = api.costing.consolidation.use(day ? { id, end: day } : false)
  const remove = api.costing.removeGroup.useMutation({ success: 'Konzern gelöscht', onSuccess: () => onBack?.() })
  if (error) return <Page title="Konzernabschluss"><Card><Empty title={error.message} /></Card></Page>
  if (!group || !day) return <Spinner />
  const differences = sheet.data?.checks.filter((c) => c.difference !== 0).length ?? 0
  return (
    <Page
      title={group.name} hint={`Konzernabschluss zum ${formatDate(day)}`}
      actions={
        <>
          {onBack && <Button icon={ChevronLeft} onClick={onBack}>Alle Konzerne</Button>}
          <div className="w-32"><Select aria-label="Jahr" value={day} onChange={setEnd} options={group.years.map((y) => ({ value: y.end, label: y.name }))} /></div>
          <ExportMenu base={`consolidation/${id}`} params={{ end: day }} />
          {mayWrite && (
            <Menu
              trigger={(p) => <Button {...p}>Mehr</Button>}
              items={[
                { label: 'Konzern ändern', icon: Pencil, onSelect: () => setEditing(true) },
                onAdd !== undefined && { label: 'Weiterer Konzern', icon: Plus, onSelect: onAdd },
                { label: 'Konzern löschen', icon: Trash2, danger: true, onSelect: async () => (await confirm({ title: `${group.name} löschen?`, text: 'Die Mandanten und ihre Buchführung bleiben. Kurse, Verknüpfungen und Anpassungen gehen verloren.', action: 'Löschen', danger: true })) && remove.mutate({ id }) },
              ]}
            />
          )}
        </>
      }
    >
      <Tabs value={tab} onChange={setTab} items={[{ value: 'statement', label: 'Bilanz und GuV' }, { value: 'report', label: 'Bericht' }, { value: 'members', label: 'Unternehmen', count: group.companies.length }, { value: 'checks', label: 'Abstimmung', count: differences || undefined }, { value: 'interim', label: 'Zwischengewinne und Anpassungen' }]} />
      {tab === 'report' && (group.members.length ? <GroupReport id={id} end={day} /> : <Card><Empty title="Noch keine Unternehmen">Der Bericht entsteht, sobald unter „Unternehmen“ die erste Tochter eingetragen ist.</Empty></Card>)}
      {tab === 'members' && <Members group={group} data={sheet.data} end={day} />}
      {tab === 'interim' && <Interim group={group} end={day} interim={sheet.data?.interim ?? 0} apart={sum((sheet.data?.associates ?? []).map((a) => a.interimOpen))} />}
      {(tab === 'statement' || tab === 'checks') && (!sheet.data ? (sheet.error ? <Callout tone="bad">{sheet.error.message}</Callout> : <Spinner />) : tab === 'statement' ? <Statement data={sheet.data} group={group} /> : <Checks group={group} data={sheet.data} />)}
      {editing && <GroupForm group={group} onClose={() => setEditing(false)} />}
      {children}
    </Page>
  )
}

function Statement({ data, group }: { data: SheetData; group: GroupData }) {
  const [part, setPart] = useState<'aktiva' | 'passiva' | 'guv'>('aktiva')
  const figure = (id: string) => data.rows.find((r) => r.id === id)?.group ?? 0
  const rows = data.rows.filter((r) => r.part === part)
  // Adjustments that do not touch this part would only push the result out of sight.
  const adjustments = data.columns.map((c, i) => ({ ...c, i })).filter(({ i }) => rows.some((r) => r.columns[i] !== 0))
  const { aktiva, passiva } = data.balance
  const short = (name: string) => name.replace(/ (GmbH|UG|AG|KG|OHG|GbR|mbH).*$/, '')
  if (group.members.length === 0) return <Card><Empty title="Noch keine Unternehmen">Tragen Sie unter „Unternehmen“ die Mandanten ein, an denen {group.companies[0]?.name} beteiligt ist.</Empty></Card>
  return (
    <>
      <Stats>
        <Stat label="Bilanzsumme" value={formatEuro(aktiva)} delta={aktiva === passiva ? 'Aktiva und Passiva stimmen überein' : `Unterschied ${formatEuro(aktiva - passiva)}`} tone={aktiva === passiva ? 'good' : 'bad'} />
        <Stat label="Konzernjahresergebnis" value={formatEuro(figure('guv.17'))} delta={figure('guv.nb') ? `andere Gesellschafter ${formatWhole(figure('guv.nb'))}` : undefined} />
        <Stat label="Eigenkapital" value={formatEuro(figure('passiva.A'))} delta={figure('passiva.A.NB') ? `andere Gesellschafter ${formatWhole(figure('passiva.A.NB'))}` : undefined} />
        <Stat label="Geschäfts- oder Firmenwert" value={formatEuro(figure('aktiva.A.I.3'))} delta={data.associates.length ? `At equity ${formatWhole(figure('aktiva.A.III.2a'))}` : undefined} />
      </Stats>
      {data.problems.map((p) => <Callout key={p.clientId} tone="bad" title={p.name}>{p.text}</Callout>)}
      {data.notes.map((n) => <Callout key={n} tone="warn">{n}</Callout>)}
      <div><Segmented label="Teil" value={part} onChange={setPart} items={[{ value: 'aktiva', label: 'Aktiva' }, { value: 'passiva', label: 'Passiva' }, { value: 'guv', label: 'Gewinn und Verlust' }]} /></div>
      <Card flush className="overflow-hidden">
        <Dense>
          <Table<Row>
            rows={rows} rowKey={(r) => r.id} rowClass={(r) => (r.bold ? sumRow : undefined)}
            columns={[
              { key: 'label', label: 'In Euro', sortable: false, render: (r) => <span className={cx('block max-w-[270px] truncate', r.level === 1 && 'font-medium')} title={r.label} style={{ paddingLeft: r.level * 12 }}>{r.no} {r.label}</span> },
              ...data.companies.map((c, i) => ({ key: `c${c.id}`, label: <Head title={c.name}>{short(c.name)}</Head>, type: 'number' as const, sortable: false, render: (r: Row) => <Whole cents={r.companies[i]} /> })),
              { key: 'total', label: 'Summe', type: 'number', sortable: false, render: (r) => <Whole cents={r.total} /> },
              ...adjustments.map((c) => ({ key: c.id, label: <Head>{c.label}</Head>, type: 'number' as const, sortable: false, render: (r: Row) => <Whole cents={r.columns[c.i]} muted /> })),
              { key: 'group', label: 'Konzern', type: 'number', sortable: false, render: (r) => <b><Whole cents={r.group} /></b> },
              { key: 'previous', label: 'Vorjahr', type: 'number', sortable: false, render: (r) => <Whole cents={r.previous} muted /> },
            ]}
          />
        </Dense>
      </Card>
    </>
  )
}

/** Names of companies break, so that the last columns stay in sight. */
export const Head = ({ title, children }: { title?: string; children: string }) => <span title={title} className="inline-block whitespace-normal leading-tight max-w-[100px] hyphens-auto">{children}</span>

function Members({ group, data, end }: { group: GroupData; data?: SheetData; end: string }) {
  const mayWrite = useCan('abschluss:write')
  const [stepping, setStepping] = useState<{ member: GroupData['members'][number]; step: Step | null } | null>(null)
  const steps = group.members.flatMap((member) => member.steps.map((step, i) => ({ member, step, before: member.steps[i - 1] ?? member })))
  const [editing, setEditing] = useState<GroupData['members'][number] | 'new' | null>(null)
  return (
    <>
      <Card flush className="overflow-hidden" title={`Beteiligungen von ${group.companies[0]!.name}`} actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>Unternehmen</Button>}>
        <Table
          rows={group.members.map((m) => memberOn(m, end))} rowKey={(m) => m.id} onRow={mayWrite ? (m) => setEditing(group.members.find((x) => x.id === m.id)!) : undefined}
          empty={<Empty title="Noch keine Unternehmen">Anteil und Einfluss bestimmen, wie ein Unternehmen in den Konzernabschluss kommt. Kaufpreis und Eigenkapital am Tag des Erwerbs ergeben den Firmenwert.</Empty>}
          columns={[
            { key: 'name', label: 'Unternehmen', render: (m) => <><span className="inline-flex gap-2">{m.name}{m.currency !== 'EUR' && <Badge>{m.currency}</Badge>}</span>{m.problem && <div className="text-sm text-warn whitespace-normal max-w-[60ch]">{m.problem}</div>}</> },
            { key: 'share', label: 'Anteil', type: 'number', render: (m) => (m.share ? percent(m.share, 2) : '–') },
            { key: 'method', label: 'Methode', value: (m) => (m.share ? methods[m.method] : 'Verkauft'), render: (m) => <Badge tone={m.problem ? 'warn' : 'plain'}>{m.share ? methods[m.method] : 'Verkauft'}</Badge> },
            { key: 'acquired', label: 'Erworben am', type: 'date', wide: true },
            { key: 'price', label: 'Anschaffungskosten', type: 'money', wide: true },
            { key: 'equity', label: 'Eigenkapital damals', type: 'money', wide: true },
            { key: 'reserves', label: 'Stille Reserven', type: 'money', wide: true },
          ]}
        />
      </Card>
      {group.members.length > 0 && (
        <Card flush className="overflow-hidden" title="Spätere Käufe und Verkäufe" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setStepping({ member: group.members[0]!, step: null })}>Kauf oder Verkauf</Button>}>
          <Table
            rows={steps} rowKey={({ step }) => step.id} onRow={mayWrite ? setStepping : undefined}
            empty={<Empty title="Keine späteren Käufe und Verkäufe">Kommen Anteile hinzu, ändert sich der Einfluss oder wird ein Unternehmen verkauft, rechnet der Konzernabschluss ab diesem Tag mit dem neuen Stand.</Empty>}
            columns={[
              { key: 'day', label: 'Tag', type: 'date', value: ({ step }) => step.day }, { key: 'name', label: 'Unternehmen', value: ({ member }) => member.name },
              { key: 'share', label: 'Anteil', sortable: false, render: ({ step, before }) => `${percent(before.share, 2)} → ${percent(step.share, 2)}` },
              { key: 'method', label: 'Methode danach', wide: true, value: ({ step }) => (step.share ? methods[step.method] : 'Verkauft') },
              { key: 'price', label: 'Preis', type: 'money', value: ({ step }) => step.price },
              { key: 'gain', label: 'Ergebnis im Konzern', type: 'money', wide: true, sortable: false, render: ({ member, step }) => { const e = data?.events.find((x) => x.clientId === member.clientId && x.day === step.day); return e?.sale ? formatCents(e.gain) : '' } },
            ]}
          />
        </Card>
      )}
      {data?.capital.some((k) => k.goodwill !== 0) && (
        <Card flush className="overflow-hidden" title={`Geschäfts- oder Firmenwerte zum ${formatDate(data.end)}`}>
          <Table
            rows={data.capital.filter((k) => k.goodwill !== 0)} rowKey={(k) => k.clientId}
            columns={[
              { key: 'name', label: 'Unternehmen' }, { key: 'goodwill', label: 'Beim Erwerb', type: 'money' }, { key: 'goodwillBefore', label: 'Abschreibung Vorjahre', type: 'money', wide: true }, { key: 'goodwillNow', label: 'Abschreibung des Jahres', type: 'money', wide: true },
              { key: 'left', label: 'Buchwert', type: 'money', value: (k) => (k.goodwill > 0 ? k.goodwill - k.goodwillBefore - k.goodwillNow : 0) },
            ]}
          />
        </Card>
      )}
      {data !== undefined && data.associates.length > 0 && (
        <Card flush className="overflow-hidden" title={`Werte at equity zum ${formatDate(data.end)}`}>
          <Table
            rows={data.associates} rowKey={(a) => a.clientId}
            columns={[
              { key: 'name', label: 'Unternehmen' }, { key: 'opening', label: 'Beginn', type: 'money' }, { key: 'added', label: 'Zugang, Abgang', type: 'money', value: (a) => a.added - a.removed, wide: true }, { key: 'share', label: 'Anteil am Ergebnis', type: 'money', value: (a) => a.share + a.other + a.suspended + a.interim, wide: true },
              { key: 'written', label: 'Abschreibung', type: 'money', value: (a) => -a.goodwillNow - a.reservesNow, wide: true }, { key: 'dividends', label: 'Ausschüttung', type: 'money', value: (a) => -a.dividends, wide: true }, { key: 'value', label: 'Wert', type: 'money' }, { key: 'goodwillLeft', label: 'davon Firmenwert', type: 'money', wide: true },
            ]}
          />
        </Card>
      )}
      {stepping && <StepForm group={group} member={stepping.member} step={stepping.step} onClose={() => setStepping(null)} />}
      {editing && <MemberForm group={group} member={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

export function Checks({ group, data }: { group: GroupData; data: Pick<SheetData, 'checks'> }) {
  const mayWrite = useCan('abschluss:write')
  const [adding, setAdding] = useState(false)
  const suggest = api.costing.suggestLinks.useMutation({ success: (r) => (r.links ? `${r.links} Konten verknüpft` : 'Keine weiteren Konten gefunden') })
  const remove = api.costing.removeLink.useMutation({ success: 'Verknüpfung gelöscht' })
  const nameOf = (id: number) => group.companies.find((c) => c.id === id)?.name ?? ''
  return (
    <>
      <Card flush className="overflow-hidden" title="Was die Unternehmen einander schulden und verkaufen">
        <Table
          rows={data.checks} rowKey={(c) => `${c.group}-${c.creditor}-${c.debtor}`}
          empty={<Empty title="Keine Geschäfte untereinander gefunden">Dafür müssen die Kunden und Lieferanten, die zum Konzern gehören, unten verknüpft sein.</Empty>}
          columns={[
            { key: 'group', label: 'Art', value: (c) => checkNames[c.group] },
            { key: 'creditorName', label: 'Unternehmen', wide: true }, { key: 'claim', label: 'Anspruch, Ertrag', type: 'money' },
            { key: 'debtorName', label: 'Gegenseite', wide: true }, { key: 'debt', label: 'Schuld, Aufwand', type: 'money' }, { key: 'eliminated', label: 'Fällt weg', type: 'money', wide: true },
            { key: 'difference', label: 'Unterschied', type: 'money', render: (c) => (c.difference ? <span className="text-warn">{formatCents(c.difference)}</span> : <Badge tone="good">Stimmt</Badge>) },
          ]}
        />
        {data.checks.some((c) => c.difference) && <p className="px-4 py-3 text-muted">Unterschiede bleiben im Konzernabschluss stehen, bis sie geklärt sind. Häufige Gründe: eine Rechnung ist nur auf einer Seite gebucht, Geld ist unterwegs, oder der Käufer hat die Ware aktiviert.</p>}
      </Card>
      <Card flush className="overflow-hidden" title="Verknüpfte Konten" actions={mayWrite && <><Button size="sm" busy={suggest.isPending} onClick={() => suggest.mutate({ groupId: group.id })}>Automatisch suchen</Button><Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Konto</Button></>}>
        <Table
          rows={group.links} rowKey={(l) => l.id} empty={<Empty title="Noch nichts verknüpft">„Automatisch suchen“ findet Kunden und Lieferanten mit gleicher Umsatzsteuer-Identnummer oder gleichem Namen.</Empty>}
          columns={[
            { key: 'client', label: 'In den Büchern von', value: (l) => nameOf(l.clientId) }, { key: 'account', label: 'Konto', render: (l) => `${l.account} ${l.accountName}` }, { key: 'other', label: 'Steht für', value: (l) => nameOf(l.otherId) },
            { key: 'act', label: '', width: 60, sortable: false, render: (l) => mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label="Verknüpfung löschen" onClick={() => remove.mutate({ groupId: group.id, id: l.id })} /> },
          ]}
        />
      </Card>
      {adding && <LinkForm group={group} onClose={() => setAdding(false)} />}
    </>
  )
}

function Interim({ group, end, interim, apart }: { group: GroupData; end: string; interim: number; apart: number }) {
  const mayWrite = useCan('abschluss:write')
  const [stock, setStock] = useState<GroupData['stocks'][number] | 'new' | null>(null)
  const [adding, setAdding] = useState(false)
  const positions = api.costing.positionList.use()
  const removeAdjustment = api.costing.removeAdjustment.useMutation({ success: 'Anpassung gelöscht' })
  const nameOf = (id: number) => group.companies.find((c) => c.id === id)?.name ?? ''
  const label = (id: string) => positions.data?.find((p) => p.id === id)?.label ?? id
  const stocks = group.stocks.filter((s) => s.year === end)
  const older = group.stocks.filter((s) => s.year !== end)
  const columns = [
    { key: 'seller', label: 'Verkauft von', value: (s: GroupData['stocks'][number]) => nameOf(s.sellerId) }, { key: 'buyer', label: 'Liegt bei', value: (s: GroupData['stocks'][number]) => nameOf(s.buyerId) }, { key: 'position', label: 'Position', wide: true, value: (s: GroupData['stocks'][number]) => label(s.position).split(', ').at(-1) },
    { key: 'amount', label: 'Zum Konzernpreis', type: 'money' as const }, { key: 'margin', label: 'Gewinnanteil', type: 'number' as const, render: (s: GroupData['stocks'][number]) => percent(s.margin, 2) }, { key: 'profit', label: 'Zwischengewinn', type: 'money' as const, value: (s: GroupData['stocks'][number]) => Math.round((s.amount * s.margin) / 100) },
  ]
  return (
    <>
      <Card flush className="overflow-hidden" title={`Bestände aus Lieferungen im Konzern zum ${formatDate(end)}`} actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setStock('new')}>Bestand</Button>}>
        <Table rows={stocks} rowKey={(s) => s.id} onRow={mayWrite ? setStock : undefined} columns={columns} empty={<Empty title="Keine Bestände eingetragen">Ware, die ein Unternehmen vom anderen gekauft und noch nicht weiterverkauft hat, enthält Gewinn, den der Konzern noch nicht verdient hat (§ 304 HGB). Das gilt auch für Lieferungen von und an assoziierte Unternehmen.</Empty>} />
        {stocks.length > 0 && <p className="px-4 py-3 text-muted">Herausgerechnet sind {formatEuro(interim + apart)}{apart ? `, davon ${formatEuro(apart)} als Anteil an Geschäften mit assoziierten Unternehmen (§ 312 Abs. 5 HGB)` : ''}. Der Gewinn aus dem Bestand des Vorjahres gilt in diesem Jahr als verdient.</p>}
      </Card>
      {older.length > 0 && <Details label="Bestände anderer Jahre"><Card flush className="overflow-hidden"><Table rows={older} rowKey={(s) => s.id} onRow={mayWrite ? setStock : undefined} columns={[{ key: 'year', label: 'Stichtag', type: 'date' as const }, ...columns]} /></Card></Details>}
      <Card flush className="overflow-hidden" title="Weitere Anpassungen" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Anpassung</Button>}>
        <Table
          rows={group.adjustments.filter((a) => a.year === end)} rowKey={(a) => a.id}
          empty={<Empty title="Keine weiteren Anpassungen">Zum Beispiel für einheitliche Bewertung (§ 308 HGB) oder geklärte Unterschiede.</Empty>}
          columns={[
            { key: 'text', label: 'Text' }, { key: 'debit', label: 'Soll', value: (a) => label(a.debit) }, { key: 'credit', label: 'Haben', value: (a) => label(a.credit) }, { key: 'amount', label: 'Betrag', type: 'money' },
            { key: 'act', label: '', width: 60, sortable: false, render: (a) => mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label="Anpassung löschen" onClick={() => removeAdjustment.mutate({ groupId: group.id, id: a.id })} /> },
          ]}
        />
      </Card>
      {stock && <StockForm group={group} end={end} stock={stock === 'new' ? null : stock} onClose={() => setStock(null)} />}
      {adding && <AdjustmentForm group={group} end={end} onClose={() => setAdding(false)} />}
    </>
  )
}
