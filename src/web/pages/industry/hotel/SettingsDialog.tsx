import { useState } from 'react'
import { ownTrades } from '~/core/industry/hotel/meals.ts'
import type { Role } from '~/core/industry/hotel/roles.ts'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { AccountInput, Button, Details, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, TextInput } from '../../../kit/index.ts'
import type { Settings } from './shared.tsx'

const list = (text: string) => text.split(/[\s,;]+/).filter(Boolean)
const lodgingRoles: Role[] = ['lodging', 'service']

export function SettingsDialog({ data, onClose }: { data: Settings; onClose: () => void }) {
  const client = useClient()
  const [s, setS] = useState(data.settings)
  const [accounts, setAccounts] = useState(data.accounts)
  const [goods, setGoods] = useState({ food: data.goods.food.join(', '), drinks: data.goods.drinks.join(', ') })
  const save = api.industry.hotelSaveSettings.useMutation({ success: 'Einstellungen gespeichert', onSuccess: onClose })
  const set = (change: Partial<typeof s>) => setS({ ...s, ...change })
  const hotel = s.scope === 'hotel'
  const submit = () => {
    const same = (Object.keys(accounts) as Role[]).every((r) => accounts[r] === data.accounts[r])
    const sameGoods = goods.food === data.goods.food.join(', ') && goods.drinks === data.goods.drinks.join(', ')
    save.mutate({ clientId: client.id, settings: { ...s, cityTax: hotel ? s.cityTax : { ...s.cityTax, mode: 'none' }, accounts: same ? s.accounts : accounts, goods: sameGoods ? s.goods : { food: list(goods.food), drinks: list(goods.drinks) } } })
  }
  return (
    <Dialog open size="lg" title="Einstellungen für den Betrieb" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="hotel-settings" busy={save.isPending}>Speichern</Button></>}>
      <Form id="hotel-settings" onSubmit={submit} className="grid gap-5">
        <div><Segmented label="Betrieb" value={s.scope} onChange={(scope) => set({ scope })} items={[{ value: 'hotel', label: 'Mit Übernachtungen' }, { value: 'restaurant', label: 'Nur Speisen und Getränke' }]} /></div>
        <Fields>
          <Field label="Gewerbeklasse der Richtsatzsammlung" hint="Für den Vergleich des Aufschlags">
            <Select value={s.trade ?? ''} empty="Kein Vergleich" onChange={(v) => set({ trade: v || null })} options={data.trades.map((t) => ({ value: t, label: t }))} />
          </Field>
          <Field label="Pauschbeträge für den Eigenverbrauch"><Select value={s.own} onChange={(own) => set({ own })} options={ownTrades} /></Field>
          <Field label="Sitzplätze"><NumberInput digits={0} value={s.seats} onChange={(n) => set({ seats: n ?? 0 })} /></Field>
          {hotel && <Field label="Zimmer"><NumberInput digits={0} value={s.rooms} onChange={(n) => set({ rooms: n ?? 0 })} /></Field>}
        </Fields>
        {hotel && (
          <Fields columns={3}>
            <Field label="Kurtaxe, Bettensteuer" hint={s.cityTax.mode === 'guest' ? 'Durchlaufender Posten ohne Umsatzsteuer' : s.cityTax.mode === 'house' ? 'Teil des Zimmerpreises und Kosten des Hauses' : undefined}>
              <Select value={s.cityTax.mode} onChange={(mode) => set({ cityTax: { ...s.cityTax, mode } })} options={{ none: 'Keine', guest: 'Der Gast schuldet sie', house: 'Das Haus schuldet sie' }} />
            </Field>
            {s.cityTax.mode !== 'none' && <Field label="Name"><TextInput value={s.cityTax.name} maxLength={40} onChange={(name) => set({ cityTax: { ...s.cityTax, name } })} /></Field>}
            {s.cityTax.mode !== 'none' && <Field label="Je Person und Nacht"><MoneyInput value={s.cityTax.perNight} onChange={(n) => set({ cityTax: { ...s.cityTax, perNight: n ?? 0 } })} /></Field>}
          </Fields>
        )}
        <Details label="Konten ändern">
          <Fields>
            {(Object.keys(data.roles) as Role[]).filter((r) => hotel || !lodgingRoles.includes(r)).map((r) => (
              <Field key={r} label={data.roles[r]}><AccountInput only="ledger" value={accounts[r]} onChange={(nr) => setAccounts({ ...accounts, [r]: nr })} /></Field>
            ))}
            <Field label="Wareneinkauf Küche" hint="Mehrere Konten mit Komma"><TextInput value={goods.food} onChange={(food) => setGoods({ ...goods, food })} /></Field>
            <Field label="Wareneinkauf Getränke" hint="Mehrere Konten mit Komma"><TextInput value={goods.drinks} onChange={(drinks) => setGoods({ ...goods, drinks })} /></Field>
          </Fields>
        </Details>
      </Form>
    </Dialog>
  )
}
