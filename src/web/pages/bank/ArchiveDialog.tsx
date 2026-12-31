import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import { formatDate, makeDate, today, year } from '~/core/dates.ts'
import type { ArchiveOverview, ArchivePlan, ArchiveResult } from '~/server/modules/bank/archive.ts'
import { upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, Checkbox, DateInput, Dialog, DropZone, Field, Fields, Form, Select, TextInput, toast } from '../../kit/index.ts'
import { type Account, kindNames } from './parts.tsx'

interface Choice {
  take: boolean
  name: string
  kind: Account['kind']
  account: string
}
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Statements of several accounts and years in one go: first what is in there, then where it goes. */
export function ArchiveDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [found, setFound] = useState<ArchiveOverview | null>(null)
  const [choices, setChoices] = useState<Choice[]>([])
  const [from, setFrom] = useState(makeDate(year(today()), 1, 1))
  const [result, setResult] = useState<ArchiveResult | null>(null)

  const send = async <T,>(list: File[], fields: Record<string, string>, then: (r: T) => void) => {
    setBusy(true)
    try {
      then(await upload<T>(`bank/${client.id}/archive`, list, fields))
    } catch (error) {
      toast((error as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }
  const look = (list: File[]) => send<ArchiveOverview>(list, {}, (r) => {
    setFiles(list)
    setFound(r)
    setChoices(r.accounts.map((a) => ({ take: true, name: a.bankName ? `Girokonto ${a.bankName}`.slice(0, 60) : 'Girokonto', kind: 'giro', account: a.suggestion ?? '' })))
  })
  const store = () => {
    const create: ArchivePlan['create'] = found!.accounts.flatMap((a, i) => {
      const { take, ...choice } = choices[i]!
      return a.knownId || !take ? [] : [{ ...choice, iban: a.iban, currency: a.currency }]
    })
    void send<ArchiveResult>(files, { plan: JSON.stringify({ from, create } satisfies ArchivePlan) }, setResult)
  }
  const change = (index: number, part: Partial<Choice>) => setChoices(choices.map((c, i) => (i === index ? { ...c, ...part } : c)))

  if (result) return (
    <Dialog open size="lg" onClose={onClose} title="Archiv eingelesen" footer={<Button look="primary" onClick={onClose}>Fertig</Button>}>
      <div className="grid gap-3">
        {result.accounts.map((a) => <Note key={a.id} title={a.name}>{count(a.statements, 'Auszug', 'Auszüge')}, {count(a.lines, 'Umsatz', 'Umsätze')}{a.archived > 0 && `, davon ${a.archived} im Archiv`}</Note>)}
        {result.documents > 0 && <Note title={count(result.documents, 'Auszug als PDF', 'Auszüge als PDF')}>Abgelegt bei den Belegen im Ordner Kontoauszüge.</Note>}
        {result.accounts.length === 0 && result.documents === 0 && <Note title="Nichts Neues">Alle Auszüge aus diesem Archiv waren schon da.</Note>}
        {result.skipped > 0 && <p className="text-muted">{count(result.skipped, 'Auszug', 'Auszüge')} von Konten ausgelassen, die Sie nicht gewählt haben.</p>}
        <Problems list={result.problems} />
      </div>
    </Dialog>
  )
  if (found) return (
    <Dialog open size="lg" onClose={onClose} title="Das steckt im Archiv" hint={[count(found.accounts.length, 'Konto', 'Konten'), found.documents > 0 && count(found.documents, 'PDF', 'PDFs')].filter(Boolean).join(', ')}
      footer={<><Button onClick={() => setFound(null)}>Zurück</Button><Button look="primary" type="submit" form="archive" busy={busy} disabled={found.accounts.length + found.documents === 0}>Einlesen</Button></>}>
      <Form id="archive" className="grid gap-5" onSubmit={store}>
        {found.accounts.length > 0 && (
          <div className="grid divide-y divide-line">
            {found.accounts.map((a, i) => {
              const c = choices[i]!
              return (
                <div key={`${a.iban}${a.currency}`} className="grid gap-2.5 py-3 first:pt-0">
                  <div className="flex flex-wrap items-center gap-x-3">
                    <span className="font-medium">{a.name ?? formatIban(a.iban)}</span>{a.currency !== 'EUR' && <Badge>{a.currency}</Badge>}
                    <span className="text-muted">{count(a.statements, 'Auszug', 'Auszüge')}, {count(a.lines, 'Umsatz', 'Umsätze')}{a.from && `, ${formatDate(a.from)} bis ${formatDate(a.to)}`}</span>
                    {!a.knownId && <span className="md:ml-auto"><Checkbox checked={c.take} onChange={(take) => change(i, { take })} label="Neues Konto anlegen" /></span>}
                  </div>
                  {!a.knownId && c.take && (
                    <Fields columns={3}>
                      <Field label="Bezeichnung"><TextInput value={c.name} onChange={(name) => change(i, { name })} maxLength={60} /></Field>
                      <Field label="Art"><Select value={c.kind} onChange={(kind) => change(i, { kind })} options={kindNames} /></Field>
                      <Field label="Sachkonto"><AccountInput value={c.account} onChange={(account) => change(i, { account })} only="ledger" /></Field>
                    </Fields>
                  )}
                </div>
              )
            })}
          </div>
        )}
        {found.accounts.length > 0 && <Field label="Umsätze zum Buchen anbieten ab" hint="Ältere Umsätze kommen ins Archiv: Sie lassen sich suchen und ansehen, zählen aber nicht als offen."><DateInput className="w-36!" value={from} onChange={(d) => d && setFrom(d)} /></Field>}
        {found.documents > 0 && <p className="text-muted">{found.documents === 1 ? 'Eine PDF-Datei kommt' : `${found.documents} PDF-Dateien kommen`} nur zu den Belegen in den Ordner Kontoauszüge: Ihre Umsätze sind nicht sicher zu lesen. Unter Bank, Auszüge einlesen, sehen Sie sie einzeln durch.</p>}
        <Problems list={found.problems} />
      </Form>
    </Dialog>
  )
  return (
    <Dialog open onClose={onClose} title="Archiv einlesen" hint="Ältere Auszüge vieler Konten auf einmal">
      <div className="grid gap-4">
        <DropZone busy={busy} onFiles={(list) => void look(list)} accept=".zip,.xml,.sta,.mta,.mt940,.940,.txt,.pdf,.c53,.c52,.c54" />
        <p className="text-muted">Am einfachsten als ZIP mit CAMT, MT940 und PDF, höchstens 60 MB auf einmal. Aus PDF-Dateien kommen die Umsätze, wenn die Summe aufgeht. Unterordner stören nicht. Bevor etwas gespeichert wird, sehen Sie, welche Konten darin stecken.</p>
      </div>
    </Dialog>
  )
}

const Note = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="flex gap-2.5"><CheckCircle2 size={17} className="mt-0.5 shrink-0 text-good" /><div className="min-w-0"><div className="font-medium">{title}</div><div className="text-muted">{children}</div></div></div>
)
const Problems = ({ list }: { list: ArchiveOverview['problems'] }) =>
  list.length > 0 && (
    <div className="flex gap-2.5">
      <AlertTriangle size={17} className="mt-0.5 shrink-0 text-warn" />
      <div className="min-w-0">
        <div className="font-medium">{count(list.length, 'Datei bleibt', 'Dateien bleiben')} liegen</div>
        {list.slice(0, 20).map((p) => <div key={p.file} className="text-muted"><span className="text-text">{p.file}</span>: {p.error}</div>)}
        {list.length > 20 && <div className="text-muted">und {list.length - 20} weitere</div>}
      </div>
    </div>
  )
