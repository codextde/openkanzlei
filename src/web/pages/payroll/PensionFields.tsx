import { Plus, Trash2 } from 'lucide-react'
import { newPension, newPensionAnswer, newPensionPart, type Pension, pensionAllowances, type PensionAnswer, pensionCovers, pensionDuties, pensionKinds, pensionOthers, type PensionPart } from '~/core/payroll/pensionKinds.ts'
import { Button, Card, DateInput, Field, Fields, MoneyInput, NumberInput, Select, Switch, TextInput } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

/** Pensions of a former employee or the survivors. */
export function PensionFields({ r, set, disabled, from }: FormProps) {
  const pension = r.pension ?? newPension(r.start)
  const change = (patch: Partial<Pension>) => set({ pension: { ...pension, ...patch } })
  const part = (n: number, patch: Partial<PensionPart>) => change({ list: pension.list.map((p, i) => (i === n ? { ...p, ...patch } : p)) })
  const next = String(Math.max(0, ...pension.list.map((p) => Number(p.ref) || 0)) + 1)
  return (
    <>
      <Fields columns={3}><Field label="Krankenversicherung" hint="Bei privat Versicherten behält der Betrieb keine Beiträge ein"><Select value={pension.cover} onChange={(cover) => change({ cover })} options={pensionCovers} disabled={disabled} /></Field></Fields>
      {pension.list.map((p, n) => (
        <Card key={n} title={pension.list.length > 1 ? `${pensionKinds[p.kind]} ${p.ref}` : 'Betriebsrente'} actions={!disabled && pension.list.length > 1 && <Button look="quiet" size="sm" icon={Trash2} onClick={() => change({ list: pension.list.filter((_, i) => i !== n) })}>Entfernen</Button>}>
          <Fields columns={3}>
            <Field label="Art"><Select value={p.kind} onChange={(kind) => part(n, { kind })} options={pensionKinds} disabled={disabled} /></Field>
            <Field label="Aktenzeichen" hint="Ihr Zeichen für die Meldungen an die Krankenkasse"><TextInput value={p.ref} maxLength={20} onChange={(ref) => part(n, { ref })} disabled={disabled} /></Field>
            <Field label="Beginn"><DateInput value={p.start} onChange={(start) => start && part(n, { start })} disabled={disabled} /></Field>
            <Field label="Betrag im Monat" hint="Eine Erhöhung gilt ab dem Tag, den Sie beim Speichern wählen"><MoneyInput value={p.amount} onChange={(v) => part(n, { amount: v ?? 0, ...(p.firstMonth === p.amount && (!from || from <= p.start) ? { firstMonth: v ?? 0 } : {}) })} disabled={disabled} /></Field>
            <Field label="Betrag des ersten vollen Monats" hint="Bestimmt den Versorgungsfreibetrag für die ganze Laufzeit"><MoneyInput value={p.firstMonth} onChange={(v) => part(n, { firstMonth: v ?? 0 })} disabled={disabled} /></Field>
            <Field label="Sonderzahlungen im ersten Jahr" hint="Auf die am Anfang ein Anspruch besteht, für zwölf Monate"><MoneyInput value={p.extras} onChange={(v) => part(n, { extras: v ?? 0 })} disabled={disabled} /></Field>
            {(p.kind === 'survivor' || p.kind === 'orphan' || p.taxYear !== null) && <Field label="Jahr des Versorgungsbeginns" hint="Bei Hinterbliebenen das Jahr des Verstorbenen"><NumberInput digits={0} min={1950} max={2100} value={p.taxYear} onChange={(taxYear) => part(n, { taxYear })} disabled={disabled} /></Field>}
            <Field label="Ende"><DateInput value={p.end} onChange={(end) => part(n, { end })} disabled={disabled} /></Field>
            <Field label="Anspruch auf Beihilfe"><Select value={p.aid} onChange={(aid) => part(n, { aid })} options={{ no: 'Nein', yes: 'Ja', unknown: 'Unbekannt' }} disabled={disabled} /></Field>
          </Fields>
          <div className="mt-3 max-w-[640px]">
            <Switch checked={p.ownPart} disabled={disabled} onChange={(ownPart) => part(n, { ownPart })} label="Ein Teil beruht auf eigenen Beiträgen nach dem Austritt" hint="Dieser Teil gehört nicht in den Betrag oben (§ 229 Abs. 1 Nr. 5 SGB V)" />
            {pension.cover !== 'private' && <Switch checked={p.answer !== null} disabled={disabled} onChange={(on) => part(n, { answer: on ? newPensionAnswer() : null })} label="Antwort der Krankenkasse liegt vor" hint={p.answer ? undefined : 'Bis dahin gilt der volle Freibetrag vorläufig'} />}
          </div>
          {p.answer && pension.cover !== 'private' && <div className="mt-3"><AnswerFields answer={p.answer} set={(answer) => part(n, { answer })} disabled={disabled} /></div>}
        </Card>
      ))}
      {!disabled && pension.list.length < 6 && <div><Button icon={Plus} onClick={() => change({ list: [...pension.list, newPensionPart(from ?? r.start, next)] })}>Weitere Betriebsrente</Button></div>}
    </>
  )
}

/** What the health insurer reports back, in the words of its notice. */
export function AnswerFields({ answer: a, set, disabled }: { answer: PensionAnswer; set: (answer: PensionAnswer) => void; disabled?: boolean }) {
  const change = (patch: Partial<PensionAnswer>) => set({ ...a, ...patch })
  return (
    <>
      <Fields columns={3}>
        <Field label="Beiträge abführen"><Select value={a.duty} onChange={(duty) => change({ duty })} options={pensionDuties} disabled={disabled} /></Field>
        <Field label="Mehrere Versorgungsbezüge"><Select value={a.multiple} onChange={(multiple) => change({ multiple })} options={pensionOthers} disabled={disabled} /></Field>
        <Field label="Höchstens beitragspflichtig" hint="VB-Max im Monat, leer: ohne Grenze"><MoneyInput value={a.max} onChange={(max) => change({ max })} disabled={disabled} /></Field>
        <Field label="Freibetrag anwenden"><Select value={a.allowance} onChange={(allowance) => change({ allowance })} options={pensionAllowances} disabled={disabled} /></Field>
        {a.allowance === 'part' && <Field label="Anteiliger Freibetrag"><MoneyInput value={a.allowanceAmount} onChange={(v) => change({ allowanceAmount: v ?? 0 })} disabled={disabled} /></Field>}
        <Field label="Aktenzeichen der Krankenkasse"><TextInput value={a.ref} maxLength={20} onChange={(ref) => change({ ref: ref || null })} disabled={disabled} /></Field>
      </Fields>
      <div className="mt-2 max-w-[640px]"><Switch checked={a.changes} disabled={disabled} onChange={(changes) => change({ changes })} label="Änderungen des Betrags melden" hint="Steht in der Antwort als Kennzeichen Änderungsmeldung" /></div>
    </>
  )
}
