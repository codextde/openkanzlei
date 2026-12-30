import { type ReactNode, useState } from 'react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { maternity, miscarriage, parentalLeave } from '~/core/hr/maternity.ts'
import { sickCauses } from '~/core/payroll/kinds.ts'
import { api, type ApiError } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Checkbox, DateInput, Dialog, Field, Fields, Form, NumberInput, Select, TextInput } from '../../kit/index.ts'
import { type Absence, daysText, type LeaveKind, StaffSelect } from './parts.tsx'

export const kindLabels: Record<LeaveKind, string> = {
  vacation: 'Urlaub', sick: 'Krank', childSick: 'Kind krank', flex: 'Überstunden abbauen', special: 'Sonderurlaub', training: 'Fortbildung', unpaid: 'Unbezahlter Urlaub', maternity: 'Mutterschutz', ban: 'Beschäftigungsverbot', parental: 'Elternzeit', care: 'Pflegezeit',
  careShort: 'Kurze Pflege mit Pflegeunterstützungsgeld', escort: 'Begleitung im Krankenhaus', sickEnded: 'Krankengeld ausgelaufen', jobless: 'Arbeitslosengeld nach dem Krankengeld', released: 'Unwiderruflich freigestellt', strike: 'Streik oder Aussperrung', quarantine: 'Quarantäne', workBan: 'Tätigkeitsverbot (Infektionsschutz)', military: 'Wehrdienst oder Reservedienst', unexcused: 'Unentschuldigt',
}
/** What an entry does to pay and insurance, where the name alone does not say it. */
const effects: Partial<Record<LeaveKind, string>> = {
  ban: 'Der Lohn läuft weiter, die Krankenkasse erstattet ihn aus der Umlage U2. Ein höherer Durchschnitt der drei Monate vor der Schwangerschaft kommt als Lohnart 1083 dazu.',
  care: 'Kein Lohn, die Versicherung endet am Tag davor. Kurze Pflege ohne Pflegeunterstützungsgeld tragen Sie als unbezahlten Urlaub ein.',
  careShort: 'Die Pflegekasse zahlt, für diese Tage fallen keine Beiträge an.',
  escort: 'Die Krankenkasse zahlt, für diese Tage fallen keine Beiträge an.',
  sickEnded: 'Kein Lohn und kein Krankengeld: Die Versicherung läuft noch einen Monat weiter.',
  jobless: 'Die Agentur für Arbeit zahlt, obwohl das Arbeitsverhältnis weiter besteht. Die Versicherung hier endet am Tag davor.',
  released: 'Der Lohn läuft weiter, zur Unfallversicherung zählt er nicht mehr.',
  quarantine: 'Die Firma zahlt sechs Wochen lang das Netto und alle Beiträge weiter und holt beides bei der Behörde zurück (§ 56 IfSG). Zahlt sie den Lohn aus anderem Grund weiter, etwa nach § 616 BGB, wählen Sie „Sonderurlaub“.',
  workBan: 'Die Firma zahlt sechs Wochen lang das Netto und die Rentenversicherung weiter und holt beides bei der Behörde zurück (§§ 56, 57 IfSG). Kranken-, Pflege- und Arbeitslosenversicherung laufen für diese Tage nicht, die Meldungen dazu entstehen von selbst.',
  strike: 'Kein Lohn, die Versicherung läuft einen Monat weiter, die Krankenversicherung bis zum Ende. Das gilt nur für einen rechtmäßigen Streik, sonst wählen Sie „Unentschuldigt“.',
  military: 'Der Bund zahlt, für diese Tage fallen keine Beiträge an.',
  unpaid: 'Kein Lohn, die Versicherung läuft einen Monat weiter.',
  flex: 'Der Lohn läuft weiter. Nach drei Monaten am Stück endet die Versicherung.',
}
export const certificates = { none: 'liegt nicht vor', asked: 'angefordert', received: 'liegt vor' } as const

type Data = Absence['data']
const toErrors = (e: ApiError) => ({ [e.field ?? 'form']: e.message })

/** Enters time off that is certain, or changes an entry. */
export function AbsenceDialog({ entry, employeeId: given, start: givenStart, onClose }: { entry?: Absence; employeeId?: number; start?: string; onClose: () => void }) {
  const client = useClient()
  const [employeeId, setEmployee] = useState<number | null>(entry?.employeeId ?? given ?? null)
  const [kind, setKind] = useState<LeaveKind>(entry?.kind ?? 'vacation')
  const [start, setStart] = useState<string | null>(entry?.start ?? givenStart ?? null)
  const [end, setEnd] = useState<string | null>(entry?.end ?? givenStart ?? null)
  const [half, setHalf] = useState({ start: entry?.halfStart ?? false, end: entry?.halfEnd ?? false })
  const [note, setNote] = useState(entry?.note ?? '')
  const [illness, setIllness] = useState(entry?.illness ?? '')
  const [certificate, setCertificate] = useState(entry?.certificate ?? 'none')
  const [data, setData] = useState<Data>(entry?.data ?? {})
  const [loss, setLoss] = useState<{ date: string | null; week: number | null } | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const set = (patch: Data) => setData({ ...data, ...patch })

  const born = kind === 'maternity' && !loss && data.expected ? maternity({ expected: data.expected, born: data.born, twelveWeeks: data.twelveWeeks }) : null
  const lost = loss?.date && loss.week ? miscarriage(loss.date, loss.week) : null
  const span = born ?? lost
  const from = kind === 'maternity' ? (span?.from ?? null) : start
  const to = kind === 'maternity' ? (span?.to ?? null) : (end ?? start)
  const parental = kind === 'parental' && data.childBorn && from && to ? parentalLeave(data.childBorn, from, to, data.asked ?? today()) : null
  const preview = api.hr.absenceDays.use(employeeId && from && to ? { clientId: client.id, employeeId, kind, start: from, end: to, halfStart: half.start, halfEnd: half.end } : false)

  const options = { onSuccess: onClose, onError: (e: ApiError) => (setErrors(toErrors(e)), true) }
  const add = api.hr.addAbsence.useMutation({ success: 'Eingetragen', ...options })
  const change = api.hr.changeAbsence.useMutation({ success: 'Gespeichert', ...options })
  const save = () => {
    if (!employeeId || !from || !to) return
    setErrors({})
    const common = { clientId: client.id, start: from, end: to, halfStart: half.start, halfEnd: half.end, note: note || null, illness: kind === 'sick' ? illness || null : null, certificate, data }
    if (entry) change.mutate({ ...common, id: entry.id })
    else add.mutate({ ...common, employeeId, kind })
  }
  const dates = (labels: [string, string] = ['Von', 'Bis'], hint?: ReactNode) => (
    <Fields>
      <Field label={labels[0]} error={errors.start}><DateInput value={start} onChange={(d) => (setStart(d), (!end || (d && d > end)) && setEnd(d))} /></Field>
      <Field label={labels[1]} error={errors.end} hint={hint}><DateInput value={end} reference={start ?? today()} onChange={setEnd} /></Field>
    </Fields>
  )
  return (
    <Dialog open title={entry ? `${kindLabels[kind]} ändern` : 'Abwesenheit eintragen'} onClose={onClose}
      footer={<>
        <span className="flex-1 text-muted">{preview.data && `${daysText(preview.data.days)}${preview.data.rest !== null ? `, danach ${daysText(preview.data.rest)} Urlaub übrig` : ''}`}</span>
        <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="absence" busy={add.isPending || change.isPending} disabled={!employeeId || !from || !to}>Speichern</Button>
      </>}>
      <Form id="absence" onSubmit={save} className="grid grid-cols-1 gap-3.5">
        <Fields>
          <Field label="Mitarbeiter"><StaffSelect autoFocus={!entry && !given} disabled={Boolean(entry)} value={employeeId} onChange={setEmployee} /></Field>
          <Field label="Art"><Select value={kind} disabled={Boolean(entry)} onChange={setKind} options={kindLabels} /></Field>
        </Fields>

        {kind === 'maternity' ? (
          loss ? (
            <Fields>
              <Field label="Tag der Fehlgeburt"><DateInput value={loss.date} onChange={(date) => setLoss({ ...loss, date })} /></Field>
              <Field label="Schwangerschaftswoche" hint="Schutzfrist ab der 13. Woche (§ 3 Abs. 5 MuSchG)"><NumberInput digits={0} value={loss.week} onChange={(week) => setLoss({ ...loss, week })} /></Field>
            </Fields>
          ) : (
            <>
              <Fields>
                <Field label="Voraussichtlicher Geburtstermin"><DateInput value={data.expected} onChange={(d) => set({ expected: d ?? undefined })} /></Field>
                <Field label="Tatsächliche Geburt" hint="Nach der Geburt nachtragen"><DateInput value={data.born} onChange={(d) => set({ born: d })} /></Field>
              </Fields>
              <Checkbox checked={data.twelveWeeks ?? false} onChange={(v) => set({ twelveWeeks: v })} label="Zwölf Wochen nach der Geburt (Frühgeburt, Mehrlinge, Behinderung des Kindes)" />
            </>
          )
        ) : dates()}
        {kind === 'maternity' && !entry && <Checkbox checked={loss !== null} onChange={(v) => setLoss(v ? { date: null, week: null } : null)} label="Fehlgeburt" />}
        {span && <Callout tone="accent" title={`Schutzfrist ${formatDate(span.from)} bis ${formatDate(span.to)}`}>Kündigungsschutz bis {formatDate(span.dismissalUntil)}. {span.addedDays > 0 && `${span.addedDays} Tage kommen wegen der früheren Geburt dazu.`}</Callout>}
        {loss?.week && loss.date && !lost ? <Callout tone="warn">Vor der 13. Woche gibt es keine Schutzfrist. Eine Krankschreibung ist möglich.</Callout> : null}

        {(kind === 'vacation' || kind === 'flex' || kind === 'special' || kind === 'unpaid' || kind === 'training') && start && (
          <div className="flex flex-wrap gap-x-6">
            <Checkbox checked={half.start} onChange={(v) => setHalf({ ...half, start: v })} label={start === (end ?? start) ? 'Nur ein halber Tag' : 'Erster Tag halb'} />
            {end && end !== start && <Checkbox checked={half.end} onChange={(v) => setHalf({ ...half, end: v })} label="Letzter Tag halb" />}
          </div>
        )}
        {effects[kind] && <p className="text-sm text-muted">{effects[kind]}</p>}
        {kind === 'sick' && (
          <Fields>
            <Field label="Ursache" hint="Sie entscheidet, wer nach sechs Wochen zahlt."><Select value={data.cause ?? 'illness'} onChange={(cause) => set({ cause })} options={sickCauses} /></Field>
            <Field label="Krankschreibung (eAU)" hint="Der Abruf bei der Krankenkasse steht unter Lohn, Meldungen, Dateien bereit, senden kann ihn OpenKanzlei ohne Zulassung der ITSG aber nicht. Bitte im SV-Meldeportal abrufen und das Ergebnis hier eintragen."><Select value={certificate} onChange={setCertificate} options={certificates} /></Field>
            {certificate === 'received' && <Field label="Krankschreibung gilt bis" hint="Leer: bis zum Ende. Dauert die Krankheit länger, wird vom Tag danach an neu abgerufen."><DateInput value={data.certifiedUntil} reference={start ?? today()} onChange={(d) => set({ certifiedUntil: d })} /></Field>}
            <Field label="Krankheit (freiwillig)" hint="Gleiche Bezeichnung heißt gleiche Krankheit: Dann zählen die sechs Wochen zusammen."><TextInput value={illness} onChange={setIllness} placeholder="Rücken" /></Field>
            <Field label="Lohn bei Krankheit" error={errors['data.pay']}><Select value={data.pay ?? 'law'} onChange={(pay) => set({ pay })} options={{ law: 'sechs Wochen nach dem Gesetz', until: 'anders, bis zu einem Tag', none: 'keiner, von Anfang an Krankengeld' }} /></Field>
            {data.pay === 'until' && <Field label="Lohn gezahlt bis" error={errors['data.paidUntil']} hint="Etwa bei längerer Zahlung nach Vertrag oder Tarif, oder wenn die sechs Wochen schon verbraucht sind. Die Umlage erstattet höchstens, was das Gesetz verlangt."><DateInput value={data.paidUntil} reference={start ?? today()} onChange={(d) => set({ paidUntil: d ?? undefined })} /></Field>}
          </Fields>
        )}
        {kind === 'sick' && <Checkbox checked={data.reported !== false} onChange={(reported) => set({ reported })} label="Hat sich beim Arbeitgeber krankgemeldet. Ohne das darf die Krankenkasse nicht gefragt werden (§ 5 EFZG)" />}
        {kind === 'childSick' && (
          <>
            <Fields>
              <Field label="Kind"><TextInput value={data.child} onChange={(child) => set({ child })} placeholder="Vorname" /></Field>
              <Field label="Bescheinigung des Arztes"><Select value={certificate} onChange={setCertificate} options={certificates} /></Field>
              <Field label="Lohn an diesen Tagen" hint="Zahlt die Firma nach § 616 BGB, bekommt die Krankenkasse trotzdem eine Bescheinigung."><Select value={data.pay === 'until' ? 'until' : 'none'} onChange={(pay) => set({ pay, paidUntil: pay === 'until' ? (data.paidUntil ?? end ?? undefined) : undefined })} options={{ none: 'keiner, Kinderkrankengeld', until: 'die Firma zahlt weiter' }} /></Field>
              {data.pay === 'until' && <Field label="Lohn gezahlt bis" error={errors['data.paidUntil']}><DateInput value={data.paidUntil} reference={start ?? today()} onChange={(d) => set({ paidUntil: d ?? undefined })} /></Field>}
            </Fields>
            <Checkbox checked={data.cause === 'accident'} onChange={(hurt) => set({ cause: hurt ? 'accident' : undefined })} label="Unfall in Kita oder Schule oder auf dem Weg dorthin (Kinderverletztengeld)" />
            <Checkbox checked={data.alone ?? false} onChange={(alone) => set({ alone })} label="Alleinerziehend (doppelte Tage nach § 45 SGB V)" />
          </>
        )}
        {kind === 'special' && <Field label="Anlass"><TextInput value={data.occasion} onChange={(occasion) => set({ occasion })} placeholder="Hochzeit, Umzug, Todesfall" /></Field>}
        {kind === 'parental' && (
          <>
            <Fields>
              <Field label="Geburtstag des Kindes"><DateInput value={data.childBorn} onChange={(d) => set({ childBorn: d ?? undefined })} /></Field>
              <Field label="Antrag eingegangen am"><DateInput value={data.asked} onChange={(d) => set({ asked: d ?? undefined })} /></Field>
            </Fields>
            <Checkbox checked={data.cut !== false} onChange={(cut) => set({ cut })} label="Urlaub für volle Monate um ein Zwölftel kürzen (§ 17 BEEG)" />
            <Checkbox checked={data.partTime ?? false} onChange={(partTime) => set({ partTime })} label="Arbeitet in Teilzeit weiter (Stunden und Gehalt beim Mitarbeiter ab diesem Tag ändern)" />
            {parental && <Callout tone={parental.problems.length ? 'warn' : 'accent'} title={`Antrag spätestens am ${formatDate(parental.askBy)}`}>{parental.problems.join(' ') || `Frist von ${parental.weeks} Wochen eingehalten. Ab der Anmeldung gilt Kündigungsschutz (§ 18 BEEG).`}</Callout>}
          </>
        )}
        <Field label="Notiz (freiwillig)"><TextInput value={note} onChange={setNote} /></Field>
        {kind === 'sick' && start && start < addDays(today(), -42) && <p className="text-sm text-muted">Liegt der Zeitraum in einem abgerechneten Monat, rechnet der nächste Lohnlauf ihn nach.</p>}
        {errors.form && <Callout tone="bad">{errors.form}</Callout>}
      </Form>
    </Dialog>
  )
}
