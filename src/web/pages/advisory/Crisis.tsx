import { BookOpen, FileText, Mail } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { type Amount, assessCrisis, crisisFindings, type CrisisInput, liquidityWords, meetingText } from '~/core/advisory/crisis.ts'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro, round, sum } from '~/core/money.ts'
import { api, type ApiError, documentUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Chart, Checkbox, confirm, DateInput, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Stat, Stats, Switch, Table, TextArea, TextInput, toast } from '../../kit/index.ts'
import { Cash, type EditColumn, type Editor, EditRows, whole } from './shared.tsx'

type Notice = Out<'advisory', 'notices'>[number]
const text = <T extends { label: string }>(): EditColumn<T> => ({ label: 'Posten', width: 'minmax(0,1fr)', cell: (r, put) => <TextInput aria-label="Posten" value={r.label} onChange={(label) => put({ label } as Partial<T>)} /> })
const money = <T,>(label: string, key: keyof T, width = '130px'): EditColumn<T> => ({ label, width, right: true, cell: (r, put) => <MoneyInput aria-label={label} value={r[key] as number | null} onChange={(v) => put({ [key]: v ?? 0 } as Partial<T>)} /> })

function List({ title, rows, onChange, hint, children }: { title: string; rows: Amount[]; onChange: (rows: Amount[]) => void; hint?: string; children?: ReactNode }) {
  return (
    <Card title={title} actions={<span className="font-semibold">{formatEuro(sum(rows.map((r) => r.amount)))}</span>}>
      <EditRows<Amount> narrow rows={rows} onChange={onChange} add="Posten" empty={hint} create={() => ({ label: '', amount: 0 })} columns={[text<Amount>(), money<Amount>('Betrag', 'amount')]} />
      {children}
    </Card>
  )
}

export function Crisis({ input: i, set, notes }: Editor<'crisis'>) {
  const client = useClient()
  const c = useMemo(() => assessCrisis(i), [i])
  const l = c.liquidity
  const refill = async () => {
    if (!(await confirm({ title: 'Zahlen neu aus den Büchern holen?', text: 'Stichtag wird heute. Ihre Eingaben zu Beträgen werden ersetzt; Fortführung, Begründung und Rat bleiben.', action: 'Neu holen' }))) return
    const found = await api.advisory.crisisFigures.call({ clientId: client.id }).catch((e: ApiError) => toast(e.message, 'bad'))
    if (!found) return
    const { goingConcern: _, reasons: __, ...fresh } = found
    set(fresh)
  }
  const words = liquidityWords[l.state]
  return (
    <>
      <Stats>
        <Stat label="Zahlungsfähigkeit, § 17 InsO" value={words.title} tone={l.state === 'unable' ? 'bad' : l.state === 'able' ? 'good' : 'warn'} delta={l.gap > 0 ? `Lücke ${formatEuro(l.gap)}, ${l.percent.toLocaleString('de-DE')} %` : `Überschuss nach drei Wochen ${whole(-l.gap)}`} />
        <Stat label="In 24 Monaten, § 18 InsO" value={!i.months.length ? 'ohne Planung' : c.threatened ? `Engpass ${formatMonth(c.threatened.month)}` : 'gedeckt'} tone={c.threatened ? 'bad' : i.months.length ? 'good' : 'plain'} delta={c.threatened ? `es fehlen ${whole(c.threatened.gap)}` : undefined} />
        <Stat label="Überschuldung, § 19 InsO" value={{ none: 'nicht anwendbar', open: 'offen', concern: 'nein, Fortführung', covered: 'nein, gedeckt', over: 'ja' }[c.debt.state]} tone={c.debt.state === 'over' ? 'bad' : c.debt.state === 'open' ? 'warn' : 'plain'} delta={c.debt.state === 'over' ? `es fehlen ${whole(c.debt.gap)}` : undefined} />
        <Stat label="Antrag spätestens" value={c.applyUntil ? formatDate(c.applyUntil) : '–'} tone={c.applyUntil ? 'bad' : 'plain'} delta={c.applyUntil ? 'gerechnet ab dem Stichtag' : undefined} />
      </Stats>
      <p className="text-muted max-w-[95ch]">{words.text}{c.meeting && ` ${meetingText(i, c.meeting)}`} Die Rechnung ordnet die Zahlen, sie ersetzt keine Prüfung der Insolvenzreife.</p>
      <Card title="Grundlage" actions={<Button size="sm" icon={BookOpen} onClick={() => void refill()}>Neu aus den Büchern</Button>}>
        <Fields>
          <Field label="Stichtag"><DateInput value={i.date} onChange={(date) => date && set({ date })} /></Field>
          <Cash label="Freie Kreditlinie" hint="Zugesagt und noch nicht genutzt" value={i.creditFree} onChange={(creditFree) => set({ creditFree })} />
        </Fields>
        <Switch checked={i.limited} onChange={(limited) => set({ limited })} label="Kein Mensch haftet persönlich" hint="GmbH, UG, AG, GmbH & Co. KG: Pflicht zum Antrag (§ 15a InsO) und Prüfung der Überschuldung" />
      </Card>
      <div className="grid gap-4 items-start lg:grid-cols-2">
        <List title="Flüssige Mittel am Stichtag" rows={i.funds} onChange={(funds) => set({ funds })} hint="Bank und Kasse, ohne überzogene Konten." />
        <List title="Fällig am Stichtag" rows={i.due} onChange={(due) => set({ due })} hint="Alles, was fällig und eingefordert ist. Gestundetes zählt nicht." />
        <List title="Kommt in drei Wochen" rows={i.soonIn} onChange={(soonIn) => set({ soonIn })} hint="Sichere Eingänge der nächsten 21 Tage." />
        <List title="Wird in drei Wochen fällig" rows={i.soonOut} onChange={(soonOut) => set({ soonOut })} hint="Löhne, Steuern, Raten, Lieferanten." />
      </div>
      <Weeks i={i} c={c} set={set} />
      <Months i={i} c={c} set={set} />
      {i.limited && <Debt i={i} c={c} set={set} />}
      {notes}
      <Notices findings={crisisFindings(i, c)} />
    </>
  )
}
interface PartProps {
  i: CrisisInput
  c: ReturnType<typeof assessCrisis>
  set: (change: Partial<CrisisInput>) => void
}

function Weeks({ i, c, set }: PartProps) {
  const [editing, setEditing] = useState(false)
  if (!i.weeks.length) return null
  return (
    <Card title="Die nächsten 13 Wochen" actions={<Button size="sm" onClick={() => setEditing(!editing)}>{editing ? 'Fertig' : 'Zahlen ändern'}</Button>}>
      <Chart height={180} labels={c.weeks.map((w) => formatDate(w.to).slice(0, 6))} series={[{ label: 'Stand mit Kreditlinie', values: c.weeks.map((w) => w.room) }]} />
      {editing && <div className="mt-3"><Table rows={c.weeks.map((w, n) => ({ ...w, n }))} rowKey={(w) => w.n} columns={[
        { key: 'from', label: 'Woche', sortable: false, render: (w) => `${formatDate(w.from).slice(0, 6)} bis ${formatDate(w.to)}` },
        ...(['in', 'out'] as const).map((key) => ({ key, label: key === 'in' ? 'Einzahlungen' : 'Auszahlungen', sortable: false, width: 150, render: (w: { n: number; in: number; out: number }) => <MoneyInput className="min-w-28" aria-label={`${key === 'in' ? 'Einzahlungen' : 'Auszahlungen'} Woche ${w.n + 1}`} value={w[key]} onChange={(v) => set({ weeks: i.weeks.map((x, k) => (k === w.n ? { ...x, [key]: v ?? 0 } : x)) })} /> })),
        { key: 'room', label: 'Mit Kreditlinie', type: 'money', sortable: false },
      ]} /></div>}
    </Card>
  )
}

function Months({ i, c, set }: PartProps) {
  const [editing, setEditing] = useState(false)
  const [growth, setGrowth] = useState<{ in: number | null; out: number | null }>({ in: 0, out: 0 })
  const base = i.months[2] ?? i.months[0] ?? { in: 0, out: 0, financing: 0 }
  // From the third month on, year by year.
  const spread = () => set({ months: Array.from({ length: 24 }, (_, n) => (n < 2 && i.months[n] ? i.months[n] : { ...(i.months[n] ?? base), in: round(base.in * (1 + (growth.in ?? 0) / 100) ** (n / 12)), out: round(base.out * (1 + (growth.out ?? 0) / 100) ** (n / 12)) })) })
  return (
    <Card title="Die nächsten 24 Monate" actions={<Button size="sm" onClick={() => setEditing(!editing)}>{editing ? 'Fertig' : 'Planung ändern'}</Button>}>
      {i.months.length ? <Chart height={180} labels={c.months.map((m, n) => (n % 3 ? '' : `${m.month.slice(5)}/${m.month.slice(2, 4)}`))} series={[{ label: 'Stand mit Kreditlinie', values: c.months.map((m) => m.room) }]} /> : <p className="text-muted">Noch keine Planung. Mit „Planung ändern“ Monatswerte eintragen und fortschreiben.</p>}
      {editing && (
        <div className="grid gap-4 mt-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-40"><Field label="Einzahlungen, % im Jahr"><NumberInput value={growth.in} onChange={(v) => setGrowth({ ...growth, in: v })} /></Field></div>
            <div className="w-40"><Field label="Auszahlungen, % im Jahr"><NumberInput value={growth.out} onChange={(v) => setGrowth({ ...growth, out: v })} /></Field></div>
            <Button onClick={spread}>Ab dem dritten Monat fortschreiben</Button>
          </div>
          <Table rows={c.months.map((m, n) => ({ ...m, n }))} rowKey={(m) => m.n} height="420px" columns={[
            { key: 'month', label: 'Monat', sortable: false, render: (m) => formatMonth(m.month) },
            ...(['in', 'out', 'financing'] as const).map((key) => ({ key, label: { in: 'Einzahlungen', out: 'Auszahlungen', financing: 'Finanzierung' }[key], sortable: false, width: 140, render: (m: { n: number; month: string; in: number; out: number; financing: number }) => <MoneyInput className="min-w-28" aria-label={`${{ in: 'Einzahlungen', out: 'Auszahlungen', financing: 'Finanzierung' }[key]} ${m.month}`} value={m[key]} onChange={(v) => set({ months: i.months.map((x, k) => (k === m.n ? { ...x, [key]: v ?? 0 } : x)) })} /> })),
            { key: 'room', label: 'Mit Kreditlinie', type: 'money', sortable: false },
          ]} />
          <p className="text-sm text-muted">Finanzierung: neue Kredite und Einlagen, Tilgungen mit Minus. Die ersten Werte sind der Schnitt der nächsten 13 Wochen.</p>
        </div>
      )}
    </Card>
  )
}

type Asset = CrisisInput['assets'][number]
type Owed = CrisisInput['debts'][number]
function Debt({ i, c, set }: PartProps) {
  return (
    <Card title="Überschuldung">
      <div className="grid gap-4 [&>*]:min-w-0">
        <div className="grid gap-1.5"><p>Ist die Fortführung in den nächsten zwölf Monaten überwiegend wahrscheinlich?</p><Segmented label="Fortführung" value={i.goingConcern} onChange={(goingConcern) => set({ goingConcern })} items={[{ value: 'open', label: 'Noch offen' }, { value: 'yes', label: 'Ja' }, { value: 'no', label: 'Nein' }]} /></div>
        <Field label="Begründung" hint="Wille zur Fortführung, Konzept und eine Planung, die zwölf Monate trägt"><TextArea rows={2} value={i.reasons} onChange={(reasons) => set({ reasons })} /></Field>
        {i.goingConcern !== 'yes' && (
          <div className="grid gap-5 items-start xl:grid-cols-2 [&>*]:min-w-0">
            <div><h3 className="font-semibold mb-2">Vermögen, wenn alles verkauft würde</h3><EditRows<Asset> rows={i.assets} onChange={(assets) => set({ assets })} add="Vermögen" create={() => ({ label: '', book: 0, liquidation: 0 })} columns={[text<Asset>(), money<Asset>('Buchwert', 'book', '110px'), { label: 'Verkaufswert', width: '110px', right: true, cell: (r, put) => <MoneyInput aria-label="Verkaufswert" placeholder="offen" value={r.liquidation} onChange={(liquidation) => put({ liquidation })} /> }]} /></div>
            <div><h3 className="font-semibold mb-2">Verbindlichkeiten</h3><EditRows<Owed> rows={i.debts} onChange={(debts) => set({ debts })} add="Verbindlichkeit" create={() => ({ label: '', amount: 0, subordinated: false })} columns={[text<Owed>(), money<Owed>('Betrag', 'amount', '110px'), { label: 'Nachrang', width: '80px', cell: (r, put) => <Checkbox checked={r.subordinated} onChange={(subordinated) => put({ subordinated })} label="" aria-label="Nachrang vereinbart" /> }]} /></div>
            <p className="xl:col-span-2">{formatEuro(c.debt.assets)} Vermögen gegen {formatEuro(c.debt.debts)} Verbindlichkeiten: {c.debt.gap > 0 ? <b className="text-bad">es fehlen {formatEuro(c.debt.gap)}</b> : <b>gedeckt</b>}.{c.debt.unvalued > 0 && ` ${c.debt.unvalued} Posten sind noch nicht bewertet und zählen mit dem Buchwert.`}</p>
          </div>
        )}
        <Fields><Cash label="Gezeichnetes Kapital" value={i.capital} onChange={(capital) => set({ capital })} /><Cash label="Eigenkapital laut Büchern" value={i.equity} onChange={(equity) => set({ equity })} /></Fields>
      </div>
    </Card>
  )
}

function Notices({ findings }: { findings: string[] }) {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const { data } = api.advisory.notices.use({ clientId: client.id })
  const [writing, setWriting] = useState(false)
  const [confirming, setConfirming] = useState<Notice | null>(null)
  return (
    <Card title="Hinweis an den Mandanten (§ 102 StaRUG)" flush actions={mayWrite && <Button size="sm" icon={Mail} look={findings.length ? 'primary' : 'plain'} onClick={() => setWriting(true)}>Hinweis schreiben</Button>}>
      {findings.length > 0 && !data?.length && <div className="px-4 pb-3"><Callout tone="warn">Wer den Jahresabschluss erstellt, muss auf offenkundige Anhaltspunkte für einen Insolvenzgrund hinweisen, wenn dem Mandanten das nicht bewusst sein dürfte.</Callout></div>}
      <Table<Notice> rows={data} rowKey={(n) => n.id} empty={<Empty title="Noch kein Hinweis">Der Entwurf nennt Feststellungen und Pflichten. Hier bleibt festgehalten, wann Sie hingewiesen haben und ob der Mandant den Erhalt bestätigt hat.</Empty>} columns={[
        { key: 'date', label: 'Vom', type: 'date', width: 110 }, { key: 'findings', label: 'Feststellungen', sortable: false, render: (n) => <span className="block py-1">{n.findings.length ? n.findings.map((f) => f.split(':')[0]).join(', ') : 'allgemeiner Hinweis'}{n.note && <span className="block text-sm text-muted">{n.note}</span>}</span> }, { key: 'person', label: 'Wer', wide: true },
        { key: 'state', label: 'Stand', wide: true, render: (n) => <Badge tone={n.confirmedOn ? 'good' : n.state === 'sent' ? 'accent' : 'warn'}>{n.confirmedOn ? `bestätigt am ${formatDate(n.confirmedOn)}` : { sent: 'verschickt', draft: 'Entwurf in der Post', gone: 'Entwurf gelöscht' }[n.state]}</Badge> },
        { key: 'do', label: '', sortable: false, width: 220, render: (n) => <span className="flex justify-end gap-1.5">{n.documentId ? <Button size="sm" icon={FileText} href={documentUrl(client.id, n.documentId)}>Brief</Button> : n.state === 'draft' && <Button size="sm" href="/post">Zur Post</Button>}{mayWrite && !n.confirmedOn && n.state !== 'gone' && <Button size="sm" onClick={() => setConfirming(n)}>Bestätigt</Button>}</span> },
      ]} />
      {writing && <WriteNotice onClose={() => setWriting(false)} />}
      {confirming && <Confirm notice={confirming} onClose={() => setConfirming(null)} />}
    </Card>
  )
}

function WriteNotice({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const caseId = Number(new URLSearchParams(location.search).get('fall')) || null
  const { data: cases } = api.advisory.cases.use({ clientId: client.id, kind: 'crisis' })
  const id = cases?.find((x) => x.id === caseId)?.id ?? cases?.[0]?.id
  const { data, error } = api.advisory.noticeDraft.use(id ? { clientId: client.id, caseId: id } : false, { keepPrevious: false })
  const [form, setForm] = useState<{ subject?: string; body?: string }>({})
  const send = api.advisory.sendNotice.useMutation({ success: 'Der Brief liegt als Entwurf in der Post der Kanzlei', onSuccess: onClose })
  const [subject, body] = [form.subject ?? data?.subject ?? '', form.body ?? data?.body ?? '']
  return (
    <Dialog open size="lg" onClose={onClose} title="Hinweis nach § 102 StaRUG" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="notice" busy={send.isPending} disabled={!id || body.length < 50}>In die Post</Button></>}>
      {error ? <Callout tone="bad">{error.message}</Callout> : (
        <Form id="notice" onSubmit={() => id && send.mutate({ clientId: client.id, caseId: id, subject, body })} className="grid gap-4">
          <Field label="Betreff"><TextInput value={subject} onChange={(v) => setForm({ ...form, subject: v })} /></Field>
          <Field label="Text"><TextArea rows={20} value={body} onChange={(v) => setForm({ ...form, body: v })} /></Field>
          <p className="text-muted">Prüfen und ergänzen Sie den Text. Verschickt wird er unter Post, per Brief, E-Mail oder Portal.</p>
        </Form>
      )}
    </Dialog>
  )
}

function Confirm({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  const client = useClient()
  const [day, setDay] = useState<string | null>(today())
  const [note, setNote] = useState(notice.note ?? '')
  const save = api.advisory.confirmNotice.useMutation({ success: 'Eingetragen', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Erhalt bestätigt" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="confirm" busy={save.isPending} disabled={!day}>Eintragen</Button></>}>
      <Form id="confirm" onSubmit={() => save.mutate({ clientId: client.id, id: notice.id, confirmedOn: day, note: note || null })} className="grid gap-4"><Field label="Am"><DateInput value={day} onChange={setDay} /></Field><Field label="Notiz"><TextInput value={note} onChange={setNote} placeholder="Per E-Mail von der Geschäftsführung" /></Field></Form>
    </Dialog>
  )
}
