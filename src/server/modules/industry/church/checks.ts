import { today, year as yearOf } from '../../../../core/dates.ts'
import type { Check } from '../../../../core/industry/types.ts'
import { formatEuro } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { activityView } from './activities.ts'
import { assetView } from './assets.ts'
import { capitalView, movements } from './capital.ts'
import { churchSettings } from './settings.ts'
import { shiftView } from './shifts.ts'

export function checks(db: Db, c: Client, fy: FiscalYear): Check[] {
  const { body } = churchSettings(db, c)
  const tab = 'auswertung'
  const result: Check[] = []
  if (body === 'kirche') {
    const { rows, year } = activityView(db, c, yearOf(fy.end))
    const missing = rows.filter((r) => r.turnover === null && !r.sovereign && !r.assets)
    if (missing.length) result.push({ id: 'turnover', tone: 'warn', tab, title: `Umsatz ${year} fehlt`, text: missing.map((r) => r.name).join(', ') })
    const business = rows.filter((r) => r.state === 'business')
    if (business.length) result.push({ id: 'business', tone: 'warn', tab, title: `${business.length === 1 ? 'Ein Betrieb' : `${business.length} Betriebe`} gewerblicher Art`, text: `${business.map((r) => r.name).join(', ')}: eigene Körperschaftsteuererklärung nötig, solange keine Befreiung greift.` })
    return result
  }
  if (movements(db, c.id).length === 0) return [{ id: 'capital', tone: 'warn', tab, title: 'Grundstockvermögen fehlt', text: 'Ohne das gewidmete Vermögen lässt sich der Kapitalerhalt nicht prüfen.' }]
  const day = fy.end < today() ? fy.end : today() < fy.start ? fy.start : today()
  const v = capitalView(db, c, fy, day)
  if (!v.nominalKept) result.push({ id: 'nominal', tone: 'bad', tab, title: 'Grundstockvermögen angegriffen', text: `Das Eigenkapital von ${formatEuro(v.equity)} liegt unter dem Grundstock von ${formatEuro(v.nominal)}.` })
  if (v.difference !== 0) result.push({ id: 'register', tone: 'warn', tab, title: 'Grundstock in Büchern und Verzeichnis verschieden', text: `Differenz ${formatEuro(Math.abs(v.difference))}.` })
  if (v.goal === 'real' && v.realGap !== null && v.realGap > 0) result.push({ id: 'real', tone: 'warn', tab, title: 'Realer Kapitalerhalt nicht erreicht', text: `Es fehlen ${formatEuro(v.realGap)} zum Wert mit Preisindex.` })
  if (v.goal === 'real' && v.missing.length && !v.estimate) result.push({ id: 'index', tone: 'warn', tab, title: 'Preisindex fehlt', text: `Für ${v.missing.join(', ')} gibt es noch keinen Jahreswert.` })
  if (v.outside.length) result.push({ id: 'window', tone: 'bad', tab, title: 'Zuführung außerhalb der Frist', text: 'Überschüsse dürfen nur im Jahr der Errichtung und in den drei Jahren danach zum Vermögen (§ 62 Abs. 4 AO).' })
  if (v.consumption?.tooShort) result.push({ id: 'consume', tone: 'bad', tab, title: 'Verbrauchsstiftung unter zehn Jahren', text: 'Die Satzung muss mindestens zehn Jahre vorsehen (§ 82 Satz 2 BGB).' })
  const shifts = shiftView(db, c, fy)
  if (shifts.net !== shifts.ledger && !(shifts.net === 0 && shifts.ledger === 0)) result.push({ id: 'shifts', tone: 'warn', tab, title: 'Umschichtungen in Büchern und Verzeichnis verschieden', text: `Verzeichnis ${formatEuro(shifts.net)}, Konten ${formatEuro(shifts.ledger)}.` })
  if (fy.end < today()) {
    if (shifts.net !== 0 && !shifts.booked) result.push({ id: 'transfer', tone: 'warn', tab, title: 'Umschichtungsergebnis noch nicht eingestellt', text: `${formatEuro(shifts.net)} für ${fy.name}.` })
    const assets = assetView(db, c, fy)
    if (assets.open.length) result.push({ id: 'assets', tone: 'warn', tab, title: 'Vermögensübersicht unvollständig', text: `${assets.open.length === 1 ? 'Ein Konto' : `${assets.open.length} Konten`} der Bilanz ${assets.open.length === 1 ? 'fehlt' : 'fehlen'}.` })
  }
  return result
}
