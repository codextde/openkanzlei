import { ArrowLeftRight, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import { emptyLine, lineSum, type Statement, type StatementLine } from '~/core/bank/statement.ts'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import type { ImportResult } from '~/server/modules/bank/importer.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, cx, DateInput, Dialog, Field, Fields, MoneyInput, Preview, Segmented, Select, TextInput } from '../../kit/index.ts'

type Question = Extract<ImportResult, { state: 'paper' }>
interface Row extends Omit<StatementLine, 'date' | 'amount'> {
  key: number
  date: string | null
  amount: number | null
  doubt: string | null
}
interface Draft extends Omit<Statement, 'lines'> {
  accountId: number | null
  rows: Row[]
}
const ready = (d: Draft) => (d.rows.length > 0 || (d.opening !== null && d.opening === d.closing)) && d.rows.every((r) => r.date && r.amount) && /^[A-Z]{3}$/.test(d.currency)
const gapOf = (d: Draft) => (d.opening === null || d.closing === null ? null : d.closing - d.opening - lineSum(d.rows.map((r) => ({ amount: r.amount ?? 0 }))))
const finished = ({ rows, accountId: _, ...s }: Draft): Statement => ({ ...s, lines: rows.map(({ key: _, doubt: __, ...r }) => ({ ...r, date: r.date!, amount: r.amount! })) })

/** What was read off a paper statement, beside the paper: the person puts right what is doubtful, and only then it is stored. */
export function PaperDialog({ question: q, file, busy, onSave, onClose }: { question: Question; file: File; busy: boolean; onSave: (statements: Statement[], accountIds: (number | null)[]) => void; onClose: () => void }) {
  const client = useClient()
  const { data: accounts } = api.bank.accounts.use({ clientId: client.id })
  const [drafts, setDrafts] = useState(() => q.papers.map(({ statement: { lines, ...s }, doubts }, i): Draft => ({ ...s, accountId: q.accountIds[i] ?? null, rows: lines.map((l, i) => ({ ...l, key: i, doubt: doubts[i]! })) })))
  const asked = (i: number) => q.papers[i]!.problem !== null || q.papers[i]!.unclear.length > 0 || q.papers[i]!.doubts.some(Boolean)
  const [at, setAt] = useState(Math.max(0, q.papers.findIndex((_, i) => asked(i))))
  /** Everything that is not clear has to have been on the screen. */
  const [seen, setSeen] = useState(() => new Set([at]))
  const go = (i: number) => (setAt(i), setSeen(new Set([...seen, i])))
  const [only, setOnly] = useState<'all' | 'doubt'>('all')
  const url = useFile(file.name === q.file ? file : null)
  const nextKey = useRef(1_000_000)
  const draft = drafts[at]!
  const change = (part: Partial<Draft>) => setDrafts(drafts.map((d, i) => (i === at ? { ...d, ...part } : d)))
  const edit = (key: number, part: Partial<Row>) => change({ rows: draft.rows.map((r) => (r.key === key ? { ...r, ...part, doubt: null } : r)) })
  const add = () => {
    const last = draft.rows.at(-1)?.date ?? draft.from
    change({ rows: [...draft.rows, { ...emptyLine, parts: [], key: nextKey.current++, date: last, valueDate: last ?? '', amount: null, doubt: null }] })
    setOnly('all')
  }
  const gap = gapOf(draft)
  const active = (accounts ?? []).filter((a) => a.active)
  // The paper does not say it, or names several.
  const homeless = (d: Draft) => !d.iban && active.length > 0
  // A currency printed on the paper stays: an account in another one is refused.
  const choose = (id: number | null) => change({ accountId: id, currency: q.papers[at]!.statement.currency || (active.find((a) => a.id === id)?.currency ?? '') })
  const [problem, unclear] = [gap === 0 ? null : q.papers[at]!.problem, q.papers[at]!.unclear]
  const doubtful = draft.rows.filter((r) => r.doubt).length
  const shown = only === 'doubt' ? draft.rows.filter((r) => r.doubt) : draft.rows
  const open = drafts.findIndex((d, i) => !ready(d) || gapOf(d) || (homeless(d) && !d.accountId) || (asked(i) && !seen.has(i)))
  return (
    <Dialog open size="xl" onClose={onClose} title="Auszug prüfen" hint={`${q.file}${draft.iban ? `, ${formatIban(draft.iban)}` : ''}${draft.from && draft.to ? `, ${formatDate(draft.from)} bis ${formatDate(draft.to)}` : ''}`}
      footer={<>
        <span className={cx('mr-auto self-center max-md:basis-full', gap ? 'text-bad' : 'text-muted')} aria-live="polite">{gap === null ? `${draft.rows.length} Umsätze, ohne Bestände wird die Summe nicht geprüft` : gap ? `Unterschied ${formatCents(gap)}` : `${draft.rows.length} Umsätze, die Summe geht auf`}</span>
        <Button onClick={onClose}>Abbrechen</Button>
        {open >= 0 && open !== at ? <Button look="primary" onClick={() => go(open)}>Nächster Auszug</Button> : <Button look="primary" busy={busy} disabled={open >= 0} onClick={() => onSave(drafts.map(finished), drafts.map((d) => d.accountId))}>Übernehmen</Button>}
      </>}>
      <div className={cx('grid gap-5', url && 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]')}>
        {url && <div className="hidden lg:block h-[68dvh] sticky top-0"><Preview url={url} mime="application/pdf" name={q.file} /></div>}
        <div className="grid gap-4 content-start min-w-0">
          {drafts.length > 1 && <Segmented label="Auszug" value={String(at)} onChange={(v) => go(Number(v))} items={drafts.map((d, i) => ({ value: String(i), label: d.number ? `Auszug ${d.number}` : `Auszug ${i + 1}` }))} />}
          {(problem || unclear.length > 0) && <Callout tone="warn" title="Bitte mit dem Papier vergleichen"><ul className="grid gap-1">{[problem, ...unclear].flatMap((t) => t ?? []).map((t, i) => <li key={i} className="break-words">{t}</li>)}</ul></Callout>}
          <Fields columns={homeless(draft) || !draft.accountId ? 3 : 2}>
            {homeless(draft) ? <Field label="Gehört zu"><Select value={draft.accountId} empty="Bitte wählen" onChange={choose} options={active.map((a) => ({ value: a.id, label: `${a.name}, Konto ${a.account}${a.currency === 'EUR' ? '' : `, ${a.currency}`}` }))} /></Field>
              : !draft.accountId && <Field label="Währung"><TextInput value={draft.currency} onChange={(v) => change({ currency: v.toUpperCase() })} maxLength={3} /></Field>}
            <Field label="Anfangsbestand"><MoneyInput value={draft.opening} onChange={(opening) => change({ opening })} /></Field>
            <Field label="Endbestand"><MoneyInput value={draft.closing} onChange={(closing) => change({ closing })} /></Field>
          </Fields>
          {doubtful > 0 && <Segmented label="Umsätze" value={only} onChange={setOnly} items={[{ value: 'all', label: `Alle ${draft.rows.length}` }, { value: 'doubt', label: `Fraglich ${doubtful}` }]} />}
          <div role="list" aria-label="Umsätze" className="border border-line rounded-lg divide-y divide-line">
            {shown.map((r) => (
              <div key={r.key} role="listitem" className="grid grid-cols-[7.5rem_minmax(0,1fr)_auto] md:grid-cols-[6.5rem_minmax(0,1fr)_7.5rem_auto] gap-x-2 gap-y-1.5 px-3 py-2">
                <DateInput aria-label="Buchungstag" value={r.date} reference={draft.to ?? undefined} onChange={(date) => edit(r.key, { date, ...(date && r.valueDate === (r.date ?? '') ? { valueDate: date } : {}) })} />
                <TextInput aria-label="Name" placeholder="Name" value={r.name ?? ''} onChange={(name) => edit(r.key, { name: name || null })} maxLength={140} className="col-span-3 md:col-span-1 order-1 md:order-none" />
                <MoneyInput aria-label="Betrag" value={r.amount} onChange={(amount) => edit(r.key, { amount })} className="col-span-2 md:col-span-1" />
                <span className="flex order-3 md:order-none">
                  <Button look="quiet" icon={ArrowLeftRight} aria-label="Vorzeichen umdrehen" title="Vorzeichen umdrehen" disabled={!r.amount} onClick={() => edit(r.key, { amount: -r.amount! })} />
                  <Button look="quiet" icon={Trash2} aria-label="Umsatz weglassen" title="Umsatz weglassen" onClick={() => change({ rows: draft.rows.filter((x) => x.key !== r.key) })} />
                </span>
                <TextInput aria-label="Verwendungszweck" placeholder="Verwendungszweck" value={r.text} onChange={(text) => edit(r.key, { text })} maxLength={2000} className="col-span-2 md:col-start-2 order-2 md:order-last" />
                {r.doubt && <div className="col-span-3 md:col-start-2 order-last text-sm text-warn">{r.doubt}</div>}
              </div>
            ))}
          </div>
          <div><Button size="sm" icon={Plus} onClick={add}>Umsatz ergänzen</Button></div>
        </div>
      </div>
    </Dialog>
  )
}

function useFile(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!file) return
    const made = URL.createObjectURL(new Blob([file], { type: 'application/pdf' }))
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [file])
  return url
}
