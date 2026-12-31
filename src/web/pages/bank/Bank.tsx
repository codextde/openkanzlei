import { Landmark, Undo2, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { api, documentUrl } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { allPages, Badge, Button, Card, confirm, Empty, Kbd, Money, Page, SearchInput, Segmented, Spacer, Spinner, Table, toast, Toolbar } from '../../kit/index.ts'
import { Balance } from './Balance.tsx'
import { ImportDialog } from './ImportDialog.tsx'
import { AccountSelect, isSure, type Line, type Transaction, useAccount } from './parts.tsx'
import { TransactionRow } from './TransactionRow.tsx'

type View = 'open' | 'booked' | 'ignored' | 'archived'
export interface Booking {
  lines: Line[]
  entryIds?: number[]
  paymentIds?: number[]
}

/** What to send for a proposal as it stands. */
export const accepted = (t: Transaction): Booking => (t.proposal?.entryId ? { lines: [], entryIds: [t.proposal.entryId] } : { lines: t.proposal?.lines ?? [], paymentIds: t.proposal?.paymentIds })

export default function Bank() {
  const client = useClient()
  const { from, to, label } = usePeriod()
  const { accounts, account, choose } = useAccount()
  const mayImport = useCan('bank:write')
  const mayBook = useCan('rewe:write') && mayImport
  const [state, setState] = useState<View>('open')
  const [search, setSearch] = useState('')
  const [importing, setImporting] = useState(false)
  const query = account && { clientId: client.id, accountId: account.id, state, from, to, search: search || undefined }
  const { data } = api.bank.transactions.use(query ?? false)
  const everything = query && (() => allPages(async (offset) => { const r = await api.bank.transactions.call({ ...query, limit: 1000, offset }); return { rows: r.rows, count: r.counts.booked } }))
  /** Booked a moment ago; hidden until the list is fresh. */
  const [gone, setGone] = useState<ReadonlySet<number>>(new Set())
  useEffect(() => setGone(new Set()), [data])
  const [chosen, setChosen] = useState<number | null>(null)
  const rows = useMemo(() => data?.rows.filter((r) => !gone.has(r.id)) ?? [], [data, gone])
  const current = rows.find((r) => r.id === chosen)?.id ?? rows[0]?.id ?? null

  const undo = api.bank.undo.useMutation({ success: (r) => (r.count === 1 ? 'Der Umsatz ist wieder offen.' : `${r.count} Umsätze sind wieder offen.`) })
  const book = api.bank.book.useMutation({
    onSuccess: (r, sent) => {
      const ids = sent.items.map((i) => i.id).filter((id) => !r.failed.some((f) => f.id === id))
      if (ids.length) toast(r.booked === 1 ? 'Gebucht.' : `${r.booked} Umsätze gebucht.`, 'plain', { label: 'Rückgängig', run: () => undo.mutate({ clientId: client.id, ids }) })
      if (r.failed.length) toast(`${r.failed.length === 1 ? 'Ein Umsatz bleibt' : `${r.failed.length} Umsätze bleiben`} offen: ${r.failed[0]!.error}`, 'bad')
      setGone((old) => new Set([...old].filter((id) => !r.failed.some((f) => f.id === id))))
    },
    onError: () => setGone(new Set()),
  })
  const ignore = api.bank.ignore.useMutation({ success: (_, i) => (i.ignored ? 'Ausgeblendet. Unter „Ausgeblendet“ holen Sie den Umsatz zurück.' : 'Der Umsatz ist wieder offen.') })

  const list = useRef<HTMLDivElement>(null)
  /** Puts the keyboard on a line, once it is drawn. */
  const focus = (id: number | null) => {
    setChosen(id)
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-tx="${id}"]`)?.focus())
  }
  const step = (id: number, by: 1 | -1) => {
    const next = rows[rows.findIndex((r) => r.id === id) + by]
    if (next) focus(next.id)
  }
  const leave = (id: number) => {
    const index = rows.findIndex((r) => r.id === id)
    setGone(new Set([...gone, id]))
    focus((rows[index + 1] ?? rows[index - 1])?.id ?? null)
  }
  const first = useRef(false)
  useEffect(() => {
    if (first.current || state !== 'open' || !rows[0] || !mayBook || !matchMedia('(pointer: fine)').matches) return
    first.current = true
    focus(rows[0].id)
  })

  const ready = rows.filter(isSure)
  const bookAll = async () => {
    const wait = rows.length - ready.length
    if (!(await confirm({ title: `${ready.length} sichere Umsätze buchen?`, text: `Gebucht wird, was bei jedem Umsatz als Vorschlag steht. ${wait ? `${wait} ${wait === 1 ? 'Umsatz bleibt' : 'Umsätze bleiben'} zum Prüfen übrig.` : 'Danach ist nichts mehr offen.'}`, action: 'Alle buchen' }))) return
    book.mutate({ clientId: client.id, items: ready.map((t) => ({ id: t.id, ...accepted(t) })) })
  }

  if (!accounts) return <Page title="Bank"><Spinner /></Page>
  return (
    <Page title="Bank" hint={`Umsätze ${label}`}
      actions={<>
        {state === 'open' && mayBook && ready.length > 1 && <Button busy={book.isPending && book.variables?.items.length > 1} onClick={() => void bookAll()}>Alle sicheren buchen ({ready.length})</Button>}
        {mayImport && <Button look="primary" icon={Upload} onClick={() => setImporting(true)}>Auszüge einlesen</Button>}
      </>}>
      {!account ? (
        <Card><Empty icon={Landmark} title="Noch kein Bankkonto" action={mayImport && <><Button look="primary" onClick={() => setImporting(true)}>Ersten Auszug einlesen</Button><Button href="/bankkonten">Konto anlegen</Button></>}>Lesen Sie einen Kontoauszug ein, das Konto legen Sie dabei gleich mit an. Es gehen CAMT, MT940, CSV, Excel und PDF, auch gezippt.</Empty></Card>
      ) : (
        <>
          <Balance account={account} />
          <Toolbar>
            <AccountSelect accounts={accounts} account={account} choose={choose} />
            <Segmented label="Umsätze" value={state} onChange={setState} items={[{ value: 'open', label: `Offen${data ? ` ${data.counts.open}` : ''}` }, { value: 'booked', label: 'Gebucht' }, ...(data?.counts.ignored || state === 'ignored' ? [{ value: 'ignored' as const, label: 'Ausgeblendet' }] : []), ...(data?.counts.archived || state === 'archived' ? [{ value: 'archived' as const, label: 'Archiv' }] : [])]} />
            <Spacer />
            <SearchInput value={search} onChange={setSearch} placeholder="Name, Text oder Betrag" />
          </Toolbar>
          {account.trust && state === 'open' && <p className="text-muted">Anderkonto: Das Geld gehört anderen. Umsätze werden deshalb nicht mit Rechnungen abgeglichen, sondern für das Konto Fremdgeld vorgeschlagen.</p>}
          {!data ? <Spinner /> : state === 'booked' ? (
            <Card flush className="overflow-hidden">
              <Table rows={rows} all={everything || undefined} rowKey={(t) => t.id} height="calc(100dvh - 290px)" empty={<Empty title="Im gewählten Zeitraum ist nichts gebucht." />} columns={[
                { key: 'date', label: 'Datum', type: 'date', width: 92 },
                { key: 'name', label: 'Umsatz', value: (t) => t.name ?? t.type, render: (t) => <div className="py-1 min-w-0 max-w-[22ch] md:max-w-[32ch] 2xl:max-w-[52ch]"><div className="truncate">{t.name ?? t.type}</div><div className="truncate text-sm text-muted">{t.text}</div></div> },
                { key: 'booking', label: 'Gebucht auf', wide: true, value: (t) => t.bookings[0]?.contra, render: (t) => <Booked t={t} /> },
                { key: 'amount', label: 'Betrag', type: 'money', width: 120, render: (t) => <Money cents={t.amount} signed /> },
                { key: 'undo', label: '', width: 88, sortable: false, render: (t) => (
                  <span className="flex justify-end">
                    {t.documentId && <Button size="sm" look="quiet" href={documentUrl(client.id, t.documentId)}>Beleg</Button>}
                    {mayBook && <Button size="sm" look="quiet" icon={Undo2} aria-label="Buchung zurücknehmen" onClick={async () => {
                      const locked = t.bookings.some((b) => b.own && b.locked)
                      if (!locked || (await confirm({ title: 'Buchung stornieren?', text: 'Sie ist festgeschrieben. Deshalb wird sie nicht gelöscht, sondern mit einer Gegenbuchung aufgehoben. Der Umsatz ist danach wieder offen.', action: 'Stornieren' }))) undo.mutate({ clientId: client.id, ids: [t.id] })
                    }} />}
                  </span>
                ) },
              ]} />
            </Card>
          ) : rows.length === 0 ? (
            <Card><Empty title={search ? 'Kein Umsatz passt zur Suche.' : state === 'ignored' ? 'Nichts ausgeblendet' : state === 'archived' ? 'Im gewählten Zeitraum liegt nichts im Archiv.' : 'Alles gebucht'}>{state === 'open' && !search ? (data.earlier ? `Vor dem gewählten Zeitraum sind noch ${data.earlier} Umsätze offen.` : account.last ? `Auszüge sind bis ${formatDate(account.last)} eingelesen.` : 'Noch kein Auszug eingelesen.') : undefined}</Empty></Card>
          ) : (
            <Card flush>
              <div ref={list} role="list" aria-label="Umsätze" className="divide-y divide-line">
                {rows.map((t) => (
                  <TransactionRow key={t.id} t={t} currency={account.currency} names={data.names} current={t.id === current} mayBook={mayBook && state === 'open'}
                    onChoose={() => t.id !== current && focus(t.id)} onStep={(by) => step(t.id, by)}
                    onBook={(booking) => (leave(t.id), book.mutate({ clientId: client.id, items: [{ id: t.id, ...booking }] }))}
                    onIgnore={() => (state === 'open' && leave(t.id), ignore.mutate({ clientId: client.id, id: t.id, ignored: state === 'open' }))} />
                ))}
              </div>
            </Card>
          )}
          {state === 'open' && rows.length > 0 && (
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted no-print">
              {mayBook && <span className="flex items-center gap-1.5 pointer-coarse:hidden"><Kbd>↵</Kbd> buchen und weiter</span>}
              <span className="flex items-center gap-1.5 pointer-coarse:hidden"><Kbd>↑</Kbd><Kbd>↓</Kbd> wechseln</span>
              {mayBook && <span className="flex items-center gap-1.5 pointer-coarse:hidden"><Kbd>Tab</Kbd> ändern</span>}
              <Spacer />
              {data && data.earlier > 0 && <span>Vor dem gewählten Zeitraum sind {data.earlier} Umsätze offen.</span>}
            </div>
          )}
          {/* Room for the list of accounts below the last line; otherwise the page jumps under the mouse when it closes. */}
          {state === 'open' && rows.length > 0 && mayBook && <div className="h-44 shrink-0 no-print" />}
        </>
      )}
      {importing && <ImportDialog accountId={account?.id ?? null} onClose={() => setImporting(false)} onDone={(id) => (choose(id), setState('open'))} />}
    </Page>
  )
}

const Booked = ({ t }: { t: Transaction }) => (
  <div className="min-w-0 max-w-[32ch] 2xl:max-w-[42ch]">
    {t.bookings.slice(0, 3).map((b) => (
      <div key={b.entryId} className="flex items-center gap-2 min-w-0">
        <span className="font-medium shrink-0">{b.contra}</span>
        <span className="truncate text-muted">{b.contraName}{b.doc1 && `, ${b.doc1}`}</span>
        {t.bookings.length > 1 && <span className="shrink-0 tabular-nums text-sm">{formatCents(b.amount)}</span>}
        {b.discount ? <Badge>Skonto {formatCents(b.discount)}</Badge> : null}
      </div>
    ))}
    {t.bookings.length > 3 && <div className="text-sm text-muted">und {t.bookings.length - 3} weitere</div>}
  </div>
)
