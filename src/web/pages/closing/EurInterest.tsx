import { Undo2 } from 'lucide-react'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { Button, Callout, Card, cx, Details, Money, Spinner } from '../../kit/index.ts'
import { SavedMoney } from './EurAnnex.tsx'
import { Hint, StateBadge, useYear } from './parts.tsx'

type Data = NonNullable<Out<'closing', 'overdrawnInterest'>>
type Person = Data['people'][number]

/** Interest an owner may not deduct (§ 4 Abs. 4a EStG): what the books show, what the firm knows better, and the calculation. */
export function EurInterest({ form }: { form?: boolean }) {
  const { key, books } = useYear()
  const { data } = api.closing.overdrawnInterest.use(key)
  if (!data) return <Spinner />
  return (
    <>
      {books && data.findings.length > 0 && <Callout tone="warn">{data.findings.map((f) => <p key={f.text}>{f.text}</p>)}</Callout>}
      <Accounts data={data} />
      <Facts data={data} />
      {!form && <Calculation data={data} />}
      {data.booking && <Booking booking={data.booking} />}
      <Hint>Gewinn ist der Gewinn nach § 4 Abs. 1 EStG ohne außerbilanzielle Korrekturen, ein Verlust erhöht die Überentnahme. Gerechnet wird höchstens mit dem Entnahmenüberschuss seit Beginn des Betriebs, frühestens seit 1999 (BMF-Schreiben vom 02.11.2018, BStBl I 2018, 1207, und vom 18.01.2021, BStBl I 2021, 119).</Hint>
    </>
  )
}

function useSave() {
  const { key, may } = useYear()
  const { mutate } = api.closing.saveEur.useMutation({ success: 'Gespeichert und neu berechnet' })
  type Patch = Omit<Parameters<typeof mutate>[0], 'clientId' | 'fiscalYearId'>
  return { may, save: (patch: Patch) => mutate({ ...key, ...patch }) }
}

function Accounts({ data }: { data: Data }) {
  const { may, save } = useSave()
  return (
    <Card title="Schuldzinsen des Jahres" flush className="overflow-hidden">
      {data.accounts.length === 0 ? <p className="px-4 pb-4 text-muted">{data.people.some((p) => p.booked.interest) ? 'In der Buchführung der Gesellschaft sind keine Schuldzinsen gebucht. Es zählen nur die Zinsen der Gesellschafter.' : 'Es sind keine Schuldzinsen gebucht. Eine Hinzurechnung gibt es dann nicht.'}</p> : (
        <div className="overflow-x-auto"><table className="grid-table [&_td]:h-auto! [&_td]:py-1.5!">
          <thead><tr><th>Konto</th><th className="text-right!">Betrag</th><th className="text-right! w-44">davon Anlagevermögen</th><th className="text-right! max-sm:hidden">Übrige</th></tr></thead>
          <tbody>
            {data.accounts.map((a) => (
              <tr key={a.nr}>
                <td><span className="text-muted mr-1.5">{a.nr}</span>{a.name}{a.partner && <span className="block text-sm text-faint">Darlehen eines Gesellschafters, zählt nicht mit</span>}</td>
                <td className="text-right"><Money cents={a.amount} /></td>
                <td className="text-right">{may && !a.partner
                  ? <SavedMoney aria-label={`${a.nr} davon für Anlagevermögen`} className="max-w-36 ml-auto" value={a.fixed || null} onSave={(v) => save({ interest: { fixed: { ...data.input.fixed, [a.nr]: v === a.amount ? 'all' : Math.max(0, v ?? 0) } } })} />
                  : <Money cents={a.fixed} blankZero />}</td>
                <td className="text-right max-sm:hidden"><Money cents={a.partner ? 0 : a.amount - a.fixed} /></td>
              </tr>
            ))}
            <tr className="font-semibold"><td colSpan={2}>Übrige Schuldzinsen{data.correction ? ` nach Korrektur von ${formatEuro(data.correction)}` : ''}</td><td className="text-right sm:hidden"><Money cents={data.open} /></td><td className="max-sm:hidden" /><td className="text-right max-sm:hidden"><Money cents={data.open} /></td></tr>
          </tbody>
        </table></div>
      )}
      <p className="px-4 py-3 border-t border-line text-sm text-muted">Zinsen für Darlehen, mit denen Anlagevermögen bezahlt wurde, bleiben voll abziehbar. Bis 2.050 € im Jahr gilt das auch für die übrigen.</p>
    </Card>
  )
}

/** Withdrawals, deposits, profit and what comes from earlier years: from the books, or typed in. */
function Facts({ data }: { data: Data }) {
  const { may, save } = useSave()
  const { books } = useYear()
  const { previous, people } = data
  const set = (p: Person, patch: Partial<Person['own']>) => save({ people: { [p.id]: patch } })
  const carry = (p: Person, field: keyof Person['result']['carried'], value: number | null) => set(p, { carried: { ...p.result.carried, [field]: value ?? 0 } })
  const booked = (p: Person, field: 'withdrawals' | 'deposits' | 'profit' | 'interest') => ({ value: p.own[field], placeholder: formatCents(p.booked[field]), onSave: (v: number | null) => set(p, { [field]: v }) })
  const past = (p: Person, field: keyof Person['result']['carried']) => ({ value: p.own.carried?.[field] ?? null, placeholder: formatCents(p.result.carried[field]), onSave: (v: number | null) => carry(p, field, v) })
  const source = data.partners ? 'Aus Buchführung und Sonderbilanz' : 'Aus der Buchführung'
  const rows: [label: string, hint: string, field: (p: Person) => { value: number | null; placeholder: string; onSave: (v: number | null) => void }][] = [
    ['Entnahmen', source, (p) => booked(p, 'withdrawals')], ['Einlagen', source, (p) => booked(p, 'deposits')],
    [data.partners ? 'Gewinnanteil' : 'Gewinn', data.partners ? 'Mit Sonder- und Ergänzungsbilanz' : 'Verlust mit Minus', (p) => booked(p, 'profit')],
    ...(data.partners ? [['Zinsen in den Sonderbetriebsausgaben', 'Aus der Sonderbilanz. Bitte ohne Zinsen für Anlagevermögen', (p: Person) => booked(p, 'interest')] as (typeof rows)[number]] : []),
    ['Überentnahmen früherer Jahre', 'Unterentnahmen mit Minus', (p) => past(p, 'overdrawing')], ['Entnahmen früherer Jahre', 'Summe seit Beginn, frühestens 1999', (p) => past(p, 'withdrawals')], ['Einlagen früherer Jahre', 'Summe seit Beginn, frühestens 1999', (p) => past(p, 'deposits')],
  ]
  const typed = people.some((p) => p.own.carried)
  const note = [may && 'Leere Felder nehmen den grauen Wert.', previous?.saved && !typed && `Die Beträge früherer Jahre kommen aus der Berechnung ${previous.name}.`].filter(Boolean).join(' ')
  const more: [label: string, key: 'taxFree' | 'refused' | 'shares' | 'sale' | 'correction', placeholder?: number][] = [
    ...(books ? [] : [['Steuerfreie Gewinne, die nicht in der Anlage EÜR stehen', 'taxFree'], ['Nicht abziehbare Betriebsausgaben', 'refused', data.profit.refused]] as (typeof more)),
    ['Gewinne (+) und Verluste (−) aus Beteiligungen an Personengesellschaften', 'shares'], ['Veräußerungs- oder Aufgabegewinn', 'sale'], ['Korrektur, die die übrigen Schuldzinsen mindert', 'correction'],
  ]
  return (
    <Card title="Entnahmen, Einlagen und Vorjahre" flush className="overflow-hidden" actions={may && typed && previous?.saved && <Button size="sm" icon={Undo2} onClick={() => save({ people: Object.fromEntries(people.map((p) => [p.id, { carried: null }])) })}>Aus {previous.name} übernehmen</Button>}>
      <div className="overflow-x-auto"><table className="grid-table [&_td]:h-auto! [&_td]:py-1.5!">
        {data.partners && <thead><tr><th />{people.map((p) => <th key={p.id} className="text-right!">{p.name}</th>)}</tr></thead>}
        <tbody>
          {rows.map(([label, hint, field]) => (
            <tr key={label}>
              <td>{label}<span className="block text-sm text-faint">{hint}</span></td>
              {people.map((p) => {
                const { value, placeholder, onSave } = field(p)
                return <td key={p.id} className="text-right">{may ? <SavedMoney aria-label={`${label}${data.partners ? ` ${p.name}` : ''}`} className="w-36! ml-auto" value={value} placeholder={placeholder} onSave={onSave} /> : <span className="tabular-nums">{value === null ? placeholder : formatCents(value)}</span>}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="px-4 py-3 border-t border-line grid gap-3">
        {note && <p className="text-sm text-muted">{note}</p>}
        <Details label="Weitere Korrekturen" open={more.some(([, k]) => data.input[k])}>
          <div className="grid gap-2">{more.map(([label, k, placeholder]) => (
            <div key={k} className="grid gap-2 sm:grid-cols-[1fr_144px] items-center"><span>{label}</span><SavedMoney aria-label={label} disabled={!may} value={data.input[k] || null} placeholder={placeholder === undefined ? undefined : formatCents(placeholder)} onSave={(v) => save({ interest: { [k]: k === 'refused' ? v : k === 'taxFree' ? Math.max(0, v ?? 0) : (v ?? 0) } })} /></div>
          ))}</div>
        </Details>
      </div>
    </Card>
  )
}

function Calculation({ data }: { data: Data }) {
  const many = data.people.length > 1
  return (
    <Card title="Berechnung" flush className="overflow-hidden">
      <div className="overflow-x-auto"><table className="grid-table">
        {many && <thead><tr><th />{data.people.map((p) => <th key={p.id} className="text-right!">{p.name}</th>)}</tr></thead>}
        <tbody>
          {data.rows.map((r) => <tr key={r.label} className={cx(r.strong && 'font-semibold')}><td>{r.label}</td>{r.amounts.map((a, i) => <td key={data.people[i]!.id} className="text-right"><Money cents={a} /></td>)}</tr>)}
          {many && <tr className="font-semibold"><td>Hinzurechnung insgesamt</td><td colSpan={data.people.length} className="text-right"><Money cents={data.added} /></td></tr>}
        </tbody>
      </table></div>
    </Card>
  )
}

function Booking({ booking }: { booking: NonNullable<Data['booking']> }) {
  const { key, may } = useYear()
  const book = api.closing.bookOverdrawn.useMutation({ success: (r) => (r.changes ? 'Gebucht' : 'Es war schon alles gebucht') })
  const stale = booking.state === 'open' || booking.state === 'changed'
  return (
    <Card title="Buchung" flush className="overflow-hidden" actions={may && stale && <Button look="primary" busy={book.isPending} onClick={() => book.mutate(key)}>{booking.state === 'changed' ? 'Buchung anpassen' : 'Buchen'}</Button>}>
      {booking.state === 'none' ? <p className="px-4 pb-4 text-muted">Alle Schuldzinsen sind abziehbar. Zu buchen ist nichts.</p> : (
        <div className="overflow-x-auto"><table className="grid-table [&_td]:h-auto! [&_td]:py-1.5!">
          <thead><tr><th>Soll</th><th>Haben</th><th className="text-right!">Betrag</th><th /></tr></thead>
          <tbody>
            {booking.drafts.map((d) => <tr key={d.key}><td><span className="text-muted mr-1.5">{d.debit}</span>{d.debitName}</td><td><span className="text-muted mr-1.5">{d.credit}</span>{d.creditName}</td><td className="text-right"><Money cents={d.amount} /></td><td className="text-right"><StateBadge state={d.state} /></td></tr>)}
            {booking.obsolete.map((o) => <tr key={o.debit + o.credit} className="text-muted"><td>{o.debit}</td><td>{o.credit}</td><td className="text-right"><Money cents={o.amount} /></td><td className="text-right">wird entfernt</td></tr>)}
          </tbody>
        </table></div>
      )}
      <p className="px-4 py-3 border-t border-line text-sm text-muted">Das Jahresergebnis ändert sich nicht. Steuerbilanz und Steuererklärungen rechnen das Konto dem Gewinn wieder hinzu.</p>
    </Card>
  )
}
