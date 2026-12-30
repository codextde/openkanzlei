import { useState } from 'react'
import { formatDate, today, year as yearOf } from '~/core/dates.ts'
import type { State } from '~/core/tax/est.ts'
import { propertyRate } from '~/core/tax/property/municipal.ts'
import { FIRST_YEAR } from '~/core/tax/property/tables.ts'
import type { Kind } from '~/core/tax/property/types.ts'
import { api, type Out, upload } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Button, Callout, confirm, Dialog, DropZone, Field, Menu, NumberInput, Table, toast } from '../../kit/index.ts'
import { MoreHorizontal } from 'lucide-react'
import { percent } from './shared.tsx'

type Rate = Out<'propertyTax', 'municipal'>[number]
function useRates(state: State, place: string, year: number): Rate[] {
  const client = useClient()
  const { data } = api.propertyTax.municipal.use(place.trim().length > 1 ? { clientId: client.id, state, place, year } : false)
  return data ?? []
}
/** Known rates below a field for one; a click takes them over. */
function Offers({ rates, of, value, onTake }: { rates: Rate[]; of: (r: Rate) => number | null; value: number | null; onTake: (rate: number) => void }) {
  const list = rates.flatMap((r) => { const rate = of(r); return rate === null ? [] : [{ r, rate }] }).slice(0, 3)
  return <>{list.map(({ r, rate }) => (
    <span key={r.ags} className="block" title={`${r.source}, Gemeindeschlüssel ${r.ags}`}>{rate === value ? `${r.name}: ${percent(rate)}, Stand ${r.year}` : <button type="button" className="text-accent text-left" onClick={() => onTake(rate)}>{r.name}: {percent(rate)} übernehmen, Stand {r.year}</button>}</span>
  ))}</>
}
/** Lists before the reform of 2025 do not fit the new values. */
export const PropertyRateHint = ({ state, place, year, kind, value, onTake }: { state: State; place: string; year: number; kind: Kind; value: number | null; onTake: (rate: number) => void }) =>
  <Offers rates={useRates(state, place, year)} of={(r) => (r.year < FIRST_YEAR ? null : propertyRate(r, kind))} value={value} onTake={onTake} />
export const TradeRateHint = ({ state, place, value, onTake }: { state: State; place: string; value: number | null; onTake: (rate: number) => void }) =>
  <Offers rates={useRates(state, place, yearOf(today()))} of={(r) => r.trade} value={value === null ? null : value * 100} onTake={(rate) => onTake(Math.round(rate / 100))} />

/** Lists of the statistics offices, one a year, for the whole firm. */
export function MunicipalDialog({ mayWrite: mayTax, onClose }: { mayWrite: boolean; onClose: () => void }) {
  const mayWrite = useMe().siteId === null && mayTax
  const { data } = api.propertyTax.municipalYears.use({})
  const [year, setYear] = useState<number | null>(yearOf(today()))
  const [busy, setBusy] = useState(false)
  const remove = api.propertyTax.removeMunicipal.useMutation({ success: 'Liste gelöscht' })
  const read = async ([file]: File[]) => {
    if (!file || !year) return
    setBusy(true)
    const send = (more: Record<string, string> = {}) => upload<{ count: number; doubts: string[] }>('propertyTax/municipal', [file], { year: String(year), ...more })
    try {
      let { count, doubts } = await send()
      if (doubts.length) {
        const text = <>Diese Sätze liegen außerhalb von 10 bis 5.000 %:<ul className="my-2">{doubts.slice(0, 5).map((d) => <li key={d}>{d}</li>)}</ul>{doubts.length > 5 && `${(doubts.length - 5).toLocaleString('de-DE')} weitere. `}Stimmt die Datei? Sie können sie auch ohne diese Sätze einlesen.</>
        if (!(await confirm({ title: 'Stimmen diese Hebesätze?', text, action: 'Ohne sie einlesen' }))) return
        count = (await send({ without: '1' })).count
      }
      toast(`${count.toLocaleString('de-DE')} Gemeinden für ${year} eingelesen`)
    } catch (e) {
      toast((e as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title="Hebesätze der Gemeinden" hint="Eine Liste je Jahr, für alle Mandanten der Kanzlei." footer={<Button look="primary" onClick={onClose}>Fertig</Button>}>
      <div className="grid gap-4">
        <Table rows={data ?? []} rowKey={(r) => r.year} empty={<p className="text-muted py-2">Noch keine eigene Liste. Für die Gewerbesteuer kennt das Programm den Stand von 2024.</p>} columns={[
          { key: 'year', label: 'Jahr', render: (r) => String(r.year) },
          { key: 'count', label: 'Gemeinden', type: 'number' },
          { key: 'source', label: 'Datei', wide: true, render: (r) => <>{r.source}<span className="block text-sm text-muted">eingelesen am {formatDate(r.readOn)}</span></> },
          { key: 'menu', label: '', width: 48, sortable: false, render: (r) => (mayWrite ? <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[{ label: 'Löschen', danger: true, onSelect: () => void confirm({ title: `Hebesätze ${r.year} löschen?`, text: 'Übernommene Sätze bleiben bei den Grundstücken.', action: 'Löschen', danger: true }).then((ok) => ok && remove.mutate({ year: r.year })) }]} /> : null) },
        ]} />
        {mayWrite && <>
          <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-3 items-end">
            <Field label="Jahr"><NumberInput digits={0} value={year} onChange={setYear} /></Field>
            <DropZone compact multiple={false} accept=".csv,.xlsx,.txt" onFiles={(files) => void read(files)}>{busy ? 'Wird eingelesen …' : 'CSV oder Excel ablegen'}</DropZone>
          </div>
          <Callout tone="plain">Laden Sie die Tabelle „Realsteuervergleich“ mit allen Gemeinden bei <a className="text-accent" href="https://www.regionalstatistik.de/genesis/online" target="_blank" rel="noreferrer">regionalstatistik.de</a> oder die Liste Ihres Statistischen Landesamts herunter. Regionalstatistik.de erlaubt Programmen keinen Abruf. Nötig sind der Gemeindeschlüssel und die Hebesätze.</Callout>
        </>}
        {mayTax && !mayWrite && <p className="text-muted">Ändern kann die Listen, wer für alle Standorte arbeitet.</p>}
      </div>
    </Dialog>
  )
}
