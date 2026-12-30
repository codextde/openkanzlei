import { ChevronLeft } from 'lucide-react'
import { type ComponentType, lazy } from 'react'
import { useParams } from 'wouter'
import { today, year as yearOf } from '~/core/dates.ts'
import { Button, Empty, Page, Select } from '../../kit/index.ts'
import { useParam } from '../taxes/shared.tsx'
import { useMayWrite, type View } from './shared.tsx'

const kinds: Record<string, { title: string; hint: string; view: ComponentType<View>; yearless?: boolean }> = {
  laenderbericht: { title: 'Länderbezogener Bericht', hint: '§ 138a AO, abzugeben beim BZSt', view: lazy(() => import('./Cbcr.tsx')) },
  gestaltung: { title: 'Steuergestaltungen', hint: '§§ 138d bis 138k AO, abzugeben beim BZSt', view: lazy(() => import('./Dac6.tsx')), yearless: true },
  transaktionsmatrix: { title: 'Transaktionsmatrix', hint: '§ 90 Abs. 3 AO, vorzulegen in der Außenprüfung', view: lazy(() => import('./Matrix.tsx')) },
  mindeststeuer: { title: 'Mindeststeuer', hint: 'Berechnung, Mindeststeuer-Bericht und Gruppenträgermeldung nach dem MinStG', view: lazy(() => import('./MinimumTax.tsx')) },
  plattform: { title: 'Meldung der Anbieter', hint: '§§ 13, 14 PStTG, abzugeben beim BZSt bis zum 31. Januar des Folgejahres', view: lazy(() => import('./Platform.tsx')) },
  ausland: { title: 'Mitteilung über das Ausland', hint: '§ 138 Abs. 2 AO, geht mit der Steuererklärung an das Finanzamt', view: lazy(() => import('./ForeignHoldings.tsx')) },
  berechtigte: { title: 'Wirtschaftlich Berechtigte', hint: '§§ 19, 20 GwG, einzutragen im Transparenzregister', view: lazy(() => import('./Owners.tsx')), yearless: true },
  intrastat: { title: 'Intrastat', hint: 'Warenverkehr mit EU-Staaten, abzugeben beim Statistischen Bundesamt', view: lazy(() => import('./Intrastat.tsx')), yearless: true },
  verpackung: { title: 'Mengenregister Verpackungen', hint: 'Für die Datenmeldung an LUCID', view: lazy(() => import('./Quantities.tsx').then((m) => ({ default: m.Packaging }))) },
  kunststoff: { title: 'Mengenregister Einwegkunststoff', hint: 'Für die Meldung an das Umweltbundesamt', view: lazy(() => import('./Quantities.tsx').then((m) => ({ default: m.Plastic }))) },
}

export default function ReportPage() {
  const { kind } = useParams<{ kind: string }>()
  const mayWrite = useMayWrite()
  const now = yearOf(today())
  const [param, setParam] = useParam<string>('jahr', '')
  const year = /^20\d\d$/.test(param) && Number(param) >= 2023 && Number(param) <= now + 1 ? Number(param) : now
  const back = `/weitere-steuern?ansicht=meldepflichten${param ? `&jahr=${year}` : ''}`
  const found = kinds[kind]
  if (!found) return <Empty title="Diese Meldung gibt es nicht." action={<Button href={back}>Zu den Meldepflichten</Button>} />
  return (
    <Page title={<span className="flex items-center gap-1"><Button look="quiet" size="sm" icon={ChevronLeft} aria-label="Zu den Meldepflichten" href={back} />{found.title}</span>} hint={found.hint}
      actions={!found.yearless && <Select aria-label="Jahr" className="w-auto!" value={year} onChange={(y) => setParam(String(y))} options={Array.from({ length: now + 2 - 2023 }, (_, i) => ({ value: now + 1 - i, label: String(now + 1 - i) }))} />}>
      <found.view key={year} year={year} mayWrite={mayWrite} />
    </Page>
  )
}
