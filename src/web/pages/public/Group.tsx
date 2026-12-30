import { Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { methods } from '~/core/costing/methods.ts'
import { formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Details, Empty, Facts, Field, Fields, MoneyInput, Output, Select, Spinner, Table, TextInput } from '../../kit/index.ts'
import { memberOn, type Step, StepForm } from '../costing/StepForm.tsx'
import { percent } from '../costing/shared.tsx'
import { BodyDialog } from './BodyDialog.tsx'
import { BodyYearDialog } from './BodyYearDialog.tsx'
import { GroupLinks } from './GroupLinks.tsx'
import { GroupStatements } from './GroupStatements.tsx'
import { GroupTexts, Holdings } from './GroupTexts.tsx'
import { FormDialog, TownPage, type TownScope } from './shared.tsx'

export type Bodies = Out<'public', 'groupBodies'>
export type BodyRow = Bodies['bodies'][number]
type Tab = 'traeger' | 'abschluss' | 'abstimmung' | 'texte' | 'bericht'

export default function Group() {
  return (
    <TownPage<Tab>
      title="Gesamtabschluss" tabs={[{ value: 'traeger', label: 'Aufgabenträger' }, { value: 'abschluss', label: 'Abschluss' }, { value: 'abstimmung', label: 'Abstimmung' }, { value: 'texte', label: 'Anhang und Bericht' }, { value: 'bericht', label: 'Beteiligungsbericht' }]}
      actions={(tab, { clientId, year }) => (tab === 'bericht' ? <GroupOutput base={`/api/public/${clientId}/beteiligungsbericht?year=${year}`} /> : tab !== 'traeger' && <GroupOutput base={`/api/public/${clientId}/gesamtabschluss?year=${year}`} />)}
    >
      {(tab, scope) => (tab === 'traeger' ? <BodyList {...scope} /> : tab === 'abschluss' ? <GroupStatements {...scope} /> : tab === 'abstimmung' ? <GroupLinks {...scope} /> : tab === 'texte' ? <GroupTexts {...scope} /> : <Holdings {...scope} />)}
    </TownPage>
  )
}
const GroupOutput = ({ base }: { base: string }) => <Output files={[{ label: 'Entwurf als PDF', href: base }, { label: 'Endfassung als PDF', href: `${base}&final=1` }, { label: 'Excel', href: `${base}&format=xlsx` }]} />

const inclusion = (x: BodyRow) => (x.outside ? 'Nicht einbezogen' : x.method ? methods[x.method] : 'Nur Bericht')
function BodyList(scope: TownScope) {
  const { clientId, year } = scope
  const mayWrite = useCan('abschluss:write')
  const { data, error } = api.public.groupBodies.use({ clientId, year })
  const [editing, setEditing] = useState<BodyRow | 'new' | null>(null)
  const [figures, setFigures] = useState<BodyRow | null>(null)
  if (error) return <Callout tone="bad">{error.message}</Callout>
  if (!data) return <Spinner />
  return (
    <>
      <Duty scope={scope} data={data} />
      <Card flush className="overflow-hidden" title={`Aufgabenträger zum ${formatDate(data.end)}`} actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>Aufgabenträger</Button>}>
        <Table<BodyRow>
          rows={data.bodies} rowKey={(x) => x.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty title="Noch keine Aufgabenträger">Tragen Sie Gesellschaften, Eigenbetriebe, Anstalten und Zweckverbände ein, an denen die Kommune beteiligt ist. Führt die Kanzlei ihre Bücher, holt das Programm die Zahlen von dort.</Empty>}
          columns={[
            { key: 'name', label: 'Aufgabenträger', render: (x) => <><span className="font-medium">{x.name}</span><span className="block text-sm text-muted whitespace-normal">{data.kinds[x.kind]}{x.holder && `, gehalten über ${x.holder}`}<span className="lg:hidden">, {inclusion(x).toLowerCase()}</span></span>{x.problem && <span className="block text-sm text-warn whitespace-normal max-w-[60ch]">{x.problem}</span>}</> },
            { key: 'part', label: 'Anteil', type: 'number', render: (x) => percent(x.part, 2) },
            { key: 'method', label: 'Im Gesamtabschluss', wide: true, value: inclusion, render: (x) => <Badge tone={x.problem ? 'warn' : x.method && !x.outside ? 'accent' : 'plain'}>{inclusion(x)}</Badge> },
            { key: 'assets', label: 'Bilanzsumme', type: 'money', wide: true, value: (x) => x.figures?.assets ?? null },
            { key: 'result', label: 'Ergebnis', type: 'money', wide: true, value: (x) => x.figures?.result ?? null },
            { key: 'year', label: '', sortable: false, width: 150, render: (x) => mayWrite && <Button size="sm" onClick={(e) => (e.stopPropagation(), setFigures(x))}>Angaben {year}</Button> },
          ]}
        />
      </Card>
      {data.groupId !== null && <Steps groupId={data.groupId} end={data.end} />}
      {editing && <BodyDialog scope={scope} data={data} row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {figures && <BodyYearDialog scope={scope} row={figures} onClose={() => setFigures(null)} />}
    </>
  )
}

const paths = { accounts: 'Gesamtabschluss', holdings: 'Beteiligungsbericht' } as const
/** Whether the town has to make group accounts, what the size test says and what was decided. */
function Duty({ scope: { clientId, year, info }, data }: { scope: TownScope; data: Bodies }) {
  const mayWrite = useCan('abschluss:write')
  const [asking, setAsking] = useState<'decision' | 'town' | 'rule' | null>(null)
  const { rule, duty, year: own } = data
  const due = rule.months ? `${rule.months} Monate nach dem Jahresende` : null
  return (
    <Card title="Pflicht und Befreiung" actions={mayWrite && <>{data.own && <Button size="sm" icon={Pencil} onClick={() => setAsking('rule')}>Rechtsgrundlage</Button>}<Button size="sm" icon={Pencil} onClick={() => setAsking('decision')}>Entscheidung</Button></>}>
      <div className="flex flex-col gap-4 max-w-[100ch]">
        <p>{rule.duty}</p>
        {duty && (
          <Callout tone={duty.exempt ? 'good' : duty.exempt === false ? 'warn' : 'accent'} title="Größe der Aufgabenträger" actions={mayWrite && duty.years.some((y) => y.missing.includes('Jahresabschluss der Kommune')) && <Button size="sm" onClick={() => setAsking('town')}>Vorjahr der Kommune eintragen</Button>}>{duty.text}</Callout>
        )}
        {duty && duty.years.some((y) => y.ways.length > 0) && (
          <Details label="So ist gerechnet">
            <div className="flex flex-col gap-3">
              {duty.years.map((y) => (
                <div key={y.end}><p className="font-medium">{formatDate(y.end)}</p>
                  <ul className="flex flex-col gap-1 mt-1">{y.ways.map((way, i) => <li key={i} className="flex flex-col gap-1">{way.map((t) => <span key={t.text} className="flex flex-wrap items-center gap-x-2">{t.text}: <b className="font-semibold tabular-nums">{t.value}</b><span className="text-muted">{t.limit}</span>{t.ok !== null && <Badge tone={t.ok ? 'good' : 'warn'}>{t.ok ? 'eingehalten' : 'überschritten'}</Badge>}</span>)}</li>)}</ul>
                </div>
              ))}
              <p className="text-muted">Aufgabenträger, die nicht einbezogen sind, zählen nicht mit.</p>
            </div>
          </Details>
        )}
        <Facts columns={2} items={[
          ['Rechtsgrundlage', rule.law || 'Noch nicht eingetragen'], ['Beteiligungsbericht', rule.holdings.law || 'Noch nicht eingetragen'],
          ...(due ? [['Aufzustellen', due] as [string, string]] : []), ...(rule.decision ? [['Beschluss', `${rule.decision.who}, ${rule.decision.law}`] as [string, string]] : []),
          ['Entschieden für', own.path ? `${paths[own.path]}${own.decidedOn ? `, am ${formatDate(own.decidedOn)}` : ''}${own.decision ? `, ${own.decision}` : ''}` : 'Noch offen'], ...(own.adoptedOn ? [['Festgestellt', formatDate(own.adoptedOn)] as [string, string]] : []),
        ]} />
        <Details label="Was das Landesrecht sagt">
          <ul className="flex flex-col gap-2">
            {[rule.minorText, rule.holdings.when, rule.decision?.note, rule.onlyFor && `Die Pflicht trifft nur die ${rule.onlyFor}.`, rule.firstYear && `Zum ersten Mal für das Haushaltsjahr ${rule.firstYear}.`].filter(Boolean).map((t) => <li key={t}>{t}</li>)}
            {data.bodies.filter((x) => x.minor).map((x) => <li key={x.id}>{x.name}: {x.minor!.text}. {x.minor!.ok ? 'Darf nach der Größe fehlen.' : 'Muss nach der Größe dazugehören.'}</li>)}
            {rule.source && <li className="text-muted">Gelesen am {formatDate(data.asOf)}{rule.official ? ' beim Landesrecht' : ' in einer privaten Gesetzessammlung, bitte vergleichen Sie den Wortlaut'}: <a className="text-accent break-all" href={rule.source} target="_blank" rel="noreferrer">{rule.source}</a></li>}
          </ul>
        </Details>
      </div>
      {asking === 'decision' && <Decision clientId={clientId} year={year} council={info.texts.council} own={own} onClose={() => setAsking(null)} />}
      {asking === 'town' && <TownSize clientId={clientId} year={year - 1} onClose={() => setAsking(null)} />}
      {asking === 'rule' && <Rule clientId={clientId} rule={rule} onClose={() => setAsking(null)} />}
    </Card>
  )
}

function Decision({ clientId, year, council, own, onClose }: { clientId: number; year: number; council: string; own: Bodies['year']; onClose: () => void }) {
  const [form, setForm] = useState({ path: own.path, decidedOn: own.decidedOn, decision: own.decision, adoptedOn: own.adoptedOn })
  const save = api.public.saveGroupYear.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <FormDialog title={`Entscheidung für ${year}`} action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, year, ...form })}>
      <Fields>
        <Field label="Die Kommune erstellt"><Select value={form.path} empty="Noch offen" onChange={(path) => setForm({ ...form, path: path || null })} options={paths} /></Field>
        <Field label={`Beschluss (${council}) vom`}><DateInput value={form.decidedOn} onChange={(decidedOn) => setForm({ ...form, decidedOn })} /></Field>
        <Field label="Vorlage oder Aktenzeichen"><TextInput value={form.decision} onChange={(decision) => setForm({ ...form, decision })} /></Field>
        <Field label="Festgestellt am"><DateInput value={form.adoptedOn} onChange={(adoptedOn) => setForm({ ...form, adoptedOn })} /></Field>
      </Fields>
    </FormDialog>
  )
}

const sizes = { assets: 'Bilanzsumme', income: 'Ordentliche Erträge', expenses: 'Aufwendungen', provisions: 'Rückstellungen', debts: 'Verbindlichkeiten', loans: 'davon Kredite' } as const
type SizeKey = keyof typeof sizes
/** The size test looks at two balance sheet dates; the older one may lie before the first year kept here. */
function TownSize({ clientId, year, onClose }: { clientId: number; year: number; onClose: () => void }) {
  const [form, setForm] = useState<Partial<Record<SizeKey, number | null>>>({})
  const save = api.public.saveGroupYear.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const keys = Object.keys(sizes) as SizeKey[]
  return (
    <FormDialog title={`Zahlen der Kommune zum 31.12.${year}`} hint="Aus dem festgestellten Jahresabschluss, weil dieses Jahr nicht im Programm geführt wird" action="Speichern" busy={save.isPending} disabled={!form.assets || !form.income} onClose={onClose} onSubmit={() => save.mutate({ clientId, year, town: Object.fromEntries(keys.map((key) => [key, form[key] ?? 0])) as Record<SizeKey, number> })}>
      <Fields>{keys.map((key) => <Field key={key} label={sizes[key]}><MoneyInput value={form[key]} onChange={(v) => setForm({ ...form, [key]: v })} /></Field>)}</Fields>
    </FormDialog>
  )
}

function Rule({ clientId, rule, onClose }: { clientId: number; rule: Bodies['rule']; onClose: () => void }) {
  const [form, setForm] = useState({ name: rule.name, law: rule.law, report: rule.report, holdings: rule.holdings.law })
  const save = api.public.saveGroupRule.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <FormDialog title="Rechtsgrundlage Ihres Landes" hint="Steht so im Abschluss und im Beteiligungsbericht" action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, ...form })}>
      <Fields columns={1}>
        <Field label="Name des Abschlusses"><TextInput value={form.name} onChange={(name) => setForm({ ...form, name })} /></Field>
        <Field label="Vorschrift zum Abschluss"><TextInput value={form.law} onChange={(law) => setForm({ ...form, law })} placeholder="zum Beispiel § 93 GO" /></Field>
        <Field label="Name des Berichts dazu"><TextInput value={form.report} onChange={(report) => setForm({ ...form, report })} /></Field>
        <Field label="Vorschrift zum Beteiligungsbericht"><TextInput value={form.holdings} onChange={(holdings) => setForm({ ...form, holdings })} /></Field>
      </Fields>
    </FormDialog>
  )
}

/** Shares bought or sold later; the group accounts change from that day on. */
function Steps({ groupId, end }: { groupId: number; end: string }) {
  const mayWrite = useCan('abschluss:write')
  const { data: group } = api.costing.group.use({ id: groupId })
  const [stepping, setStepping] = useState<{ member: NonNullable<typeof group>['members'][number]; step: Step | null } | null>(null)
  if (!group?.members.length) return null
  const steps = group.members.flatMap((member) => member.steps.map((step, i) => ({ member, step, before: member.steps[i - 1] ?? member })))
  return (
    <Card flush className="overflow-hidden" title="Spätere Käufe und Verkäufe" actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setStepping({ member: group.members[0]!, step: null })}>Kauf oder Verkauf</Button>}>
      <Table
        rows={steps} rowKey={({ step }) => step.id} onRow={mayWrite ? setStepping : undefined}
        empty={<Empty title="Keine späteren Käufe und Verkäufe">Ändern sich Anteil oder Einfluss nach der ersten Einbeziehung, tragen Sie den Tag hier ein. Der Gesamtabschluss rechnet ab dann mit dem neuen Stand.</Empty>}
        columns={[
          { key: 'day', label: 'Tag', type: 'date', value: ({ step }) => step.day }, { key: 'name', label: 'Aufgabenträger', value: ({ member }) => member.name }, { key: 'share', label: 'Anteil', sortable: false, render: ({ step, before }) => `${percent(before.share, 2)} → ${percent(step.share, 2)}` },
          { key: 'method', label: 'Danach', wide: true, value: ({ step }) => (step.share ? methods[step.method] : 'Verkauft') }, { key: 'price', label: 'Preis', type: 'money', value: ({ step }) => step.price },
        ]}
      />
      {stepping && <StepForm group={group} member={memberOn(stepping.member, stepping.member.acquired)} step={stepping.step} onClose={() => setStepping(null)} />}
    </Card>
  )
}
