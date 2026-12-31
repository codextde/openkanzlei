import { useState } from 'react'
import { FileDown, Table2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, confirm, Field, Select, Sheet } from '../../kit/index.ts'
import { FormView } from '../reliefs/shared.tsx'
import { ClaimDialog } from './Dialogs.tsx'
import { type Data, keyOf, type Relief } from './Energy.tsx'

/** One relief as the form asks for it, with what has to go along. */
export function ReliefSheet({ data, relief: r, onClose }: { data: Data; relief: Relief; onClose: () => void }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayFile = useCan('steuern:commit') && staff
  const mayWrite = useCan('steuern:write')
  const [dialog, setDialog] = useState<'filed' | 'paid' | null>(null)
  const withdraw = api.reliefs.withdrawEnergy.useMutation({ success: 'Antrag wieder offen' })
  const file = (name: string) => fileUrl(`reliefs/${client.id}/energy/${data.year}/${keyOf(r)}/${name}`)
  const undo = async () => (await confirm({ title: 'Antrag zurücknehmen?', text: 'Nur hier im Programm. Bei der Zolldirektion ändert sich nichts.', action: 'Zurücknehmen' })) && withdraw.mutate({ clientId: client.id, year: data.year, relief: r.id, part: r.part })
  const rule = data.choices[r.id]
  const fixed = data.reliefs.some((x) => x.id === r.id && x.claim)
  const savePeriod = api.reliefs.saveEnergyPeriod.useMutation({ success: 'Zeitraum gespeichert' })
  return (
    <Sheet open size="lg" onClose={onClose} title={r.title} hint={`${r.law}, ${r.part ? `${r.span} ${data.year}` : `Verbrauch ${data.year}`}`}
      footer={<>
        <Button icon={FileDown} href={file('entry-aid.pdf')}>PDF</Button><Button icon={Table2} href={file('entry-aid.csv')}>CSV</Button>
        {r.claim && mayFile && <Button onClick={() => void undo()}>Zurücknehmen</Button>}
        {r.claim ? mayWrite && <Button look={r.claim.paidOn ? 'plain' : 'primary'} onClick={() => setDialog('paid')}>{r.claim.paidOn ? 'Erstattung ändern' : 'Erstattung eintragen'}</Button> : mayFile && r.amount > 0 && <Button look="primary" onClick={() => setDialog('filed')}>Als gestellt eintragen</Button>}
      </>}>
      <div className="grid gap-5">
        {r.reason && <Callout tone="warn">{r.reason}</Callout>}
        {r.amount > 0 && !r.claim && <Callout title={r.portal}>Der Antrag muss bis {formatDate(data.due)} bei der Zolldirektion (bis 2026 Hauptzollamt) sein. Senden kann ihn das Programm nicht: Das Zoll-Portal verlangt das ELSTER-Organisationszertifikat des Unternehmens.</Callout>}
        {r.selfDeclaration && <Callout tone="warn" title="Vordruck 1139 beilegen">Zum ersten Antrag des Jahres gehört die Selbsterklärung „Staatliche Beihilfen“. Das ausgefüllte Blatt steht auf der Seite unter „Erklärungen zu Beihilfen“.</Callout>}
        {r.declareBy && <Callout tone="warn" title={`Erklärung bis ${formatDate(r.declareBy)}`}>Die Auszahlungen eines Jahres liegen über der Schwelle der EnSTransV. Das Unternehmen erklärt sie elektronisch der Zollverwaltung.</Callout>}
        <FormView sections={r.sections} />
        {rule.options.length > 0 && (
          <Field label="Zeitraum des Antrags" hint={fixed ? 'Die Wahl gilt für das ganze Jahr. Ein Antrag ist schon gestellt.' : ['Die Wahl gilt für das ganze Jahr. Alle Mengen brauchen dann einen Monat.', rule.first !== null && `Der erste Zeitraum muss mindestens ${rule.first.toLocaleString('de-DE')} € erreichen.`, rule.over !== null && `Der erste Zeitraum muss über ${rule.over} € liegen.`, rule.ownYear && 'Nur wenn das Unternehmen nach seiner Tätigkeit im laufenden Jahr eingestuft wird.', rule.consent].filter(Boolean).join(' ')}>
            <Select className="w-auto!" disabled={!mayWrite || fixed} value={r.period} onChange={(period) => savePeriod.mutate({ clientId: client.id, year: data.year, relief: r.id, period })} options={(['year', ...rule.options] as (typeof r.period)[]).map((value) => ({ value, label: data.periodNames[value] }))} />
          </Field>
        )}
      </div>
      {dialog && <ClaimDialog data={data} relief={r} paid={dialog === 'paid'} onClose={() => setDialog(null)} />}
    </Sheet>
  )
}
