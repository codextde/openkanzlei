import { useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Dialog, Field, Form, Switch, TextInput } from '../../kit/index.ts'
import type { Overview } from './List.tsx'

export function OptionsDialog({ options, onClose }: { options: Overview['options']; onClose: () => void }) {
  const client = useClient()
  const [bzstNumber, setNumber] = useState(options.bzstNumber)
  const [rentOnly, setRentOnly] = useState(options.rentOnly)
  const save = api.withholding.saveOptions.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Einstellungen zum Steuerabzug" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="withholding-options" busy={save.isPending}>Speichern</Button></>}>
      <Form id="withholding-options" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, bzstNumber, rentOnly })}>
        <Field label="Steuernummer beim BZSt" hint="Für Anmeldungen nach § 50a EStG. Das BZSt vergibt sie auf Antrag."><TextInput value={bzstNumber} onChange={setNumber} /></Field>
        <Switch checked={rentOnly} onChange={setRentOnly} label="Nur steuerfreie Vermietung" hint="Bei Bauleistungen gilt dann die Grenze von 15.000 statt 5.000 Euro im Jahr (§ 48 Abs. 2 EStG)." />
      </Form>
    </Dialog>
  )
}
