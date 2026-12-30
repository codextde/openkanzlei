import { useState } from 'react'
import { type Earlier, publicityLimits } from '~/core/closing/publicity.ts'
import { formatDate } from '~/core/dates.ts'
import { formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { Button, Callout, Checkbox, cx, DateInput, Dialog, Field, Form, MoneyInput, NumberInput, Segmented, Select, Spinner } from '../../kit/index.ts'
import { Hint, Law, useYear } from './parts.tsx'

type View = NonNullable<Out<'closing', 'publicity'>>
export type PublicityState = View['state']

/** What the test says, for the page of the accounts, the client and the disclosure. */
export const publicityNews: Record<Exclude<PublicityState, 'none'>, { tone: 'accent' | 'warn'; title: string; text: string }> = {
  ask: { tone: 'warn', title: 'Publizitätsgesetz: eine Antwort fehlt', text: 'Zwei der drei Größenmerkmale sind überschritten. Ob das Gesetz gilt, hängt von einer Angabe ab.' },
  first: { tone: 'accent', title: 'Publizitätsgesetz: erster Stichtag', text: 'Zwei der drei Größenmerkmale sind überschritten. Die Pflicht beginnt mit dem dritten Stichtag hintereinander.' },
  second: { tone: 'warn', title: 'Publizitätsgesetz: zweiter Stichtag', text: 'Zwei der drei Größenmerkmale sind zum zweiten Mal hintereinander überschritten. Am nächsten Stichtag beginnt die Pflicht, wenn es so bleibt.' },
  duty: { tone: 'warn', title: 'Das Publizitätsgesetz gilt', text: 'Der Abschluss ist in drei Monaten aufzustellen, zu prüfen und offenzulegen.' },
  exempt: { tone: 'accent', title: 'Publizitätsgesetz: befreit', text: 'Die Größenmerkmale sind überschritten, aber der Konzernabschluss oder die Abwicklung nimmt die Pflicht weg.' },
}
const earlierNames: Record<Earlier, string> = { 0: 'Merkmale nicht erfüllt', 1: 'An einem Stichtag erfüllt', 2: 'An zwei Stichtagen hintereinander erfüllt', 3: 'Pflicht bestand schon' }

/** Two of three marks on three dates in a row (§§ 1, 2 PublG). */
export function PublicityDialog({ onClose }: { onClose: () => void }) {
  const { key } = useYear()
  const { data } = api.closing.publicity.use(key)
  return data ? <Test view={data} onClose={onClose} /> : <Dialog open onClose={onClose} size="lg" title="Publizitätsgesetz"><Spinner /></Dialog>
}

function Test({ view, onClose }: { view: View; onClose: () => void }) {
  const { client, key, mayWork: may } = useYear()
  const [form, setForm] = useState({ ...view.facts, earlier: view.earlier })
  const save = api.closing.savePublicity.useMutation({ success: 'Gespeichert' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const partnership = client.legalForm === 'ohg' || client.legalForm === 'kg'
  const merchant = partnership || client.legalForm === 'einzelunternehmen'
  const cell = 'px-3 py-1.5 text-right whitespace-nowrap'
  const over = (value: number, limit: number) => cx(cell, value > limit && 'text-warn')
  const check = (name: 'takeover' | 'listed' | 'exempt' | 'winding' | 'shortIncome' | 'oneEquity', label: string) => <Checkbox disabled={!may} checked={form[name]} onChange={(on) => set({ [name]: on })} label={label} />
  return (
    <Dialog open onClose={onClose} size="lg" title="Publizitätsgesetz" hint="Zwei von drei Merkmalen an drei Stichtagen hintereinander entscheiden (§§ 1, 2 PublG)."
      footer={<><Button onClick={onClose}>Schließen</Button>{may && <Button look="primary" type="submit" form="publicity" busy={save.isPending}>Speichern</Button>}</>}>
      <div className="grid gap-4">
        <div className="overflow-x-auto border border-line rounded-lg">
          <table className="w-full tabular-nums">
            <thead><tr className="text-sm text-muted border-b border-line"><th className="px-3 py-1.5 text-left font-medium">Stichtag</th>{['Bilanzsumme', 'Umsatz', 'Arbeitnehmer'].map((h) => <th key={h} className={cx(cell, 'font-medium')}>{h}</th>)}<th className="px-3 py-1.5 text-left font-medium">Merkmale</th></tr></thead>
            <tbody>
              {view.dates.map((d) => (
                <tr key={d.name} className="border-b border-line">
                  <td className="px-3 py-1.5">{d.name}</td><td className={over(d.figures.total, publicityLimits.total)}>{formatWhole(d.figures.total)} €</td><td className={over(d.figures.revenue, publicityLimits.revenue)}>{formatWhole(d.figures.revenue)} €</td><td className={over(d.figures.employees, publicityLimits.employees)}>{d.figures.employees.toLocaleString('de-DE')}</td>
                  <td className="px-3 py-1.5">{d.marks} von 3{d.met > 1 && <span className="text-muted"> ({d.met}. Stichtag hintereinander)</span>}</td>
                </tr>
              ))}
              <tr className="text-muted text-sm"><td className="px-3 py-1.5">Mehr als</td><td className={cell}>{formatWhole(publicityLimits.total)} €</td><td className={cell}>{formatWhole(publicityLimits.revenue)} €</td><td className={cell}>{publicityLimits.employees.toLocaleString('de-DE')}</td><td /></tr>
            </tbody>
          </table>
        </div>
        {view.state === 'none' ? <Hint>Das Gesetz gilt für dieses Jahr nicht.</Hint> : <Callout tone={publicityNews[view.state].tone} title={publicityNews[view.state].title}>{publicityNews[view.state].text}</Callout>}
        {view.declare && <Callout tone="warn" title="Erklärung an das Unternehmensregister">Dass zwei der drei Merkmale zutreffen, ist dem Register für den ersten Stichtag und die beiden folgenden sofort elektronisch zu erklären (§ 2 Abs. 2 PublG). Wer es unterlässt, begeht eine Ordnungswidrigkeit (§ 20 Abs. 1a PublG). Tragen Sie unten den Tag ein.</Callout>}
        {view.rules.length > 0 && <ul className="grid gap-2.5">{view.rules.map((r) => <li key={r.title}><span className="font-medium">{r.title}</span> <Law>{r.law}</Law><span className="block text-sm text-muted">{r.text}</span></li>)}</ul>}
        {view.due && view.publication && <p>Aufzustellen bis <strong>{formatDate(view.due)}</strong>, offenzulegen bis <strong>{formatDate(view.publication)}</strong>. Beide Tage stehen im Fristenbuch.</p>}
        <Form id="publicity" onSubmit={() => save.mutate({ ...key, ...form })} className="grid gap-3 border-t border-line pt-4">
          {view.question && <div className="grid gap-1.5 justify-items-start"><span>{view.question}</span><Segmented label={view.question} value={form.covered === null ? '' : form.covered ? 'yes' : 'no'} onChange={(v) => may && set({ covered: v === 'yes' })} items={[{ value: 'no', label: 'Nein' }, { value: 'yes', label: 'Ja' }]} /></div>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Arbeitnehmer im Monatsdurchschnitt" hint={`Aus dem Lohn: ${view.payroll.toLocaleString('de-DE')}, mit Auszubildenden und Beschäftigten im Ausland`}><NumberInput digits={1} min={0} disabled={!may} placeholder={view.payroll.toLocaleString('de-DE')} value={form.employees} onChange={(employees) => set({ employees })} /></Field>
            <Field label="Vor dem ersten Stichtag in den Büchern" hint="Zählt mit, wenn die Buchhaltung vorher woanders war."><Select disabled={!may} value={String(form.earlier)} onChange={(v) => set({ earlier: Number(v) as Earlier })} options={Object.entries(earlierNames).map(([value, label]) => ({ value, label }))} /></Field>
            <Field label="Verbrauchsteuern in den Schulden" hint="Kürzen die Bilanzsumme."><MoneyInput min={0} disabled={!may} value={form.excise || null} onChange={(v) => set({ excise: v ?? 0 })} /></Field>
            <Field label="Verbrauchsteuern im Umsatz" hint="Kürzen den Umsatz."><MoneyInput min={0} disabled={!may} value={form.revenueExcise || null} onChange={(v) => set({ revenueExcise: v ?? 0 })} /></Field>
            {(view.dates.at(-1)!.declare || form.declaredOn) && <Field label="Dem Unternehmensregister erklärt am"><DateInput disabled={!may} value={form.declaredOn} onChange={(declaredOn) => set({ declaredOn })} /></Field>}
          </div>
          {check('takeover', 'In diesem Jahr ging ein ganzes Unternehmen über, das die Merkmale an seinen beiden letzten Stichtagen erfüllte (§ 2 Abs. 1 Satz 2 PublG)')}
          {check('listed', 'Kapitalmarktorientiert, dann gilt das Gesetz immer (§ 1 Abs. 3 PublG)')}
          {check('exempt', 'In einen Konzernabschluss einbezogen, der befreit (§ 5 Abs. 6 PublG, § 264 Abs. 3 HGB)')}
          {check('winding', 'In Abwicklung (§ 3 Abs. 3 PublG)')}
          {merchant && check('shortIncome', 'Gewinn- und Verlustrechnung nicht offenlegen, dafür eine Anlage zur Bilanz (§ 9 Abs. 2 PublG)')}
          {partnership && check('oneEquity', 'Eigenkapital bei der Offenlegung in einem Posten (§ 9 Abs. 3 PublG)')}
        </Form>
      </div>
    </Dialog>
  )
}
