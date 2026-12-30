import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'wouter'
import { formatCents } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { Card, cx, MoneyInput, toast } from '../../kit/index.ts'
import { Hint, Law, useYear } from './parts.tsx'

export type EurData = Out<'closing', 'eurReturn'>
type Annex = EurData['annexes'][number]
type Row = Annex['sections'][number]['rows'][number]

/** Amount that is saved when the field is left. */
export function SavedMoney({ value, onSave, ...rest }: { value: number | null; onSave: (cents: number | null) => void; 'aria-label': string; placeholder?: string; disabled?: boolean; className?: string }) {
  const [draft, setDraft] = useState(value)
  const [known, setKnown] = useState(value)
  if (known !== value) (setKnown(value), setDraft(value))
  return <MoneyInput {...rest} value={draft} onChange={setDraft} onBlur={() => draft !== value && onSave(draft)} />
}

const filled = (r: Row) => Boolean(r.text || r.amount)

/** An annex like the official form: line, Kennzahl, words, entry, and a button that copies the entry for Mein ELSTER. */
export function EurAnnex({ annex, everything }: { annex: Annex; everything: boolean }) {
  const { key, may } = useYear()
  const [copied, setCopied] = useState<ReadonlySet<string>>(new Set())
  const save = api.closing.saveEur.useMutation({ success: 'Gespeichert' })
  const sections = annex.sections.filter((s) => everything || s.rows.some(filled))
  const copy = (r: Row) => {
    const text = r.text ?? formatCents(r.amount ?? 0).replaceAll('.', '')
    void navigator.clipboard.writeText(text).then(() => setCopied(new Set([...copied, r.id])), () => toast('Kopieren geht hier nicht. Bitte markieren Sie den Betrag.', 'bad'))
  }
  if (!sections.length) return <Card><p className="text-muted">In dieser Anlage gibt es nichts einzutragen.</p></Card>
  return sections.map((s) => (
    <Card key={s.title} title={s.title} flush className="overflow-hidden">
      <table className="grid-table [&_td]:h-auto! [&_td]:py-1.5!">
        <thead><tr><th className="w-14 max-sm:hidden">Zeile</th><th className="w-20 max-sm:hidden">Kz</th><th>Bezeichnung</th><th className="text-right! w-36 sm:w-80">Eintrag</th><th className="w-10 sm:w-12" /></tr></thead>
        <tbody>
          {s.rows.filter((r) => everything || filled(r) || r.kind === 'sum').map((r) => (
            <tr key={r.id} className={cx(r.kind === 'sum' && 'font-semibold')}>
              <td className="text-faint font-normal max-sm:hidden">{r.line}</td>
              <td className="text-faint font-normal max-sm:hidden">{r.kz}</td>
              <td className="wrap-anywhere">
                {r.label}
                {r.note && <span className="block text-sm text-muted font-normal">{r.note}</span>}
                <span className="block text-sm text-faint font-normal sm:hidden">{[r.line && `Zeile ${r.line}`, r.kz && `Kz ${r.kz}`].filter(Boolean).join(', ')}</span>
              </td>
              <td className="text-right">
                {r.kind === 'input' && may ? <SavedMoney aria-label={r.label} className="max-w-36 ml-auto" value={r.amount || null} onSave={(v) => save.mutate({ ...key, amounts: { [r.id]: v } })} />
                  : r.text !== undefined ? <span className="break-words">{r.text}</span>
                  : <span className="whitespace-nowrap tabular-nums"><span className="text-faint font-normal mr-1.5">{r.sign !== '=' && r.sign}</span>{formatCents(r.amount ?? 0)}</span>}
              </td>
              <td className="text-right pl-0!">
                {filled(r) && (
                  <button type="button" aria-label={`${r.label} kopieren`} title={copied.has(r.id) ? 'Kopiert' : 'Kopieren'} onClick={() => copy(r)} className={cx('inline-flex items-center justify-center size-7 rounded-md hover:bg-hover', copied.has(r.id) ? 'text-good' : 'text-faint hover:text-text')}>
                    {copied.has(r.id) ? <Check size={15} /> : <Copy size={15} />}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  ))
}

const kinds: Record<string, [title: string, words: string]> = { se: ['Anlage SE', 'Sonderbetriebseinnahmen und Sonderbetriebsausgaben'], avse: ['Anlage AVSE', 'Anlageverzeichnis zur Anlage SE'], er: ['Anlage ER', 'Ergänzungsrechnung'] }
/** The annexes of one partner, one below the other. */
export const PartnerAnnexes = ({ annexes, everything }: { annexes: Annex[]; everything: boolean }) => (
  <>
    <Hint>Die Werte kommen aus der Sonder- und Ergänzungsbilanz unter <Link href="/gesellschafter" className="text-accent hover:underline">Gesellschafter</Link>. Es zählt nur, was bezahlt ist (§ 11 EStG).</Hint>
    {annexes.map((a) => {
      const [title, words] = kinds[a.id.split(':')[0]!]!
      return (
        <section key={a.id} className="grid gap-4">
          <header className="flex flex-wrap items-center gap-x-3 gap-y-1"><h2 className="text-lg font-semibold">{title}</h2><Law>{words}</Law></header>
          <EurAnnex annex={a} everything={everything} />
        </section>
      )
    })}
  </>
)
