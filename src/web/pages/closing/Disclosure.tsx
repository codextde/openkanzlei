import { Copy, Download, FileText, Paperclip } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, documentUrl, fileUrl, type Out, upload } from '../../api.ts'
import { Badge, Button, Callout, Card, cx, DateInput, Empty, Facts, Field, Form, Menu, Money, Page, Segmented, Spinner, Tabs, TextInput, toast } from '../../kit/index.ts'
import { Hint, Law, useYear } from './parts.tsx'
import { publicityNews } from './PublicityDialog.tsx'

type Data = Extract<Out<'closing', 'disclosure'>, { must: true }>
type State = NonNullable<Data['state']>
type Tab = 'steps' | 'values' | 'notes'

/** Publication in the Unternehmensregister (§§ 325 to 329 HGB). */
export default function Disclosure() {
  const { key, year } = useYear()
  const [tab, setTab] = useState<Tab>('steps')
  const { data, error } = api.closing.disclosure.use(key)
  if (error) return <Page title="Offenlegung"><Empty title={error.message} /></Page>
  if (!data) return <Spinner />
  if (!data.must) return <Page title="Offenlegung">{data.publicity !== 'none' && <Callout tone={publicityNews[data.publicity].tone} title={publicityNews[data.publicity].title} actions={<Button size="sm" href="/abschluss">Jahresabschluss</Button>}>{publicityNews[data.publicity].text}</Callout>}<Empty title="Keine Offenlegung nötig">{data.legalForm}: {data.reason}</Empty></Page>
  const done = data.state?.publishedOn
  const base = `closing/${key.clientId}/${key.fiscalYearId}`
  return (
    <Page title={<>Offenlegung {year.name} {done ? <Badge tone="good">{data.way === 'deposit' ? 'hinterlegt' : 'veröffentlicht'} am {formatDate(done)}</Badge> : <Badge tone={data.overdue ? 'bad' : data.soon ? 'warn' : 'plain'}>bis {formatDate(data.due)}</Badge>}</>} hint={data.sizeName}
      actions={<><Button icon={FileText} href={fileUrl(`${base}/pdf/publication`)}>Vorschau</Button>
        <Menu trigger={(p) => <Button icon={Download} {...p}>Dateien</Button>} items={[{ label: 'XHTML mit Bilanz und Texten', href: fileUrl(`${base}/publication.xhtml`) }, { label: 'Zahlen als Tabelle (CSV)', href: fileUrl(`${base}/publication.csv`) }]} /></>}>
      {data.overdue && <Callout tone="bad" title="Die Frist ist abgelaufen">{data.fineOnRequest ? `Auf Antrag des Prüfungsverbands, eines Mitglieds, eines Gläubigers oder eines Arbeitnehmers droht das Bundesamt für Justiz ein Ordnungsgeld ab ${formatEuro(data.fine.from)} an (§ 339 Abs. 3 HGB).` : `Das Bundesamt für Justiz droht ein Ordnungsgeld ab ${formatEuro(data.fine.from)} an${data.byAct ? ' (§ 21 PublG)' : ''}.`} Wer nach der Androhung zu spät, aber vor der Entscheidung einreicht, zahlt {formatEuro(data.fine.reduced)} (§ 335 Abs. 4 HGB).</Callout>}
      {data.missing.length > 0 && <Callout tone="warn" title="In den Texten fehlen Angaben" actions={<Button size="sm" href="/abschluss/bericht">Texte</Button>}>{data.missing.length === 1 ? 'Eine Stelle ist' : `${data.missing.length} Stellen sind`} noch nicht ausgefüllt.</Callout>}
      <Tabs value={tab} onChange={setTab} items={[{ value: 'steps', label: 'Schritte' }, { value: 'values', label: 'Werte für das Webformular' }, { value: 'notes', label: 'Texte' }]} />
      {tab === 'steps' && <StepsTab data={data} />}
      {tab === 'values' && <Values data={data} />}
      {tab === 'notes' && <Texts data={data} />}
    </Page>
  )
}

function StepsTab({ data }: { data: Data }) {
  const { key, client, mayWork, year } = useYear()
  const [form, setForm] = useState<State>(data.state ?? { way: data.way, approvedOn: null, sentOn: null, orderNumber: null, publishedOn: null, proofId: null, note: null })
  const [proof, setProof] = useState(data.proof)
  const save = api.closing.saveDisclosure.useMutation({ success: 'Gespeichert' })
  const version = api.closing.createVersion.useMutation({ success: 'Fassung bei den Dokumenten abgelegt' })
  const set = (change: Partial<State>) => setForm({ ...form, ...change })
  const attach = (files: FileList | null) => files?.length && void upload<{ id: number; name: string }>(`closing/${key.clientId}/${key.fiscalYearId}/file`, [files[0]!]).then((r) => (set({ proofId: r.id }), setProof(r.name)), (e: Error) => toast(e.message, 'bad'))
  const steps: { title: string; body: React.ReactNode; done: boolean }[] = [
    {
      title: 'Feststellung eintragen', done: Boolean(form.approvedOn),
      body: <><p className="text-muted">Offengelegt wird der festgestellte Abschluss. Der Tag des Beschlusses steht mit im Text (§ 328 Abs. 1a HGB).</p><Field label="Festgestellt am" className="max-w-44"><DateInput disabled={!mayWork} reference={year.end} value={form.approvedOn} onChange={(approvedOn) => set({ approvedOn })} /></Field></>,
    },
    {
      title: data.canDeposit ? 'Veröffentlichen oder hinterlegen' : 'Umfang prüfen', done: Boolean(form.approvedOn),
      body: <>
        {data.canDeposit && <><div><Segmented label="Weg" value={form.way} onChange={(way) => mayWork && set({ way })} items={[{ value: 'deposit', label: 'Hinterlegen' }, { value: 'publish', label: 'Veröffentlichen' }]} /></div><p className="text-muted">Hinterlegte Bilanzen sieht nur, wer eine Kopie beantragt und bezahlt (§ 326 Abs. 2 HGB).</p></>}
        <ul className="grid gap-1.5">{data.documents.map((d) => <li key={d.key}><span className="font-medium">{d.title}</span> <Law>{d.law}</Law>{d.note && <span className="block text-sm text-muted">{d.note}</span>}</li>)}</ul>
        {data.declaration && form.way === 'deposit' && <CopyText label="Erklärung zur Hinterlegung" text={data.declaration} />}
      </>,
    },
    {
      title: 'Beim Unternehmensregister einreichen', done: Boolean(form.sentOn),
      body: <>
        <ol className="grid gap-1 list-decimal pl-5 text-muted">
          <li>Auf <a className="text-accent" href="https://publikations-plattform.de" target="_blank" rel="noreferrer">publikations-plattform.de</a> anmelden. Beim ersten Mal ist eine elektronische Identifizierung nötig.</li>
          <li>Auftrag „Rechnungslegungsunterlagen“ anlegen und das Webformular wählen.</li>
          <li>Werte und Texte aus den Reitern hier übertragen. Die Reihenfolge ist dieselbe.</li>
          <li>Absenden und die Auftragsnummer unten notieren.</li>
        </ol>
        <p className="text-sm text-muted">Gebühr nach dem JVKostG: {formatEuro(data.fee)} im Jahr, zu zahlen vom Mandanten. Eine fertige XML-Datei für den direkten Import gibt es noch nicht: Das Schema bekommt nur, wer sich beim Unternehmensregister registriert.</p>
        <div className="grid gap-3 sm:grid-cols-2 max-w-[460px]"><Field label="Eingereicht am"><DateInput disabled={!mayWork} value={form.sentOn} onChange={(sentOn) => set({ sentOn })} /></Field><Field label="Auftragsnummer"><TextInput disabled={!mayWork} maxLength={60} value={form.orderNumber} onChange={(orderNumber) => set({ orderNumber })} /></Field></div>
      </>,
    },
    {
      title: 'Nachweis ablegen', done: Boolean(form.publishedOn),
      body: <>
        <Field label={form.way === 'deposit' ? 'Hinterlegt am' : 'Veröffentlicht am'} className="max-w-44" hint="Damit ist die Frist erledigt."><DateInput disabled={!mayWork} value={form.publishedOn} onChange={(publishedOn) => set({ publishedOn })} /></Field>
        <div className="flex items-center gap-2">
          {mayWork && <label className="inline-flex items-center gap-1.5 h-[34px] px-3.5 rounded-md border border-line-strong bg-surface hover:bg-hover font-medium cursor-pointer focus-within:outline-2 focus-within:outline-accent"><Paperclip size={16} />{proof ? 'Andere Datei' : 'Bestätigung anhängen'}<input type="file" className="sr-only" onChange={(e) => attach(e.target.files)} /></label>}
          {proof && form.proofId && <a className="text-accent truncate" href={documentUrl(client.id, form.proofId)} target="_blank" rel="noreferrer">{proof}</a>}
        </div>
      </>,
    },
  ]
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
      <Form onSubmit={() => save.mutate({ ...key, ...form })} className="grid gap-4">
        {steps.map((s, i) => (
          <Card key={s.title}>
            <div className="grid grid-cols-[28px_minmax(0,1fr)] gap-3">
              <span className={cx('w-6 h-6 rounded-full text-sm font-semibold flex items-center justify-center', s.done ? 'bg-good text-surface' : 'bg-sunken text-muted')}>{i + 1}</span>
              <div className="grid gap-3"><h2 className="font-semibold">{s.title}</h2>{s.body}</div>
            </div>
          </Card>
        ))}
        {mayWork && <div className="flex flex-wrap gap-2"><Button look="primary" type="submit" busy={save.isPending}>Speichern</Button><Button disabled={!data.state?.approvedOn} busy={version.isPending} onClick={() => version.mutate({ ...key, kind: 'publication', draft: false, note: null })}>Offengelegte Fassung ablegen</Button></div>}
      </Form>
      <Card title="Überblick"><Facts items={[['Größe', data.sizeName], ['Frist', formatDate(data.due)], ['Gebühr', formatEuro(data.fee)], ['Ordnungsgeld ab', formatEuro(data.fine.from)], ['bei verspäteter Einreichung', formatEuro(data.fine.reduced)]]} /></Card>
    </div>
  )
}

function CopyText({ label, text }: { label: string; text: string }) {
  return (
    <div className="border border-line rounded-lg px-3 py-2 grid gap-1"><div className="flex items-center justify-between"><span className="text-sm text-muted">{label}</span><CopyButton text={text} /></div><p>{text}</p></div>
  )
}
const CopyButton = ({ text, children }: { text: string; children?: string }) => <Button size="sm" look="quiet" icon={Copy} aria-label={children ? undefined : 'Kopieren'} onClick={() => void navigator.clipboard.writeText(text).then(() => toast('Kopiert'))}>{children}</Button>

/** One click copies one figure, in the notation the web form takes. */
function Values({ data }: { data: Data }) {
  return (
    <>
      <Hint>Ein Klick auf einen Betrag kopiert ihn. {data.byAct ? 'Kürzungen nach der Größe gibt es hier nicht.' : 'Die Posten sind schon so gekürzt, wie es die Größenklasse erlaubt.'}</Hint>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        {data.values.map((t) => (
          <Card key={t.title} title={t.title} flush>
            <table className="w-full tabular-nums"><thead><tr className="text-sm text-muted border-t border-line"><th className="py-1.5 pl-4 text-left font-medium">Posten</th>{t.years.map((y) => y && <th key={y} className="py-1.5 px-3.5 text-right font-medium">{y}</th>)}</tr></thead><tbody>
              {t.rows.map((r, i) => (
                <tr key={i} className={cx('border-t border-line', (r.depth === 0 || r.total) && 'font-semibold')}><td className="py-1.5 pr-2" style={{ paddingLeft: 16 + r.depth * 16 }}>{r.no} {r.label}</td>{[r.amount, ...(t.years[1] ? [r.previous] : [])].map((v, n) => <td key={n} className="py-1 px-2 text-right whitespace-nowrap"><button type="button" className="rounded-sm px-1.5 py-0.5 hover:bg-hover hover:text-accent" onClick={() => void navigator.clipboard.writeText(formatCents(v)).then(() => toast('Kopiert'))}><Money cents={v} /></button></td>)}</tr>
              ))}
            </tbody></table>
          </Card>
        ))}
      </div>
    </>
  )
}

const Texts = ({ data }: { data: Data }) => (
  <>
    {[{ title: 'Anlage zur Bilanz', text: data.annex }, { title: data.size === 'kleinst' ? 'Angaben unter der Bilanz' : 'Anhang', text: data.notes }, { title: 'Lagebericht', text: data.management }].filter((t) => t.text).map((t) => (
      <Card key={t.title} title={t.title} actions={<CopyButton text={t.text}>Kopieren</CopyButton>}><p className="whitespace-pre-wrap max-w-[90ch]">{t.text}</p></Card>
    ))}
    <Hint>Ändern lassen sich die Texte unter Bericht und Anhang. Tabellen stehen in der XHTML-Datei.</Hint>
  </>
)
