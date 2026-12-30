import { useState } from 'react'
import { rvg } from '~/core/fees/rvg.ts'
import { formatEuro } from '~/core/money.ts'
import { Button, Page, Segmented, toast, Toolbar } from '../../kit/index.ts'
import { useParam } from '../practice/parts.tsx'
import { newRisk, RiskForm, RiskResult } from './RiskForm.tsx'
import { newRvg, RvgForm, RvgResult } from './RvgForm.tsx'

export default function Costs() {
  const [view, setView] = useParam('ansicht')
  const [fee, setFee] = useState(() => newRvg(null))
  const [risk, setRisk] = useState(() => newRisk(null))
  const isRisk = view === 'risiko'
  const copy = () => {
    const r = rvg(fee)
    void navigator.clipboard.writeText([`Gegenstandswert ${formatEuro(fee.value)}`, ...r.lines.filter((l) => l.amount).map((l) => `${l.label} (${l.law}): ${formatEuro(l.amount)}`), `Zusammen: ${formatEuro(r.total)}`].join('\n')).then(() => toast('Kopiert'))
  }
  return (
    <Page title="Gebühren und Risiko" hint="Zum schnellen Rechnen; in einer Akte lässt sich das Ergebnis speichern, drucken und abrechnen" actions={!isRisk && fee.value > 0 && fee.positions.length > 0 && <Button onClick={copy}>Ergebnis kopieren</Button>}>
      <Toolbar><Segmented label="Rechnung" value={isRisk ? 'risiko' : 'rvg'} onChange={(v) => setView(v === 'risiko' ? v : null)} items={[{ value: 'rvg', label: 'Gebühren nach RVG' }, { value: 'risiko', label: 'Kostenrisiko in drei Instanzen' }]} /></Toolbar>
      <div className="grid gap-4 items-start lg:grid-cols-[minmax(0,430px)_minmax(0,1fr)]">
        {isRisk ? <><RiskForm input={risk} onChange={setRisk} /><RiskResult input={risk} /></> : <><RvgForm input={fee} onChange={setFee} /><RvgResult input={fee} /></>}
      </div>
    </Page>
  )
}
