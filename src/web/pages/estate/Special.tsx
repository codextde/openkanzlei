import { relations } from '~/core/advisory/giftTax.ts'
import type { Acquirer, Estate } from '~/core/tax/estate/types.ts'
import { Checkbox, Field, Fields, Select } from '../../kit/index.ts'
import { Cash } from '../advisory/shared.tsx'
import { Day, Group } from './shared.tsx'

/** §§ 6, 15 Abs. 2 and 3, 26 and 28a ErbStG for one person. */
export function SpecialFields({ e, a, onChange }: { e: Estate; a: Acquirer; onChange: (c: Partial<Acquirer>) => void }) {
  const death = e.kind === 'death'
  const after = (c: Partial<Acquirer['after']>) => onChange({ after: { ...a.after, ...c } })
  const firms = e.assets.some((x) => x.business && x.business.option !== 'none')
  return (
    <>
      <Group title="Nacherbe oder Schlusserbe, §§ 6, 15 Abs. 3 ErbStG">
        <Checkbox checked={a.after.on} onChange={(on) => after({ on })} label="Antrag: für Vermögen vom zuerst Verstorbenen zählt das Verhältnis zu ihm" />
        {a.after.on && (
          <Fields>
            <Field label="Verhältnis zum zuerst Verstorbenen" hint="Welches Vermögen von ihm stammt, kreuzen Sie unter „Vermögen“ an."><Select value={a.after.relation} onChange={(relation: Acquirer['relation']) => after({ relation })} options={relations} /></Field>
          </Fields>
        )}
        {death && (
          <Fields>
            <Cash label="Steuer, die der Vorerbe gezahlt hat" hint="nur, wenn die Nacherbfolge nicht durch seinen Tod eintritt (§ 6 Abs. 3)" value={a.after.paid} onChange={(paid) => after({ paid })} />
            {a.after.paid > 0 && <Cash label="davon Steuer auf seine eigene Bereicherung" value={a.after.kept} onChange={(kept) => after({ kept })} />}
          </Fields>
        )}
      </Group>
      <Group title="Familienstiftung, §§ 15 Abs. 2, 26 ErbStG">
        <Fields>
          <Field label="Der Erwerber ist" hint={a.foundation === 'family' ? 'Als Verhältnis oben den entferntesten Berechtigten nach der Satzung wählen.' : undefined}><Select value={a.foundation} onChange={(foundation: Acquirer['foundation']) => onChange({ foundation })} options={{ none: 'keine Familienstiftung', family: 'eine Familienstiftung, Errichtung', later: 'eine Familienstiftung, Zustiftung' }} /></Field>
        </Fields>
        {!death && a.foundation === 'none' && (
          <Fields>
            <Cash label="Vermögen einer aufgelösten Stiftung: letzte Ersatzerbschaftsteuer" hint="Teil, der auf diese Person entfällt; Schenker ist der Stifter" value={a.dissolved.tax} onChange={(tax) => onChange({ dissolved: { ...a.dissolved, tax } })} />
            {a.dissolved.tax > 0 && <Day label="Diese Steuer entstand am" hint="50 % bis zwei, 25 % bis vier Jahre danach" value={a.dissolved.date} onChange={(date) => onChange({ dissolved: { ...a.dissolved, date } })} />}
          </Fields>
        )}
      </Group>
      {firms && <NeedFields a={a} onChange={onChange} />}
    </>
  )
}

export function NeedFields({ a, onChange }: { a: Acquirer; onChange: (c: Partial<Acquirer>) => void }) {
  return (
    <Group title="Erlass nach Bedarfsprüfung, § 28a ErbStG">
      <Checkbox checked={a.need.on} onChange={(on) => onChange({ need: { ...a.need, on } })} label="Antrag statt der Abschmelzung nach § 13c, erst über 26 Mio. € begünstigtem Vermögen" />
      {a.need.on && <Fields><Cash label="Eigenes Vermögen am Stichtag, nach Schulden" hint="Verkehrswerte ohne begünstigtes Betriebsvermögen; die Hälfte ist einzusetzen" value={a.need.own} onChange={(own) => onChange({ need: { ...a.need, own } })} /></Fields>}
    </Group>
  )
}
