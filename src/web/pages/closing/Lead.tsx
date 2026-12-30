import { ChevronDown, ChevronUp, FileText, Paperclip, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'wouter'
import { api, documentUrl, type Out, upload } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Card, confirm, cx, Dialog, Field, Form, Money, Sheet, Spinner, TextArea, TextInput, toast } from '../../kit/index.ts'
import { Mark, useYear } from './parts.tsx'
import { Points } from './Points.tsx'

type Data = Out<'closing', 'lead'>
type Row = Data['rows'][number]
type Paper = Data['papers'][number]
type Staff = Out<'closing', 'overview'>['staff']
const partNames = { aktiva: 'Aktiva', passiva: 'Passiva', guv: 'Gewinn- und Verlustrechnung' }

/** Lead sheet: every position with last year, papers and open points behind it. */
export function Lead({ staff }: { staff: Staff }) {
  const { key, year } = useYear()
  const { data } = api.closing.lead.use(key)
  const [current, setCurrent] = useState<string | null>(null)
  if (!data) return <Spinner />
  const index = data.rows.findIndex((r) => r.id === current)
  const row = data.rows[index]
  const withVersion = data.rows.some((r) => r.version !== null)
  const cell = 'px-3 py-1.5 text-right whitespace-nowrap'
  return (
    <>
      {(['aktiva', 'passiva', 'guv'] as const).map((part) => {
        const before = nameBefore(data, part)
        return <Card key={part} title={partNames[part]} flush>
          <div className="overflow-x-auto">
            <table className="w-full tabular-nums">
              <thead>
                <tr className="text-sm text-muted border-y border-line">
                  <th className="px-4 py-1.5 text-left font-medium">Posten</th><th className={cx(cell, 'font-medium w-32')}>{year.name}</th>{before && <><th className={cx(cell, 'font-medium w-32')}>{before}</th>
                  <th className={cx(cell, 'font-medium w-32 max-md:hidden')}>Veränderung</th></>}{withVersion && <th className={cx(cell, 'font-medium w-32 max-lg:hidden')}>Seit Fassung</th>}<th className="px-4 py-1.5 text-left font-medium w-44 max-md:hidden">Arbeitspapiere</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.filter((r) => r.part === part).map((r) => (
                  <tr key={r.id} tabIndex={0} onClick={() => setCurrent(r.id)} onKeyDown={(e) => e.key === 'Enter' && setCurrent(r.id)} className={cx('border-b border-line last:border-0 cursor-pointer hover:bg-hover', r.depth === 0 && 'font-semibold', r.id === current && 'bg-hover')}>
                    <td className="py-1.5 pr-3" style={{ paddingLeft: 16 + r.depth * 18 }}><span className="flex"><span className="w-8 shrink-0 text-muted font-normal">{r.no}</span>{r.label}</span></td>
                    <td className={cell}><Money cents={r.amount} blankZero /></td>{before && <><td className={cx(cell, 'text-muted font-normal')}><Money cents={r.previous} blankZero /></td>
                    <td className={cx(cell, 'text-muted font-normal max-md:hidden')}><Money cents={r.amount - r.previous} signed blankZero /></td></>}
                    {withVersion && <td className={cx(cell, 'font-normal max-lg:hidden', r.amount !== r.version && 'text-warn')}><Money cents={r.amount - (r.version ?? 0)} signed blankZero /></td>}
                    <td className="px-4 py-1 font-normal max-md:hidden"><Work row={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      })}
      {row && (
        <Sheet open onClose={() => setCurrent(null)} size="lg" title={`${row.no} ${row.label}`}
          footer={<><Button icon={ChevronUp} aria-label="Voriger Posten" disabled={index === 0} onClick={() => setCurrent(data.rows[index - 1]!.id)} /><Button icon={ChevronDown} aria-label="Nächster Posten" disabled={index === data.rows.length - 1} onClick={() => setCurrent(data.rows[index + 1]!.id)} /></>}>
          <Position key={row.id} row={row} data={data} staff={staff} />
        </Sheet>
      )}
    </>
  )
}

const nameBefore = (data: Data, part: Row['part']) => data.years[part === 'guv' ? 'result' : 'balance'][1]
const Work = ({ row }: { row: Row }) => (
  <span className="flex items-center gap-1.5">
    {row.papers > 0 && <Badge tone={row.reviewed === row.papers ? 'good' : 'plain'}>{row.papers} {row.papers === 1 ? 'Papier' : 'Papiere'}{row.reviewed === row.papers ? ', geprüft' : ''}</Badge>}
    {row.points > 0 && <Badge tone="warn">{row.points} offen</Badge>}
  </span>
)

function Position({ row, data, staff }: { row: Row; data: Data; staff: Staff }) {
  const { mayWork, year } = useYear()
  const [editing, setEditing] = useState<Paper | 'new' | null>(null)
  const papers = data.papers.filter((p) => p.position === row.id)
  const before = nameBefore(data, row.part)
  const from = data.rows.indexOf(row)
  const end = data.rows.findIndex((r, i) => i > from && (r.part !== row.part || r.depth <= row.depth))
  const accounts = data.rows.slice(from, end < 0 ? undefined : end).flatMap((r) => r.accounts)
  return (
    <div className="grid gap-5">
      <section>
        <table className="w-full tabular-nums">
          <thead><tr className="text-sm text-muted border-b border-line"><th className="py-1 text-left font-medium">Konto</th><th className="py-1 text-right font-medium">{year.name}</th><th className="py-1 text-right font-medium">{before}</th></tr></thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.nr} className="border-b border-line">
                <td className="py-1.5"><Link href={`/konten/${a.nr}`} className="hover:text-accent"><span className="text-muted mr-2">{a.nr}</span>{a.name}</Link></td>
                <td className="py-1.5 text-right whitespace-nowrap"><Money cents={a.amount} /></td><td className="py-1.5 text-right whitespace-nowrap text-muted">{before && <Money cents={a.previous} />}</td>
              </tr>
            ))}
            <tr className="font-semibold"><td className="py-1.5">Summe</td><td className="py-1.5 text-right"><Money cents={row.amount} /></td><td className="py-1.5 text-right">{before && <Money cents={row.previous} />}</td></tr>
          </tbody>
        </table>
      </section>
      <section className="grid gap-2">
        <div className="flex items-center justify-between"><h3 className="font-semibold">Arbeitspapiere</h3>{mayWork && <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>Papier</Button>}</div>
        {papers.length === 0 && <p className="text-muted">Noch kein Papier zu diesem Posten.</p>}
        {papers.map((p) => <PaperView key={p.id} paper={p} onEdit={() => setEditing(p)} />)}
      </section>
      <section className="grid gap-2">
        <h3 className="font-semibold">Offene Punkte</h3>
        <Points points={data.points.filter((p) => p.position === row.id)} staff={staff} position={row.id} />
      </section>
      {editing && <PaperDialog paper={editing === 'new' ? null : editing} position={row.id} onClose={() => setEditing(null)} />}
    </div>
  )
}

function PaperView({ paper: p, onEdit }: { paper: Paper; onEdit: () => void }) {
  const { key, client, mayWork } = useYear()
  const me = useMe()
  const review = api.closing.reviewPaper.useMutation()
  const remove = api.closing.removePaper.useMutation()
  return (
    <article className="border border-line rounded-lg px-4 py-3 grid gap-1.5">
      <header className="flex items-center justify-between gap-3"><strong className="font-semibold">{p.title}</strong>{p.reviewedAt && <Badge tone="good">geprüft</Badge>}</header>
      {p.text && <p className="whitespace-pre-wrap">{p.text}</p>}
      {p.documentId && <a href={documentUrl(client.id, p.documentId)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-accent"><FileText size={15} />{p.documentName}</a>}
      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span>Erstellt <Mark name={p.preparedName} at={p.preparedAt} /></span>{p.reviewedName && <span>Geprüft <Mark name={p.reviewedName} at={p.reviewedAt} /></span>}
        <span className="flex-1" />
        {mayWork && <>
          {(p.reviewedAt || p.preparedBy !== me.id) && <Button size="sm" look="quiet" onClick={() => review.mutate({ ...key, id: p.id, reviewed: !p.reviewedAt })}>{p.reviewedAt ? 'Prüfung zurücknehmen' : 'Geprüft'}</Button>}
          <Button size="sm" look="quiet" onClick={onEdit}>Ändern</Button>
          <Button size="sm" look="quiet" onClick={async () => { if (await confirm({ title: 'Papier löschen?', text: p.title, action: 'Löschen', danger: true })) remove.mutate({ ...key, id: p.id }) }}>Löschen</Button>
        </>}
      </footer>
    </article>
  )
}

function PaperDialog({ paper, position, onClose }: { paper: Paper | null; position: string; onClose: () => void }) {
  const { key } = useYear()
  const [form, setForm] = useState({ title: paper?.title ?? '', text: paper?.text ?? '', documentId: paper?.documentId ?? null })
  const [file, setFile] = useState<string | null>(paper?.documentName ?? null)
  const [busy, setBusy] = useState(false)
  const save = api.closing.savePaper.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const attach = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    await upload<{ id: number; name: string }>(`closing/${key.clientId}/${key.fiscalYearId}/file`, [files[0]!]).then((r) => (setForm((f) => ({ ...f, documentId: r.id, title: f.title || r.name.replace(/\.\w+$/, '') })), setFile(r.name)), (e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <Dialog open onClose={onClose} title={paper ? 'Arbeitspapier ändern' : 'Neues Arbeitspapier'} hint={paper?.reviewedAt ? 'Nach einer Änderung muss es neu geprüft werden.' : undefined}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="paper" busy={save.isPending}>Speichern</Button></>}>
      <Form id="paper" onSubmit={() => save.mutate({ ...key, id: paper?.id, position, ...form })} className="grid gap-3">
        <Field label="Titel"><TextInput value={form.title} onChange={(title) => setForm({ ...form, title })} placeholder="Abstimmung Darlehen mit Jahreskontoauszug" /></Field>
        <Field label="Feststellung"><TextArea rows={6} value={form.text} onChange={(text) => setForm({ ...form, text })} /></Field>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 h-[34px] px-3.5 rounded-md border border-line-strong bg-surface hover:bg-hover font-medium cursor-pointer focus-within:outline-2 focus-within:outline-accent"><Paperclip size={16} />{busy ? 'Lädt' : file ? 'Andere Datei' : 'Datei anhängen'}<input type="file" className="sr-only" onChange={(e) => void attach(e.target.files)} /></label>
          {file && <><span className="truncate">{file}</span><Button look="quiet" size="sm" onClick={() => (setForm({ ...form, documentId: null }), setFile(null))}>Entfernen</Button></>}
        </div>
      </Form>
    </Dialog>
  )
}
