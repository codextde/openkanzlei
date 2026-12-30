import { useState } from 'react'
import { formatDate, year as yearOf } from '~/core/dates.ts'
import { type FarmYear, farmYears } from '~/core/industry/farming/year.ts'
import { api } from '../../../api.ts'
import { Badge, Button, Callout, Dialog, Field, Fields, Form, NumberInput, Select } from '../../../kit/index.ts'
import { useYear } from './shared.tsx'

const kinds = { full: 'Wirtschaftsjahr', short: 'Rumpfwirtschaftsjahr', rest: 'Restmonate' }

/** Shows what a new fiscal year changes before it is done. */
export function YearDialog({ onClose }: { onClose: () => void }) {
  const { clientId, year } = useYear()
  const [target, setTarget] = useState<FarmYear>(year.start.endsWith('-07-01') ? 'calendar' : 'july')
  const [startYear, setStartYear] = useState<number | null>(yearOf(year.end) + 1)
  const valid = startYear !== null && startYear >= 2000 && startYear <= 2100
  const { data } = api.industry.farmYearPlan.use(valid ? { clientId, target, startYear } : false)
  const change = api.industry.farmChangeYear.useMutation({ success: 'Wirtschaftsjahr geändert', onSuccess: onClose })
  const chosen = farmYears[target]
  return (
    <Dialog open title="Wirtschaftsjahr ändern" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="farm-year" disabled={!valid || !data || data.blocked !== null} busy={change.isPending}>Ändern</Button></>}>
      <Form id="farm-year" className="grid gap-4" onSubmit={() => valid && change.mutate({ clientId, target, startYear })}>
        <Fields>
          <Field label="Neues Wirtschaftsjahr" hint={`${chosen.who} (${chosen.law})`}><Select value={target} onChange={setTarget} options={(Object.keys(farmYears) as FarmYear[]).map((value) => ({ value, label: farmYears[value].label }))} /></Field>
          <Field label="Beginnt im Jahr"><NumberInput digits={0} value={startYear} onChange={setStartYear} /></Field>
        </Fields>
        {data?.blocked && <Callout tone="warn" title="So geht es nicht">{data.blocked}</Callout>}
        {data && data.blocked === null && (
          <div className="rounded-lg border border-line divide-y divide-line">
            {data.plan.steps.map((s) => <div key={s.start} className="flex justify-between gap-4 px-4 py-2.5"><span>{formatDate(s.start)} bis {formatDate(s.end)}</span><Badge tone={s.kind === 'full' ? 'good' : 'accent'}>{kinds[s.kind]}</Badge></div>)}
          </div>
        )}
        {data?.plan.steps.some((s) => s.kind === 'rest') && <p className="text-sm text-muted">Die Restmonate gehören steuerlich noch zum Wirtschaftsjahr davor, das sich dadurch verlängert (§ 8c Abs. 2 EStDV). Die Buchführung führt sie als eigenes kurzes Jahr, weil ein Jahr hier höchstens zwölf Monate hat.</p>}
      </Form>
    </Dialog>
  )
}
