import { useState } from 'react'
import { formatMonth } from '~/core/dates.ts'
import type { ClaimKind, ClaimNote } from '~/core/payroll/aag.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, Dialog, Field, Form, NumberInput, Select } from '../../kit/index.ts'

const causes = { illness: 'Krankheit', thirdParty: 'Schädigung durch Dritte', workAccident: 'Arbeitsunfall oder Berufskrankheit' }
const bans = { doctor: 'Ärztliches Verbot', general: 'Allgemeines Verbot', partDoctor: 'Teilweise, ärztlich', partGeneral: 'Teilweise, allgemein' }

/** What only the user knows about a refund claim: it holds for the whole illness or ban, also in the months after. */
export function ClaimForm({ who, claim, onClose }: { who: string; claim: { employeeId: number; month: string; kind: ClaimKind; start: string; note: ClaimNote; offHours?: number | null | undefined }; onClose: () => void }) {
  const client = useClient()
  const [note, setNote] = useState(claim.note)
  const save = api.payroll.saveClaimNote.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Angaben zum Erstattungsantrag" hint={who} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="claim-note" busy={save.isPending}>Speichern</Button></>}>
      <Form id="claim-note" className="flex flex-col gap-4" onSubmit={() => save.mutate({ clientId: client.id, employeeId: claim.employeeId, month: claim.month, kind: claim.kind, start: claim.start, note })}>
        {claim.kind === 'sick' ? (
          <>
            <Field label="Ursache" hint={note.cause === 'thirdParty' ? 'Mit dem Antrag tritt der Arbeitgeber seinen Anspruch gegen den Schädiger ab (§ 5 AAG).' : undefined}><Select value={note.cause} onChange={(cause) => setNote({ ...note, cause })} options={causes} /></Field>
            <Checkbox checked={note.workedFirstDay} onChange={(workedFirstDay) => setNote({ ...note, workedFirstDay })} label="Am ersten Krankheitstag noch gearbeitet, dieser Tag wird nicht erstattet" />
            {claim.offHours !== undefined && (
              <Field label={`Ausfallstunden durch Kurzarbeit an den Krankheitstagen, ${formatMonth(claim.month)}`} hint="0, wenn die Kurzarbeit nur auf andere Tage fiel">
                <NumberInput min={0} max={400} value={note.offHours?.[claim.month] ?? null} onChange={(hours) => setNote({ ...note, offHours: { ...Object.fromEntries(Object.entries(note.offHours ?? {}).filter(([m]) => m !== claim.month)), ...(hours === null ? {} : { [claim.month]: hours }) } })} />
              </Field>
            )}
          </>
        ) : <Field label="Beschäftigungsverbot"><Select value={note.ban} onChange={(ban) => setNote({ ...note, ban })} options={bans} /></Field>}
      </Form>
    </Dialog>
  )
}
