import { useState } from 'react'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Callout, Card, Chart, Empty, Facts, Segmented, Spinner, Split, Table, Toolbar } from '../../kit/index.ts'
import { LinesSheet, percent } from './shared.tsx'

type Set = 'purchases' | 'sales' | 'cash' | 'all'
const texts = {
  close: 'Die Ziffern folgen der erwarteten Verteilung.',
  acceptable: 'Die Ziffern weichen etwas ab, aber im üblichen Rahmen.',
  marginal: 'Die Ziffern weichen spürbar ab. Einzelne Ziffern ansehen.',
  none: 'Die Ziffern folgen der Verteilung nicht. Feste Preise, Abos und Staffeln erklären das oft; sonst eine Stichprobe aus den auffälligen Ziffern ziehen.',
}
export function DigitsTab({ sourceId }: { sourceId?: number }) {
  const client = useClient()
  const { year } = usePeriod()
  const [set, setSet] = useState<Set>('purchases')
  const [position, setPosition] = useState<'1' | '2'>('1')
  const [digit, setDigit] = useState<number | null>(null)
  const input = { clientId: client.id, ...(sourceId ? { sourceId } : { fiscalYearId: year.id }), set, position: Number(position) as 1 | 2 }
  const { data, error } = api.audit.digits.use(input)
  const lines = api.audit.digitLines.use(digit !== null && { ...input, digit }, { keepPrevious: false })
  const share = (v: number) => percent(v / 100, 0)
  return (
    <>
      <Toolbar>
        <Segmented label="Beträge" value={set} onChange={setSet} items={[{ value: 'purchases', label: 'Aufwand' }, { value: 'sales', label: 'Erlöse' }, { value: 'cash', label: 'Kasse' }, { value: 'all', label: 'Alle' }]} />
        <Segmented label="Stelle" value={position} onChange={setPosition} items={[{ value: '1', label: 'Erste Ziffer' }, { value: '2', label: 'Zweite Ziffer' }]} />
      </Toolbar>
      {error ? <Callout tone="bad">{error.message}</Callout> : !data ? <Spinner /> : data.n === 0 ? <Card><Empty title="Keine Beträge">In dieser Auswahl gibt es keine Beträge ab 10 €.</Empty></Card> : (
        <Split side={(
          <Card title="Test">
            <div className="grid gap-3">
              {data.enough ? <Callout tone={data.fit === 'none' ? 'warn' : data.fit === 'marginal' ? 'accent' : 'good'} title={data.verdict}>{texts[data.fit]}</Callout> : <Callout title="Zu wenige Beträge">Unter {data.needed} Beträgen entstehen große Abweichungen schon durch Zufall. Das Bild hat dann keine Aussage.</Callout>}
              <Facts items={[['Beträge ab 10 €', data.n.toLocaleString('de-DE')], ['Chi²', data.chi2.toLocaleString('de-DE', { maximumFractionDigits: 1 })], ['Grenze bei 5 % Irrtum', data.limit.toLocaleString('de-DE')], ['Mittlere Abweichung', data.mad.toLocaleString('de-DE', { minimumFractionDigits: 4, maximumFractionDigits: 4 })]]} />
              <p className="text-sm text-muted">Beträge, die frei entstehen, beginnen nach dem Gesetz von Benford öfter mit kleinen Ziffern: 30 % mit einer 1, nur 5 % mit einer 9. Chi² schlägt bei sehr vielen Beträgen schnell an, deshalb zählt vor allem die mittlere Abweichung. Lohn, Abschreibung und Zahlungen bleiben außen vor.</p>
            </div>
          </Card>
        )}>
          <Card title="Gebucht und erwartet"><Chart labels={data.rows.map((r) => String(r.digit))} series={[{ label: 'Gebucht', values: data.rows.map((r) => r.actual * 10_000) }, { label: 'Erwartet', values: data.rows.map((r) => r.expected * 10_000) }]} format={share} /></Card>
          <Card flush>
            <Table rows={data.rows} rowKey={(r) => r.digit} onRow={(r) => r.count > 0 && setDigit(r.digit)} columns={[
              { key: 'digit', label: 'Ziffer', width: 70 },
              { key: 'count', label: 'Anzahl', type: 'number' },
              { key: 'actual', label: 'Anteil', type: 'number', render: (r) => percent(r.actual * 100) },
              { key: 'expected', label: 'Erwartet', type: 'number', render: (r) => percent(r.expected * 100) },
              { key: 'z', label: 'z-Wert', type: 'number', wide: true, render: (r) => <span className={data.enough && r.z > 2.576 ? 'text-warn font-medium' : ''}>{r.z.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> },
            ]} />
          </Card>
          <p className="text-sm text-muted">Ein z-Wert über 2,58 kommt durch Zufall nur einmal in hundert Fällen vor. Ein Klick auf die Zeile zeigt die Buchungen.</p>
        </Split>
      )}
      {digit !== null && <LinesSheet title={`${position === '1' ? 'Erste' : 'Zweite'} Ziffer ${digit}`} hint={lines.data ? `${lines.data.length.toLocaleString('de-DE')} Buchungen` : undefined} rows={lines.data} foreign={sourceId !== undefined} onClose={() => setDigit(null)} />}
    </>
  )
}
