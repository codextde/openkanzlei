import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { feeTaxes } from '~/core/industry/retail/feeTax.ts'
import type { RetailRole } from '~/core/industry/retail/proposal.ts'
import { type Platform, rowTypes } from '~/core/industry/retail/types.ts'
import { api } from '../../../api.ts'
import { useClient } from '../../../context.tsx'
import { AccountInput, Button, Details, Dialog, Field, Fields, Form, Select, TextInput } from '../../../kit/index.ts'
import type { Shop } from './shared.tsx'

const list = (text: string) => text.split(/[\s,;]+/).filter(Boolean)

/** Accounts and tax of the settlements, or the goods groups; both are the same settings. */
export function SettingsDialog({ shop, part, onClose }: { shop: Shop; part: 'accounts' | 'groups'; onClose: () => void }) {
  const client = useClient()
  const [s, setS] = useState(shop.settings)
  const [groups, setGroups] = useState(shop.settings.groups.map((g) => ({ ...g, revenue: g.revenue.join(', '), goods: g.goods.join(', ') })))
  const save = api.industry.retailSaveSettings.useMutation({ success: 'Einstellungen gespeichert', onSuccess: onClose })
  const set = (change: Partial<typeof s>) => setS({ ...s, ...change })
  const setGroup = (id: string, change: Partial<(typeof groups)[number]>) => setGroups(groups.map((g) => (g.id === id ? { ...g, ...change } : g)))
  const addGroup = () => {
    let n = groups.length + 1
    while (groups.some((g) => g.id === `w${n}`)) n++
    setGroups([...groups, { id: `w${n}`, name: '', revenue: '', goods: '', stock: null, category: null }])
  }
  const submit = () => save.mutate({ clientId: client.id, settings: { ...s, groups: groups.map((g) => ({ ...g, revenue: list(g.revenue), goods: list(g.goods) })) } })
  return (
    <Dialog open size="lg" title={part === 'groups' ? 'Warengruppen' : 'Einstellungen für Abrechnungen'} hint={part === 'groups' ? 'Jede Gruppe vergleicht ihre Erlöskonten mit ihren Einkaufskonten.' : undefined} onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="retail-settings" busy={save.isPending}>Speichern</Button></>}>
      <Form id="retail-settings" onSubmit={submit} className="grid gap-5">
        {part === 'accounts' ? (
          <>
            <Fields>
              <Field label="Steuersatz für Verkäufe im Inland" hint="Wenn die Datei keinen nennt"><Select value={s.rate} onChange={(rate) => set({ rate })} options={[{ value: 19 as const, label: '19 %' }, { value: 7 as const, label: '7 %' }]} /></Field>
              <Field label="Verkäufe an Verbraucher in anderen EU-Ländern" hint={shop.waiver ? `${shop.waiver.until ? `Vom ${formatDate(shop.waiver.from)} bis ${formatDate(shop.waiver.until)}` : `Ab ${formatDate(shop.waiver.from)}`} immer die Steuer des Ziellandes: angemeldet zum One-Stop-Shop (§ 3f UStG)` : 'Bis 10.000 € netto im Jahr gilt deutsche Steuer, wenn nicht darauf verzichtet wurde (§ 3f UStG)'}>
                <Select value={s.oss === null ? '' : s.oss ? 'oss' : 'de'} empty="Noch nicht festgelegt" onChange={(v) => set({ oss: v === 'oss' ? true : v === 'de' ? false : null })} options={{ oss: 'Steuer des Ziellandes (OSS)', de: 'Deutsche Steuer' }} />
              </Field>
              <Field label="Auszahlungen warten auf"><AccountInput only="ledger" value={s.transit} onChange={(transit) => set({ transit })} /></Field>
            </Fields>
            <Details label="Umsatzsteuer auf Gebühren">
              <div className="grid gap-3">
                <p className="text-muted">Beim ersten Einlesen fragt die Abrechnung, welche Rechnung der Marktplatz geschickt hat. Das ist üblich:</p>
                {shop.feeFacts.map((f) => <p key={`${f.platform}${f.kinds.join()}`}><strong>{f.name ?? shop.platforms[f.platform as Platform]}</strong>: {f.text} <span className="text-sm text-muted">Quelle: {f.source}</span></p>)}
                {s.feeRules.length > 0 && <p className="font-medium">Ihre Angaben</p>}
                {[...s.feeRules].sort((a, b) => a.platform.localeCompare(b.platform) || b.from.localeCompare(a.from)).map((r) => (
                  <p key={`${r.platform}${r.kind}${r.from}`} className="flex items-center justify-between gap-3">
                    <span>{shop.platforms[r.platform]}, {rowTypes[r.kind]} ab {formatDate(r.from)}: {feeTaxes[r.tax]}</span>
                    <Button size="sm" look="quiet" icon={Trash2} aria-label="Angabe entfernen" onClick={() => set({ feeRules: s.feeRules.filter((x) => x !== r) })} />
                  </p>
                ))}
              </div>
            </Details>
            <Details label="Konten ändern">
              <Fields>
                {(Object.keys(shop.platforms) as Platform[]).map((p) => <Field key={p} label={`Verrechnung ${shop.platforms[p]}`}><AccountInput only="ledger" value={s.clearing[p]} onChange={(nr) => set({ clearing: { ...s.clearing, [p]: nr } })} /></Field>)}
                {(Object.keys(shop.roles) as RetailRole[]).filter((r) => (r === 'small') === (client.vatMethod === 'none') || !['small', 'sale7', 'sale19', 'oss'].includes(r)).map((r) => (
                  <Field key={r} label={shop.roles[r]}><AccountInput only="ledger" placeholder="Jedes Mal wählen" value={s.accounts[r]} onChange={(nr) => set({ accounts: { ...s.accounts, [r]: nr || null } })} /></Field>
                ))}
              </Fields>
            </Details>
          </>
        ) : (
          <>
            {groups.map((g) => (
              <section key={g.id} className="grid gap-3 border-b border-line pb-5 last:border-0 last:pb-0">
                <div className="flex items-end gap-2">
                  <Field label="Name" className="flex-1"><TextInput value={g.name} maxLength={60} onChange={(name) => setGroup(g.id, { name })} /></Field>
                  {groups.length > 1 && <Button look="quiet" icon={Trash2} aria-label={`Warengruppe ${g.name} entfernen`} onClick={() => setGroups(groups.filter((x) => x.id !== g.id))} />}
                </div>
                <Fields>
                  <Field label="Erlöskonten" hint="Mehrere mit Komma"><TextInput value={g.revenue} onChange={(revenue) => setGroup(g.id, { revenue })} /></Field>
                  <Field label="Einkaufskonten" hint="Mehrere mit Komma"><TextInput value={g.goods} onChange={(goods) => setGroup(g.id, { goods })} /></Field>
                  <Field label="Bestandskonto" hint="Liefert den Anfangsbestand des Jahres"><AccountInput only="ledger" placeholder="Keines" value={g.stock} onChange={(stock) => setGroup(g.id, { stock: stock || null })} /></Field>
                  {shop.categories.length > 0 && <Field label="Bestand aus der Lagerverwaltung" hint="Kategorie der Artikel"><Select value={g.category ?? ''} empty="Selbst eintragen" onChange={(category) => setGroup(g.id, { category: category || null })} options={shop.categories.map((c) => ({ value: c, label: c }))} /></Field>}
                </Fields>
              </section>
            ))}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <Button icon={Plus} onClick={addGroup}>Warengruppe</Button>
              <Field label="Gewerbeklasse der Richtsatzsammlung" hint="Für den Vergleich des Aufschlags" className="w-full max-w-96"><Select value={s.trade ?? ''} empty="Kein Vergleich" onChange={(v) => set({ trade: v || null })} options={shop.trades.map((t) => ({ value: t, label: t }))} /></Field>
            </div>
          </>
        )}
      </Form>
    </Dialog>
  )
}
