import { useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, Dialog, Field, Fields, Select, Spinner, Switch } from '../../kit/index.ts'
import type { Settings } from './parts.tsx'

const locals = { BY: { assumption: 'Mariä Himmelfahrt (überwiegend katholische Gemeinde)', augsburg: 'Augsburger Friedensfest' }, SN: { corpusChristi: 'Fronleichnam (sorbische Gemeinden)' }, TH: { corpusChristi: 'Fronleichnam (katholische Gemeinden)' } } as Record<string, Partial<Record<Settings['local'][number], string>>>

/** Rules of the company for leave, times and trips. */
export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const { data } = api.hr.hrSettings.use({ clientId: client.id })
  return data ? <Edit initial={data} onClose={onClose} /> : <Dialog open title="Regeln im Betrieb" onClose={onClose}><Spinner /></Dialog>
}

function Edit({ initial, onClose }: { initial: Settings; onClose: () => void }) {
  const client = useClient()
  const branches = api.hr.timeBranches.use({ clientId: client.id })
  const [s, setS] = useState(initial)
  const set = (patch: Partial<Settings>) => setS({ ...s, ...patch })
  const save = api.hr.saveHrSettings.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const local = Object.entries(locals[client.state] ?? {}) as [Settings['local'][number], string][]
  return (
    <Dialog open size="lg" title="Regeln im Betrieb" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, settings: s })}>Speichern</Button></>}>
      <div className="grid grid-cols-1 gap-6">
        <section className="grid grid-cols-1 gap-3.5">
          <h3 className="font-semibold">Urlaub und Krankheit</h3>
          <Fields>
            <Field label="Resturlaub"><Select value={s.carry} onChange={(carry) => set({ carry })} options={{ march: 'bis 31. März übertragen', none: 'verfällt am 31. Dezember', always: 'verfällt nie' }} /></Field>
            <Field label="24. und 31. Dezember"><Select value={s.eve} onChange={(eve) => set({ eve })} options={[{ value: 1, label: 'ganzer Arbeitstag' }, { value: 0.5, label: 'halber Arbeitstag' }, { value: 0, label: 'arbeitsfrei' }]} /></Field>
            <Field label="Krankschreibung nötig" hint="Früher als nach drei Tagen muss vereinbart oder verlangt sein (§ 5 EFZG)."><Select value={s.certificateDays} onChange={(certificateDays) => set({ certificateDays })} options={[{ value: 3, label: 'ab dem vierten Tag' }, { value: 2, label: 'ab dem dritten Tag' }, { value: 1, label: 'ab dem zweiten Tag' }, { value: 0, label: 'ab dem ersten Tag' }]} /></Field>
          </Fields>
          <div>
            <Switch checked={s.proRata} onChange={(proRata) => set({ proRata })} label="Vertraglicher Urlaub im Ein- und Austrittsjahr anteilig" hint="Der gesetzliche Mindesturlaub bleibt immer erhalten." />
            <Switch checked={s.teamCalendar} onChange={(teamCalendar) => set({ teamCalendar })} label="Mitarbeiter sehen, wann Kollegen weg sind" hint="Nur die Tage, nie den Grund." />
            {local.map(([key, label]) => <Checkbox key={key} checked={s.local.includes(key)} onChange={(on) => set({ local: on ? [...s.local, key] : s.local.filter((x) => x !== key) })} label={`Feiertag: ${label}`} />)}
          </div>
        </section>
        <section className="grid grid-cols-1 gap-3.5">
          <h3 className="font-semibold">Arbeitszeit</h3>
          <Fields>
            <Field label="Überstunden"><Select value={s.overtime} onChange={(overtime) => set({ overtime })} options={{ account: 'auf das Zeitkonto', pay: 'mit dem nächsten Lohn auszahlen' }} /></Field>
            <Field label="Branche mit Aufzeichnungspflicht" hint="§ 17 MiLoG. Für Minijobs gilt sie immer."><Select value={s.branch ?? ''} onChange={(b) => set({ branch: b || null })} empty="keine davon" options={branches.data ?? {}} /></Field>
          </Fields>
          <div>
            <Switch checked={s.approveTimes} onChange={(approveTimes) => set({ approveTimes })} label="Nachgetragene und geänderte Zeiten müssen genehmigt werden" />
            <Switch checked={s.autoBreak} onChange={(autoBreak) => set({ autoBreak })} label="Pause abziehen, wenn keine gestempelt wurde" hint="Mindestens die gesetzliche Pause. Nur einschalten, wenn die Pause auch gemacht wird." />
            <Switch checked={s.supplements} onChange={(supplements) => set({ supplements })} label="Zuschläge für Nacht, Sonntag und Feiertag an den Lohn geben" hint="Steuerfrei bis zu den Sätzen des § 3b EStG." />
          </div>
        </section>
        <section className="grid grid-cols-1 gap-3.5">
          <h3 className="font-semibold">Reisekosten</h3>
          <Field label="Auszahlung" hint="Über den Lohn stehen Verpflegungspauschalen auch richtig in der Lohnsteuerbescheinigung (Zeile 20)."><Select value={s.payTrips} onChange={(payTrips) => set({ payTrips })} options={{ payroll: 'mit dem nächsten Lohn', bank: 'als eigene Überweisung' }} /></Field>
        </section>
      </div>
    </Dialog>
  )
}
