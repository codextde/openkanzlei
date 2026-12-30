import { addMonths, formatDate, today, year as yearOf } from '../../../../core/dates.ts'
import type { Check } from '../../../../core/industry/types.ts'
import { limitTone } from '../../../../core/industry/nonprofit/limits.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { sphereBooks } from './books.ts'
import { openGifts } from './donations.ts'
import { fundsView } from './funds.ts'
import { helperView } from './helpers.ts'
import { limitView } from './limits.ts'
import { noticeOf, settingsOf, validUntil } from './settings.ts'
import { vatFindings } from './spheres.ts'

export function checks(db: Db, c: Client, fy: FiscalYear): Check[] {
  const result: Check[] = []
  const add = (id: string, tone: Check['tone'], tab: string, title: string, text: string) => void result.push({ id, tone, tab, title, text })
  const b = sphereBooks(db, c, fy)
  const s = settingsOf(db, c)
  if (b.open.count) add('spheres', 'warn', 'bereiche', `${b.open.count === 1 ? 'Eine Buchung' : `${b.open.count} Buchungen`} ohne Bereich`, `Einnahmen ${formatEuro(b.open.income)}, Ausgaben ${formatEuro(b.open.costs)}. Grenzen und Rücklagen stimmen erst, wenn alles zugeordnet ist.`)
  const vat = vatFindings(b).filter((f) => f.tone === 'warn')
  if (vat.length) add('vat', 'warn', 'bereiche', 'Steuersatz im Geschäftsbetrieb prüfen', `${vat.map((f) => `${f.account} ${f.name}`).join(', ')}: 7 % (§ 12 Abs. 2 Nr. 8a UStG).`)
  const l = limitView(db, c, fy, b)
  const tone = limitTone(l.business.income, l.business.limit)
  if (tone === 'bad') add('business', 'bad', 'grenzen', 'Besteuerungsgrenze überschritten', `Geschäftsbetriebe ${formatEuro(l.business.income)}, frei bis ${formatEuro(l.business.limit)} (§ 64 Abs. 3 AO). Voraussichtliche Körperschaftsteuer ${formatEuro(l.business.tax.corporateTax)}.`)
  else if (tone === 'warn') add('business', 'warn', 'grenzen', 'Besteuerungsgrenze rückt näher', `Es bleiben ${formatEuro(l.business.limit - l.business.income)} bis zur Grenze von ${formatEuro(l.business.limit)}.`)
  if (l.sports?.state === 'above' && l.sports.purpose > 0) add('sports', 'bad', 'grenzen', 'Sportveranstaltungen über der Grenze', `${formatEuro(l.sports.income)} liegen über ${formatEuro(l.sports.limit)}. Die Veranstaltungen gehören in den Geschäftsbetrieb, wenn der Verein nicht verzichtet (§ 67a Abs. 1 und 2 AO).`)
  if (l.sports?.state === 'below' && l.sports.business > 0) add('sports', 'warn', 'grenzen', 'Sportveranstaltungen sind Zweckbetrieb', `Unter ${formatEuro(l.sports.limit)} gehören alle Sportveranstaltungen zum Zweckbetrieb, auch mit bezahlten Sportlern (§ 67a Abs. 1 AO).`)
  if (l.business.booked < 0) add('loss', 'warn', 'grenzen', 'Verlust im Geschäftsbetrieb', `${formatEuro(-l.business.booked)}. Mittel des ideellen Bereichs dürfen ihn nur unter engen Voraussetzungen decken (AEAO zu § 55 Nr. 4 bis 8).`)
  if (s.sports && l.fees.judged && l.fees.fee !== null && l.fees.fee > l.fees.limit) add('fees', 'bad', 'mitglieder', 'Beiträge im Durchschnitt zu hoch', `${formatEuro(l.fees.fee)} je Mitglied, unschädlich sind ${formatEuro(l.fees.limit)} (AEAO zu § 52 Nr. 1.1).`)
  if (fy.end < today()) {
    const f = fundsView(db, c, fy)
    if (f.statement.overdue > 0) add('funds', 'bad', 'mittel', 'Mittel nicht zeitnah verwendet', `${formatEuro(f.statement.overdue)} hätten bis Ende ${f.year} verwendet werden müssen (§ 55 Abs. 1 Nr. 5 AO).`)
    const free = f.free.at(-1)
    if (free && free.over > 0) add('free', 'bad', 'mittel', 'Freie Rücklage zu hoch', `${formatEuro(free.over)} über dem Höchstbetrag ${f.year} (§ 62 Abs. 1 Nr. 3 AO).`)
    const late = f.reserves.filter((r) => r.late)
    if (late.length) add('late', 'warn', 'mittel', 'Rücklage über den geplanten Zeitpunkt hinaus', late.map((r) => r.name).join(', '))
    if (f.bookable && f.unbooked) add('reserves', 'warn', 'mittel', 'Rücklagen noch nicht gebucht', `${f.unbooked === 1 ? 'Eine Bewegung' : `${f.unbooked} Bewegungen`} ${f.year}.`)
  }
  const until = validUntil(s, today())
  if (!noticeOf(s)) add('notice', 'warn', 'spenden', 'Bescheid des Finanzamts fehlt', 'Ohne Freistellungsbescheid oder Bescheid nach § 60a AO darf keine Zuwendungsbestätigung ausgestellt werden.')
  else if (until && until < today()) add('notice', 'bad', 'spenden', 'Bescheid zu alt für Zuwendungsbestätigungen', `Er galt dafür bis ${formatDate(until)} (§ 63 Abs. 5 AO).`)
  else if (until && until < addMonths(today(), 6)) add('notice', 'warn', 'spenden', 'Bescheid läuft bald ab', `Zuwendungsbestätigungen sind nur noch bis ${formatDate(until)} möglich.`)
  const gifts = openGifts(db, c, fy.start, fy.end)
  if (gifts.length) add('gifts', 'warn', 'spenden', `${gifts.length === 1 ? 'Eine Spende' : `${gifts.length} Spenden`} nicht im Verzeichnis`, `Gebucht über ${formatEuro(sum(gifts.map((g) => g.amount)))}.`)
  const h = helperView(db, c, yearOf(fy.end))
  const over = h.rows.filter((r) => r.left < 0)
  if (over.length) add('helpers', 'bad', 'ehrenamt', 'Freibetrag überschritten', `${over.map((r) => r.name).join(', ')}: Der Teil darüber ist Arbeitslohn oder Einkunft (§ 3 Nr. 26, 26a EStG).`)
  if (h.unregistered.length) add('allowances', 'warn', 'ehrenamt', `${h.unregistered.length === 1 ? 'Eine Vergütung' : `${h.unregistered.length} Vergütungen`} ohne Person`, `Gebucht über ${formatEuro(sum(h.unregistered.map((u) => u.amount)))}.`)
  const undeclared = h.rows.filter((r) => r.amount > 0 && !r.declaredOn)
  if (undeclared.length) add('declared', 'warn', 'ehrenamt', 'Erklärung zum Freibetrag fehlt', undeclared.map((r) => r.name).join(', '))
  return result
}
