import { useState } from 'react'
import { entityOf, sizeName } from '~/core/closing/entity.ts'
import { type SizeClass, sizeClasses } from '~/core/closing/size.ts'
import { formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { Button, Checkbox, cx, Dialog, Field, Form, NumberInput, Select } from '../../kit/index.ts'
import { Hint, useYear } from './parts.tsx'

type View = NonNullable<Out<'closing', 'overview'>['size']>
export const sizes = { kleinst: 'Kleinst', klein: 'Klein', mittel: 'Mittelgroß', gross: 'Groß' }

/** Two of three marks on two dates in a row (§§ 267, 267a HGB). */
export function SizeDialog({ view, onClose }: { view: View; onClose: () => void }) {
  const { client, key, may } = useYear()
  const [form, setForm] = useState(view.input)
  const save = api.closing.saveSize.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const last = view.years.at(-1)!
  const cell = 'px-3 py-1.5 text-right whitespace-nowrap'
  const over = (value: number, limit: number) => (value > limit ? 'text-warn' : '')
  return (
    <Dialog open onClose={onClose} size="lg" title="Größenklasse" hint="Zwei von drei Merkmalen an zwei Stichtagen hintereinander entscheiden (§§ 267, 267a HGB)."
      footer={may ? <><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="size" busy={save.isPending}>Speichern</Button></> : <Button onClick={onClose}>Schließen</Button>}>
      <div className="overflow-x-auto border border-line rounded-lg mb-4">
        <table className="w-full tabular-nums">
          <thead><tr className="text-sm text-muted border-b border-line"><th className="px-3 py-1.5 text-left font-medium">Stichtag</th>{['Bilanzsumme', 'Umsatz', 'Arbeitnehmer'].map((h) => <th key={h} className={cx(cell, 'font-medium')}>{h}</th>)}<th className="px-3 py-1.5 text-left font-medium">Klasse</th></tr></thead>
          <tbody>
            {view.years.map((y) => (
              <tr key={y.name} className="border-b border-line">
                <td className="px-3 py-1.5">{y.name}</td><td className={cell}>{formatWhole(y.figures.total)} €</td><td className={cell}>{formatWhole(y.figures.revenue)} €</td><td className={cell}>{y.figures.employees.toLocaleString('de-DE')}</td>
                <td className="px-3 py-1.5">{sizes[y.legal]}{y.own !== y.legal && <span className="text-muted"> (für sich: {sizes[y.own]})</span>}</td>
              </tr>
            ))}
            {last.limits.map((l) => (
              <tr key={l.name} className="text-muted text-sm border-b border-line last:border-0">
                <td className="px-3 py-1.5">Grenze {sizes[l.name]}</td><td className={cx(cell, over(last.figures.total, l.total))}>{formatWhole(l.total)} €</td><td className={cx(cell, over(last.figures.revenue, l.revenue))}>{formatWhole(l.revenue)} €</td><td className={cx(cell, over(last.figures.employees, l.employees))}>{l.employees}</td>
                <td className="px-3 py-1.5">{l.kept} von 3 eingehalten</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Form id="size" onSubmit={() => save.mutate({ ...key, ...form })} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Arbeitnehmer im Durchschnitt" hint={`Aus dem Lohn: ${view.payroll.average.toLocaleString('de-DE')} (Quartale ${view.payroll.quarters.join(', ') || 'keine'}), ohne Geschäftsführung und Auszubildende`}><NumberInput digits={1} disabled={!may} placeholder={view.payroll.average.toLocaleString('de-DE')} value={form.employees} onChange={(employees) => setForm({ ...form, employees })} /></Field>
          <Field label="Abschluss aufstellen als" hint="Größer als nötig ist freiwillig möglich."><Select disabled={!may} value={form.chosen ?? ''} onChange={(v) => setForm({ ...form, chosen: (v || null) as SizeClass | null })} options={[{ value: '', label: `Nach Gesetz (${sizes[last.legal]})` }, ...sizeClasses.map((value) => ({ value, label: sizeName(value, entityOf(client)) }))]} /></Field>
        </div>
        <Checkbox disabled={!may} checked={form.listed} onChange={(listed) => setForm({ ...form, listed })} label="Kapitalmarktorientiert, gilt immer als groß (§ 267 Abs. 3 Satz 2 HGB)" />
        <Checkbox disabled={!may} checked={form.holding} onChange={(holding) => setForm({ ...form, holding })} label="Investment- oder Beteiligungsgesellschaft, nie Kleinst (§ 267a Abs. 3 HGB)" />
        {view.years.length === 1 && <Hint>Es gibt nur einen Stichtag in den Büchern. Er entscheidet allein, wie bei einer Neugründung (§ 267 Abs. 4 Satz 2 HGB). Weichen die Verhältnisse des Vorjahres ab, wählen Sie die Klasse von Hand.</Hint>}
      </Form>
    </Dialog>
  )
}
