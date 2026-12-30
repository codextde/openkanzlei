import { Button, Checkbox, Dialog, Field, Kbd, Segmented, Switch } from '../../kit/index.ts'
import { type LineField, lineFields } from './EntryLine.tsx'
import type { BookingOptions } from './options.ts'

const mac = /Mac|iPhone|iPad/.test(navigator.platform)
export const alt = mac ? '⌥' : 'Alt'
const command = mac ? '⌘' : 'Strg'
const keys: [keys: string[], what: string][] = [
  [['Enter'], 'nächstes Feld, im letzten Feld buchen'],
  [['Umschalt', 'Enter'], 'ein Feld zurück'],
  [[command, 'Enter'], 'sofort buchen'],
  [['↓', '↑'], 'im Umsatz: Vorschlag wählen, mit Enter übernehmen'],
  [['Esc'], 'Zeile leeren'],
  [[alt, 'V'], 'Vorlage'],
  [[alt, 'A'], 'Betrag aufteilen'],
  [[alt, 'W'], 'Währung und weitere Angaben'],
  [[alt, 'B'], 'Beleg zuordnen'],
  [[alt, 'S'], 'zum Skonto'],
  [[alt, 'L'], 'in die Liste; dort Enter ändern, K kopieren, S stornieren, Entf löschen, Esc zurück'],
]

export function OptionsDialog({ options, onChange, onClose }: { options: BookingOptions; onChange: (change: Partial<BookingOptions>) => void; onClose: () => void }) {
  const optional: LineField[] = ['taxKey', 'doc1', 'second', 'date', 'account', 'cost1', 'cost2', 'discount']
  return (
    <Dialog open onClose={onClose} size="lg" title="Erfassung einstellen" hint="Gilt für Sie auf diesem Computer." footer={<Button onClick={onClose}>Fertig</Button>}>
      <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
        <section>
          <h3 className="font-semibold mb-2">Nach dem Buchen stehen lassen</h3>
          <Switch label="Konto" checked={options.keepAccount} onChange={(keepAccount) => onChange({ keepAccount })} />
          <Switch label="Gegenkonto und Schlüssel" checked={options.keepContra} onChange={(keepContra) => onChange({ keepContra })} />
          <Switch label="Buchungstext" checked={options.keepText} onChange={(keepText) => onChange({ keepText })} />
          <Switch label="Kostenstellen" checked={options.keepCosts} onChange={(keepCosts) => onChange({ keepCosts })} />
          <div className="my-3">
            <Field label="Belegfeld 1"><Segmented value={options.doc1} onChange={(doc1) => onChange({ doc1 })} items={[{ value: 'empty', label: 'leeren' }, { value: 'same', label: 'behalten' }, { value: 'next', label: 'Nummer +1' }]} /></Field>
          </div>
          <Switch label="Schlüssel, Text und Kostenstelle ergänzen" hint="Wie bei der letzten Buchung auf denselben beiden Konten." checked={options.autoFill} onChange={(autoFill) => onChange({ autoFill })} />
          <h3 className="font-semibold mt-5 mb-1">Enter überspringt</h3>
          <div className="grid grid-cols-2">
            {optional.map((f) => <Checkbox key={f} label={lineFields[f]} checked={options.skip.includes(f)} onChange={(on) => onChange({ skip: on ? [...options.skip, f] : options.skip.filter((s) => s !== f) })} />)}
          </div>
        </section>
        <section>
          <h3 className="font-semibold mb-2">Tasten</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            {keys.map(([combination, what]) => (
              <div key={what} className="contents">
                <dt className="flex gap-1">{combination.map((k) => <Kbd key={k}>{k}</Kbd>)}</dt>
                <dd className="text-muted">{what}</dd>
              </div>
            ))}
          </dl>
          <h3 className="font-semibold mt-5 mb-1">Umsatz eingeben</h3>
          <p className="text-muted">Hinter oder vor den Betrag kommt die Seite des Kontos: <b className="text-text">119 S</b> oder <b className="text-text">119+</b> für Soll, <b className="text-text">119 H</b> oder <b className="text-text">119-</b> für Haben. Rechnen geht auch: <b className="text-text">100+19</b>. Mit <b className="text-text">250 USD</b> buchen Sie in Fremdwährung.</p>
        </section>
      </div>
    </Dialog>
  )
}
