import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import { formatDate } from '~/core/dates.ts'
import type { CsvMapping } from '~/core/bank/csv.ts'
import type { ImportResult } from '~/server/modules/bank/importer.ts'
import { api, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, Dialog, DropZone, Field, Fields, Form, Select, TextInput, toast } from '../../kit/index.ts'
import { MappingForm } from './MappingForm.tsx'
import { type Account, kindNames } from './parts.tsx'

type Of<S extends ImportResult['state']> = Extract<ImportResult, { state: S }>

interface Item {
  file: File
  results: ImportResult[]
}
const isQuestion = (r: ImportResult) => r.state === 'account' || r.state === 'mapping'
const clean = (r: ImportResult) => r.state === 'done' && !r.message && r.statements.every((s) => s.problems.length === 0 && s.pending === 0)

/** Files in, questions one after the other (unknown account, unknown CSV), and what came of it. */
export function ImportDialog({ accountId, onClose, onDone }: { accountId: number | null; onClose: () => void; onDone: (accountId: number) => void }) {
  const client = useClient()
  const [items, setItems] = useState<Item[]>([])
  const [busy, setBusy] = useState(false)

  const send = async (item: Item, fields: { accountId?: number | null; mapping?: CsvMapping }): Promise<Item> => {
    const got = await upload<ImportResult[]>(`bank/${client.id}/import`, [item.file], { ...(fields.accountId ? { accountId: String(fields.accountId) } : {}), ...(fields.mapping ? { mapping: JSON.stringify(fields.mapping) } : {}) })
    // A ZIP goes again as a whole after a question; what was stored the first time stays reported as it was.
    const before = item.results.filter((r) => r.state === 'done')
    return { file: item.file, results: got.map((r) => before.find((b) => b.file === r.file) ?? r) }
  }
  /** `answer` belongs to the first open question; the other files may be clear with it, too. */
  const run = async (list: Item[], answer?: { accountId: number; mapping?: CsvMapping }) => {
    setBusy(true)
    let next = list
    let waiting = answer
    try {
      for (const [i, item] of list.entries()) {
        if (item.results.length && !item.results.some(isQuestion)) continue
        const done = await send(item, waiting ?? { accountId })
        waiting = undefined
        next = next.map((x, n) => (n === i ? done : x))
        setItems(next)
      }
    } catch (error) {
      toast((error as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
    const all = next.flatMap((x) => x.results)
    const statements = all.flatMap((r) => (r.state === 'done' ? r.statements : []))
    if (statements.length) onDone(statements.at(-1)!.accountId)
    if (all.length && next.every((x) => x.results.length) && all.every(clean)) {
      const added = statements.reduce((n, s) => n + s.added, 0)
      const names = [...new Set(statements.map((s) => s.account))].join(', ')
      toast(added === 0 ? `${names}: Alle Umsätze waren schon da.` : `${names}: ${added} ${added === 1 ? 'Umsatz' : 'Umsätze'} eingelesen.`)
      onClose()
    }
  }
  const results = items.flatMap((x) => x.results)
  const question = results.find(isQuestion)
  if (question?.state === 'account') return <AccountQuestion key={`${question.iban ?? question.file}${question.currency}`} question={question} busy={busy} onClose={onClose} onSaved={(id) => void run(items, { accountId: id })} />
  if (question?.state === 'mapping') return <MappingForm key={question.file} question={question} busy={busy} onClose={onClose} onSave={(id, mapping) => void run(items, { accountId: id, mapping })} />
  return (
    <Dialog open size="md" onClose={onClose} title="Auszüge einlesen" hint="CAMT, MT940 oder CSV, auch mehrere auf einmal oder gezippt" footer={results.length > 0 ? <Button look="primary" onClick={onClose}>Fertig</Button> : undefined}>
      <div className="grid gap-4">
        <DropZone busy={busy} onFiles={(files) => void run(files.map((file) => ({ file, results: [] })))} accept=".xml,.zip,.sta,.mta,.mt940,.940,.txt,.csv,.c53,.c52,.c54" />
        {results.length === 0 && <p className="text-muted">Das Konto erkennt OpenKanzlei an der IBAN. Umsätze, die schon da sind, werden nicht doppelt angelegt. Dateien aus PayPal, Stripe und von Kreditkarten gehen als CSV.</p>}
        <div className="grid gap-3">{results.map((r, i) => <Result key={i} r={r} />)}</div>
      </div>
    </Dialog>
  )
}

function Result({ r }: { r: ImportResult }) {
  if (r.state !== 'done' && r.state !== 'error') return null
  const warn = r.state === 'error' ? [r.error] : r.statements.flatMap((s) => s.problems)
  const Icon = warn.length ? AlertTriangle : CheckCircle2
  return (
    <div className="flex gap-2.5">
      <Icon size={17} className={`mt-0.5 shrink-0 ${warn.length ? 'text-warn' : 'text-good'}`} />
      <div className="min-w-0">
        <div className="font-medium truncate">{r.file}</div>
        {r.state === 'done' && r.message && <div>{r.message}</div>}
        {r.state === 'done' && r.statements.map((s) => (
          <div key={s.id} className="text-muted">
            {s.account}{s.number && `, Auszug ${s.number}`}{s.to && `, ${s.from && s.from !== s.to ? `${formatDate(s.from)} bis ` : ''}${formatDate(s.to)}`}: {s.added} neu{s.duplicates > 0 && `, ${s.duplicates} schon da`}{s.pending > 0 && `, ${s.pending} vorgemerkt und deshalb ausgelassen`}
          </div>
        ))}
        {warn.map((w, i) => <div key={i} className={r.state === 'error' ? 'text-bad' : 'text-warn'}>{w}</div>)}
      </div>
    </div>
  )
}

function AccountQuestion({ question, busy, onSaved, onClose }: { question: Of<'account'>; busy: boolean; onSaved: (id: number) => void; onClose: () => void }) {
  const client = useClient()
  const [name, setName] = useState(question.bankName ? `Girokonto ${question.bankName}` : 'Girokonto')
  const [kind, setKind] = useState<Account['kind']>('giro')
  const [account, setAccount] = useState(question.suggestion ?? '')
  const save = api.bank.saveAccount.useMutation({ onSuccess: (r) => onSaved(r.id) })
  return (
    <Dialog open onClose={onClose} title="Neues Bankkonto" hint="Der Auszug gehört zu einem Konto, das es hier noch nicht gibt."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="new-account" busy={busy || save.isPending}>Anlegen und einlesen</Button></>}>
      <Form id="new-account" className="grid gap-3.5" onSubmit={() => save.mutate({ clientId: client.id, kind, name, account, iban: question.iban, bic: question.bic, currency: question.currency })}>
        <p>{question.iban ? <span className="font-medium">{formatIban(question.iban)}</span> : `Konto ${question.holderAccount ?? 'ohne Nummer'}`}{question.bankName && <span className="text-muted">, {question.bankName}</span>}{question.currency !== 'EUR' && `, in ${question.currency}`}</p>
        <Fields>
          <Field label="Bezeichnung"><TextInput value={name} onChange={setName} maxLength={60} /></Field>
          <Field label="Art"><Select value={kind} onChange={setKind} options={kindNames} /></Field>
        </Fields>
        <Field label="Sachkonto" hint="Auf dieses Konto werden die Umsätze gebucht."><AccountInput value={account} onChange={setAccount} only="ledger" /></Field>
      </Form>
    </Dialog>
  )
}
