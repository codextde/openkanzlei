import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { type BaseFigures, debtFields, figureFields, figureKeys, sideOf } from '~/core/public/groupFigures.ts'
import { api } from '../../api.ts'
import { Callout, Field, Fields, MoneyInput, NumberInput, Switch, TextArea } from '../../kit/index.ts'
import type { BodyRow } from './Group.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

type Draft = Partial<Record<keyof BaseFigures, number | null>>
const relationFields = { claims: 'Forderungen der Kommune', debts: 'Verbindlichkeiten der Kommune', income: 'Erträge der Kommune', expense: 'Aufwendungen der Kommune', profit: 'Gewinnausschüttung an die Kommune' } as const
const textFields = [['course', 'Geschäftsentwicklung', 'Eigenkapital, Ergebnis, Verbindlichkeiten und Besonderheiten des Jahres.'], ['outlook', 'Chancen, Risiken und Ausblick', ''], ['relations', 'Erläuterung der Finanzbeziehungen', ''], ['change', 'Änderung der Beteiligung in diesem Jahr', 'Gründung, Kauf, Verkauf oder Änderung des Anteils, wenn sie nicht unter „Spätere Käufe und Verkäufe“ steht.']] as const

/** What the report on holdings says about one body in one year; figures only when its books are kept elsewhere. */
export function BodyYearDialog({ scope: { clientId, year }, row, onClose }: { scope: TownScope; row: BodyRow; onClose: () => void }) {
  const own = row.year
  const fromBooks = row.source === 'books'
  const [draft, setDraft] = useState<Draft>(own.figures ?? {})
  const [relation, setRelation] = useState(own.relation)
  const [form, setForm] = useState({ staff: own.staff, guarantee: own.guarantee as number | null, seats: own.seats, women: own.women })
  const [texts, setTexts] = useState(own.texts)
  const save = api.public.saveBodyYear.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const base = Object.fromEntries(figureKeys.map((key) => [key, draft[key] ?? 0])) as BaseFigures
  const some = figureKeys.some((key) => draft[key])
  const [assets, capital] = [sideOf(base, 'a'), sideOf(base, 'p')]
  const group = (side: 'a' | 'p' | 'in' | 'out') => (Object.entries(figureFields) as [keyof typeof figureFields, readonly [string, string]][]).filter(([, [s]]) => s === side).map(([key, [, label]]) => <Field key={key} label={label}><MoneyInput value={draft[key] ?? null} onChange={(v) => setDraft({ ...draft, [key]: v })} /></Field>)
  return (
    <FormDialog size="lg" title={`${row.name} im Jahr ${year}`} action="Speichern" busy={save.isPending} disabled={some && assets !== capital} onClose={onClose}
      onSubmit={() => save.mutate({ clientId, id: row.id, year, staff: form.staff, guarantee: form.guarantee ?? 0, seats: form.seats, women: form.women, figures: fromBooks ? undefined : some ? base : null, relation, texts })}>
      {fromBooks ? <Callout>Bilanz und Ergebnis kommen aus den Büchern des Mandanten: Bilanzsumme {formatEuro(row.figures!.assets)}, Ergebnis {formatEuro(row.figures!.result)}.</Callout> : (
        <>
          <h3 className="font-semibold">Aktiva</h3>
          <Fields columns={3}>{group('a')}</Fields>
          <h3 className="font-semibold">Passiva</h3>
          <Fields columns={3}>{group('p')}{(Object.entries(debtFields) as [keyof typeof debtFields, string][]).map(([key, label]) => <Field key={key} label={label}><MoneyInput value={draft[key] ?? null} onChange={(v) => setDraft({ ...draft, [key]: v })} /></Field>)}</Fields>
          {some && assets !== capital && <Callout tone="warn">Aktiva {formatEuro(assets)}, Passiva {formatEuro(capital)}. Das Eigenkapital enthält das Ergebnis des Jahres.</Callout>}
          <h3 className="font-semibold">Gewinn- und Verlustrechnung</h3>
          <Fields columns={3}>{group('in')}{group('out')}</Fields>
          {some && <p className="text-muted">Jahresergebnis {formatEuro(sideOf(base, 'in') - sideOf(base, 'out'))}</p>}
        </>
      )}
      <Fields>
        <Field label="Beschäftigte am Jahresende" hint={own.staff === null && row.staff !== null ? `Aus dem Lohn: ${row.staff.toLocaleString('de-DE')}` : undefined}><NumberInput value={form.staff} onChange={(staff) => setForm({ ...form, staff })} /></Field>
        <Field label="Bürgschaften der Kommune"><MoneyInput value={form.guarantee} min={0} onChange={(guarantee) => setForm({ ...form, guarantee })} /></Field>
        <Field label="Sitze im Aufsichtsgremium"><NumberInput value={form.seats} digits={0} onChange={(seats) => setForm({ ...form, seats })} /></Field>
        <Field label="davon Frauen"><NumberInput value={form.women} digits={0} max={form.seats ?? undefined} onChange={(women) => setForm({ ...form, women })} /></Field>
      </Fields>
      {row.bodyId !== null && <Switch checked={relation !== null} onChange={(on) => setRelation(on ? row.relation : null)} label="Finanzbeziehungen selbst eintragen" hint="Sonst kommen sie aus den verknüpften Konten unter „Abstimmung“." />}
      {row.bodyId === null && <h3 className="font-semibold">Finanzbeziehungen</h3>}
      {(relation !== null || row.bodyId === null) && <Fields columns={3}>{(Object.entries(relationFields) as [keyof typeof relationFields, string][]).map(([key, label]) => <Field key={key} label={label}><MoneyInput value={relation?.[key] ?? 0} onChange={(v) => setRelation({ ...(relation ?? row.relation), [key]: v ?? 0 })} /></Field>)}</Fields>}
      <Fields columns={1}>
        {textFields.map(([key, label, hint]) => <Field key={key} label={label} hint={hint || undefined}><TextArea rows={2} value={texts[key] ?? ''} onChange={(v) => setTexts({ ...texts, [key]: v })} /></Field>)}
        {Boolean(form.guarantee) && <Field label="Zu den Bürgschaften" hint="Gläubiger, Laufzeit und ob die Bürgschaft in Anspruch genommen werden könnte."><TextArea rows={2} value={texts.guarantee ?? ''} onChange={(v) => setTexts({ ...texts, guarantee: v })} /></Field>}
      </Fields>
    </FormDialog>
  )
}
