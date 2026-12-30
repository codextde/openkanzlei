import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { isDomestic } from '~/core/tax/estate/assess.ts'
import { nameOf } from '~/core/tax/estate/pieces.ts'
import { type Asset, type AssetKind, assetKinds, emptyAsset, type Estate } from '~/core/tax/estate/types.ts'
import { Button, Card, Checkbox, Empty, Field, Fields, Menu, Output, Select, Sheet } from '../../kit/index.ts'
import { Cash, Num } from '../advisory/shared.tsx'
import { BusinessFields } from './BusinessFields.tsx'
import { type Editing, Group, ItemRow, newId, PartsInput, personName, replaced, Share, Text } from './shared.tsx'

const details: Partial<Record<AssetKind, string>> = {
  land: 'Lage', farm: 'Lage', business: 'Finanzamt, Steuernummer', shares: 'Finanzamt, Steuernummer', securities: 'Bank, Depotnummer', bank: 'Bank, IBAN', building: 'Bausparkasse, Vertragsnummer', taxRefund: 'Finanzamt, Steuernummer', capital: 'Schuldner, Zinssatz', claim: 'Schuldner', interest: 'Schuldner',
  insurance: 'Versicherung, Nummer', annuity: 'Schuldner, Ende', household: 'Bemerkung', movables: 'Bemerkung', rights: 'Bemerkung', metals: 'Bemerkung', cash: 'Bemerkung',
}
const via = { estate: 'aus dem Nachlass', legacy: 'Vermächtnis dieses Gegenstands', contract: 'Vertrag zugunsten Dritter', other: 'Schenkung auf den Todesfall oder anderer Erwerb' } as const

export function Assets({ e, r, set, locked, open: print }: Editing) {
  const [open, setOpen] = useState<string | null>(null)
  const add = (kind: AssetKind) => {
    const id = newId()
    set({ assets: [...e.assets, emptyAsset(id, kind)] })
    setOpen(id)
  }
  const shown = e.assets.find((a) => a.id === open)
  const value = (id: string) => r.assets.find((v) => v.asset.id === id)?.value ?? 0
  const exempt = (id: string) => r.acquirers.reduce((n, a) => n + a.pieces.filter((p) => p.asset === id).reduce((m, p) => m + p.exempt, 0), 0)
  const groups = (Object.keys(assetKinds) as AssetKind[]).map((kind) => ({ kind, rows: e.assets.filter((a) => a.kind === kind) })).filter((g) => g.rows.length)
  const button = !locked && <Menu trigger={(p) => <Button {...p} size="sm" look={e.assets.length ? 'plain' : 'primary'} icon={Plus}>Vermögen</Button>} items={(Object.keys(assetKinds) as AssetKind[]).map((kind) => ({ label: assetKinds[kind], onSelect: () => add(kind) }))} />
  return (
    <Card flush title={e.kind === 'death' ? 'Was zum Erbfall gehört' : 'Was geschenkt wird'} actions={e.assets.length > 0 && <><Output size="sm" files={[{ label: 'CSV', onSelect: () => print('assets.csv') }]} />{button}</>}>
      {!e.assets.length && <Empty title="Noch kein Vermögen eingetragen" action={button}>Die Reihenfolge folgt der amtlichen Erklärung. Werte gelten am {e.kind === 'death' ? 'Todestag' : 'Tag der Ausführung'}.</Empty>}
      <ul>
        {groups.flatMap((g) => g.rows.map((a) => {
          const free = exempt(a.id)
          return <ItemRow key={a.id} title={nameOf(e, a)} onClick={() => setOpen(a.id)} value={<>{formatEuro(value(a.id))}{free > 0 && <span className="block text-sm text-good">{formatEuro(free)} frei</span>}</>}
            sub={[nameOf(e, a) === assetKinds[a.kind] ? '' : assetKinds[a.kind], a.detail, a.to.length ? `an ${a.to.map((p) => personName(e, p.who)).join(', ')}` : a.takenBy ? `übernimmt ${personName(e, a.takenBy)}` : ''].filter(Boolean).join(', ')} />
        }))}
      </ul>
      {shown && <AssetSheet key={shown.id} e={e} a={shown} value={value(shown.id)} locked={locked} set={set} onClose={() => setOpen(null)} onRemove={() => {
        setOpen(null)
        set({ assets: e.assets.filter((x) => x.id !== shown.id), debts: e.debts.map((d) => (d.asset === shown.id ? { ...d, asset: '' } : d)) })
      }} />}
    </Card>
  )
}

function AssetSheet({ e, a, value, locked, set, onRemove, onClose }: { e: Estate; a: Asset; value: number; locked: boolean; set: Editing['set']; onRemove: () => void; onClose: () => void }) {
  const change = (c: Partial<Asset>) => set({ assets: replaced(e.assets, a.id, c) })
  const death = e.kind === 'death'
  const land = a.kind === 'land' || a.kind === 'farm'
  const units = a.kind === 'land' ? e.properties : a.kind === 'farm' ? e.farms : []
  const linked = a.kind === 'land' ? a.property : a.farm
  const unit = units.find((u) => u.id === linked)
  const homeOwners = e.acquirers.filter((x) => ['spouse', 'child', 'grandchildOfDeceased'].includes(x.relation))
  return (
    <Sheet open size="lg" onClose={onClose} title={nameOf(e, a)} hint={`${assetKinds[a.kind]}, angesetzt mit ${formatEuro(value)}`} footer={<>{!locked && <Button look="quiet" icon={Trash2} onClick={onRemove}>Entfernen</Button>}<Button look="primary" onClick={onClose}>Fertig</Button></>}>
      <fieldset disabled={locked} className="grid gap-6">
        <Fields>
          <Text label="Bezeichnung" value={a.name} onChange={(name) => change({ name })} placeholder={nameOf(e, { ...a, name: '' })} />
          <Text label={details[a.kind]} value={a.detail} onChange={(detail) => change({ detail })} />
          {land && <Field label="Bewertung" hint={units.length ? undefined : 'Unter „Bewertung“ lässt sich der Wert nach dem Bewertungsgesetz ermitteln.'}><Select value={linked} onChange={(id) => change(a.kind === 'land' ? { property: id } : { farm: id })} empty="Wert selbst eintragen" options={units.map((u) => ({ value: u.id, label: u.name || 'Ohne Namen' }))} /></Field>}
          {(!land || !unit) && <Cash label={a.kind === 'annuity' ? 'Kapitalwert' : land ? 'Grundbesitzwert' : 'Wert'} hint={a.kind === 'shares' || a.kind === 'business' ? 'gemeiner Wert, ganzer Betrieb oder ganze Beteiligung' : undefined} value={a.value} onChange={(n) => change({ value: n })} />}
          <Share label={death ? 'Anteil des Verstorbenen' : 'Geschenkter Anteil'} num={a.num} den={a.den} onChange={(num, den) => change({ num, den })} />
          <Field label="Wo"><Select value={a.place} onChange={(place: Asset['place']) => change({ place })} options={{ domestic: 'Inland', eea: 'EU oder EWR', third: 'anderer Staat' }} /></Field>
        </Fields>
        {e.liability === 'limited' && (!isDomestic({ ...a, inland: false }) || a.inland) && <Checkbox checked={a.inland} onChange={(inland) => change({ inland })} label="Gehört nach § 121 BewG zum Inlandsvermögen, etwa an einen inländischen Betrieb vermietet, durch inländischen Grundbesitz gesichert, Anteil ab 10 % mit nahestehenden Personen" />}
        {e.acquirers.some((x) => x.after.on) && <Checkbox checked={a.bound} onChange={(bound) => change({ bound })} label="Stammt vom zuerst Verstorbenen (Nacherbschaft, gemeinschaftliches Testament)" />}
        {land && (
          <Group title="Wohnen">
            <Fields columns={3}>
              <Num label="Wohn- und Nutzfläche insgesamt, m²" value={a.total} onChange={(total) => change({ total })} />
              <Num label="davon Familienheim, m²" hint={death ? 'zuletzt vom Verstorbenen bewohnt' : 'von den Eheleuten bewohnt'} value={a.home.area} onChange={(area) => change({ home: { ...a.home, area } })} />
              <Num label="davon zum Wohnen vermietet, m²" hint="10 % frei (§ 13d ErbStG)" value={a.rented} onChange={(rented) => change({ rented })} />
              <Num label="Wohnanteil für eine Stundung, %" hint="§ 28 Abs. 3 ErbStG" value={a.housing} onChange={(n) => change({ housing: Math.min(100, Math.max(0, n)) })} />
            </Fields>
            {death && a.home.area > 0 && (
              <Field label="Zieht unverzüglich ein und bleibt zehn Jahre">
                <div>{homeOwners.length ? homeOwners.map((x) => <Checkbox key={x.id} checked={a.home.by.includes(x.id)} onChange={(on) => change({ home: { ...a.home, by: on ? [...a.home.by, x.id] : a.home.by.filter((y) => y !== x.id) } })} label={personName(e, x.id)} />) : <p className="text-muted">Frei ist das Familienheim nur für Ehegatten, Kinder und Enkel verstorbener Kinder.</p>}</div>
              </Field>
            )}
          </Group>
        )}
        {a.business && <BusinessFields b={a.business} company={a.kind === 'shares'} onChange={(business) => change({ business })} />}
        <Group title={death ? 'Wer es bekommt' : 'Wer es geschenkt bekommt'}>
          <PartsInput e={e} value={a.to} onChange={(to) => change({ to, via: to.length ? (a.via === 'estate' && death ? 'legacy' : a.via) : 'estate' })} none={death ? 'Alle Erben nach ihren Erbteilen.' : 'Alle Beschenkten nach ihren Anteilen.'} />
          {death && a.to.length > 0 && <Field label="Grund"><Select value={a.via} onChange={(v: Asset['via']) => change({ via: v })} options={via} /></Field>}
          {death && !a.to.length && e.acquirers.length > 1 && (land || a.business) && <Field label="Bei der Teilung des Nachlasses übernimmt es" hint="Dann gehört auch die Befreiung dieser Person, soweit sie dafür anderes Nachlassvermögen hergibt."><Select value={a.takenBy} empty="niemand allein" onChange={(takenBy) => change({ takenBy })} options={e.acquirers.filter((x) => x.num > 0).map((x) => ({ value: x.id, label: personName(e, x.id) }))} /></Field>}
        </Group>
        {!a.business && <Field label="Kulturgut, § 13 Abs. 1 Nr. 2 ErbStG"><Select value={a.heritage} onChange={(heritage) => change({ heritage: heritage as Asset['heritage'] })} options={[{ value: 0, label: 'nein' }, { value: 60, label: '60 % frei' }, { value: 85, label: '85 % frei (Grundbesitz)' }, { value: 100, label: 'ganz frei' }]} /></Field>}
      </fieldset>
    </Sheet>
  )
}
