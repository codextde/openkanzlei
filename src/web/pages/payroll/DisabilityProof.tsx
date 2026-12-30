import { useState } from 'react'
import { groups, noProof, offices, type Proof } from '~/core/payroll/disabilityNoticeKinds.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, DateInput, Dialog, Field, Fields, Form, Select, TextInput } from '../../kit/index.ts'
import type { DisabilityYear } from './DisabilityNotice.tsx'

const excepts = { no: 'Normaler Arbeitsplatz', none: 'Kein Erwerb im Vordergrund, Ehrenamt, gewähltes Amt (§ 156 Abs. 2 Nr. 2, 3, 5 SGB IX)', counted: 'Teilhabeleistung oder Arbeitsbeschaffung (§ 156 Abs. 2 Nr. 1, 4 SGB IX)' } as const

/** What the notice needs about one person and the payroll does not know. */
export function DisabilityProof({ y, id, onClose }: { y: DisabilityYear; id: number; onClose: () => void }) {
  const client = useClient()
  const p = y.people.find((x) => x.id === id)
  const [v, setV] = useState<Proof>(p?.proof ?? noProof)
  const save = api.payroll.saveDisabilityProof.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const set = (patch: Partial<Proof>) => setV({ ...v, ...patch })
  const listed = Boolean(p?.disability) || v.group === 'BS1'
  const workshop = v.group !== null && /WF/.test(v.group)
  return (
    <Dialog open onClose={onClose} title={p?.name ?? y.others.find((o) => o.id === id)?.name ?? ''} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="disability-proof" busy={save.isPending}>Speichern</Button></>}>
      <Form id="disability-proof" onSubmit={() => save.mutate({ clientId: client.id, employeeId: id, proof: v })} className="flex flex-col gap-4">
        <Fields>
          <Field label="Gruppe" hint="Sonst nach Grad und Ausbildung"><Select value={v.group ?? ''} onChange={(g) => set({ group: (g || null) as Proof['group'] })} options={[{ value: '', label: 'Aus dem Personalstamm' }, ...Object.entries(groups).map(([value, label]) => ({ value, label }))]} /></Field>
          <Field label="Arbeitsplatz"><Select value={v.except} onChange={(except) => set({ except })} options={excepts} /></Field>
        </Fields>
        {listed && (
          <Fields>
            <Field label="Nachweis von"><Select value={v.office} onChange={(office) => set({ office: office || null })} options={offices} /></Field><Field label="Ort der Stelle"><TextInput value={v.place} onChange={(t) => set({ place: t || null })} /></Field>
            <Field label="Aktenzeichen"><TextInput value={v.reference} onChange={(t) => set({ reference: t || null })} /></Field><Field label="Gültig ab" hint="Das Ende steht beim Mitarbeiter."><DateInput value={v.from} onChange={(from) => set({ from })} /></Field>
            <Field label="Unter 18 Stunden in der Woche"><Select value={v.hours} onChange={(hours) => set({ hours })} options={{ normal: 'Ohne Zulassung', approved: 'Von der Agentur für Arbeit zugelassen', applied: 'Zulassung beantragt' }} /></Field><span />
            <Field label="Beginn der Ausbildung"><DateInput value={v.trainingStart} onChange={(trainingStart) => set({ trainingStart })} /></Field>
            <Field label={workshop ? 'Letzter Tag in der Werkstatt' : 'Ende der Ausbildung'} hint={workshop ? undefined : 'Danach zählt die Person ein Jahr lang doppelt.'}><DateInput value={v.trainingEnd} onChange={(trainingEnd) => set({ trainingEnd })} /></Field>
          </Fields>
        )}
        <Checkbox checked={v.replaced !== null} onChange={(on) => set({ replaced: on ? { from: p?.away?.from ?? `${y.year}-01-01`, to: p?.away?.to ?? null } : null })} label="Das Arbeitsverhältnis ruht und eine Vertretung mit mindestens 18 Stunden ist eingestellt" />
        {v.replaced && <Fields><Field label="Vertretung von"><DateInput value={v.replaced.from} onChange={(from) => from && set({ replaced: { ...v.replaced!, from } })} /></Field><Field label="Vertretung bis"><DateInput value={v.replaced.to} onChange={(to) => set({ replaced: { ...v.replaced!, to } })} /></Field></Fields>}
        <p className="text-sm text-muted">Wechselt der Nachweis im Jahr, etwa von der Gleichstellung zum Ausweis, ergänzen Sie den zweiten Eintrag in IW-Elan.</p>
      </Form>
    </Dialog>
  )
}
