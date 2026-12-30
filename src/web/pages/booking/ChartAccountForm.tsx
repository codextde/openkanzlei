import { useMemo, useState } from 'react'
import { api, type ApiError, type Out } from '../../api.ts'
import { Button, Combobox, confirm, Details, Dialog, Field, Fields, Form, Select, Switch, TextInput } from '../../kit/index.ts'
import type { ChartAccount } from './ChartSheet.tsx'

type Places = Out<'ledger', 'chartPlaces'>
const noTax = 'none'

/** What an account of the chart works like, and where it differs from that. */
export function ChartAccountForm({ chart, account, places, onClose }: { chart: { id: number; base: 'skr03' | 'skr04'; length: number; accounts: ChartAccount[] }; account: ChartAccount | null; places: Places; onClose: () => void }) {
  const [nr, setNr] = useState(account?.nr ?? '')
  const [name, setName] = useState(account?.name ?? '')
  const [like, setLike] = useState(account?.like ?? '')
  const [main, setMain] = useState(account?.main ?? false)
  const [props, setProps] = useState(account?.props ?? {})
  const [error, setError] = useState<ApiError | null>(null)
  const taken = !account && chart.accounts.find((a) => a.nr === nr)
  const twins = useMemo(() => (like ? chart.accounts.filter((a) => a.like === like && a.nr !== nr) : []), [chart.accounts, like, nr])
  const save = api.ledger.saveChartAccount.useMutation({ success: 'Konto gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.ledger.removeChartAccount.useMutation({ success: 'Konto gelöscht', onSuccess: onClose })
  const set = (field: 'kind' | 'hgb' | 'bwa' | 'eur', value: string) => setProps(({ [field]: _, ...rest }) => (value ? { ...rest, [field]: value } : rest) as typeof props)
  const flag = (field: 'bank' | 'cash', value: boolean) => setProps((p) => ({ ...p, [field]: value }))
  const setTax = (value: string) => setProps(({ auto: _, ...rest }) => (value ? { ...rest, auto: value === noTax ? null : value } : rest) as typeof props)
  const askRemove = async () => {
    if (await confirm({ title: `Konto ${nr} aus dem Kontenrahmen löschen?`, action: 'Löschen', danger: true })) remove.mutate({ chartId: chart.id, nr })
  }
  const pattern = like ? `Wie Konto ${like}` : 'Bitte wählen'
  return (
    <Dialog open onClose={onClose} title={account ? `Konto ${account.nr}` : 'Neues Konto'}
      footer={<>{account && <Button look="danger" className="mr-auto" onClick={() => void askRemove()}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="chart-account" busy={save.isPending} disabled={nr.length !== chart.length || name.trim().length < 2 || Boolean(taken) || (!like && !props.kind)}>Speichern</Button></>}>
      <Form id="chart-account" className="grid gap-4" onSubmit={() => (setError(null), save.mutate({ chartId: chart.id, nr, name, like: like || null, main, props }))}>
        <Fields>
          <Field label="Nummer" hint={`${chart.length} Stellen`} error={taken ? `Vergeben: ${taken.name}` : error?.field === 'nr' && error.message}><TextInput autoFocus={!account} disabled={Boolean(account)} inputMode="numeric" maxLength={chart.length} value={nr} onChange={(v) => setNr(v.replace(/\D/g, ''))} /></Field>
          <Field label="Bezeichnung"><TextInput autoFocus={Boolean(account)} maxLength={200} value={name} onChange={setName} /></Field>
          <Field label={`Arbeitet wie Konto im ${chart.base === 'skr03' ? 'SKR03' : 'SKR04'}`} className="sm:col-span-2" error={error && error.field !== 'nr' && error.message} hint="Daher kommen Steuer, Platz in Bilanz, BWA und EÜR."><Combobox value={like} onChange={setLike} options={places.like} placeholder="Nummer oder Name" /></Field>
          <Field label="Steuer automatisch" className="sm:col-span-2"><Select empty={like ? pattern : 'Keine'} value={props.auto === null ? noTax : (props.auto ?? '')} onChange={setTax} options={[...(like ? [{ value: noTax, label: 'Keine' }] : []), ...places.auto]} /></Field>
        </Fields>
        {twins.length > 0 && <Switch label={`Das Programm bucht auf dieses Konto`} hint={`Auch ${twins.slice(0, 3).map((a) => a.nr).join(', ')}${twins.length > 3 ? ' und weitere' : ''} ${twins.length === 1 ? 'arbeitet' : 'arbeiten'} wie ${like}. Eines davon nimmt die Buchungen, die das Programm selbst macht.`} checked={main} onChange={setMain} />}
        <Details label="Abweichungen" open={!like || ['kind', 'hgb', 'bwa', 'eur', 'bank', 'cash'].some((k) => k in props)}>
          <div className="grid gap-3.5 pt-2">
            <Fields>
              <Field label="Art"><Select empty={pattern} value={props.kind ?? ''} onChange={(v) => set('kind', v)} options={places.kind} /></Field>
              <Field label="Zeile der BWA"><Select empty={like ? pattern : 'Keine'} value={props.bwa ?? ''} onChange={(v) => set('bwa', v)} options={places.bwa} /></Field>
            </Fields>
            <Field label="Position in Bilanz oder GuV"><Combobox value={props.hgb ?? ''} onChange={(v) => set('hgb', v)} options={places.hgb} placeholder={like ? pattern : 'Suchen'} /></Field>
            <Field label="Zeile der Anlage EÜR"><Combobox value={props.eur ?? ''} onChange={(v) => set('eur', v)} options={places.eur} placeholder={like ? pattern : 'Suchen'} /></Field>
            <div>
              <Switch label="Bankkonto" checked={props.bank ?? account?.bank ?? false} onChange={(v) => flag('bank', v)} />
              <Switch label="Kasse" checked={props.cash ?? account?.cash ?? false} onChange={(v) => flag('cash', v)} />
            </div>
          </div>
        </Details>
      </Form>
    </Dialog>
  )
}
