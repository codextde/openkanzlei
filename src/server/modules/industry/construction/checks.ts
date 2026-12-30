import { formatDate, today, year } from '../../../../core/dates.ts'
import { buildRate } from '../../../../core/industry/construction/rates.ts'
import type { Check } from '../../../../core/industry/types.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { certificates, reverseFindings, stateOf } from './certificates.ts'
import { advanceShare, projectSheets } from './projects.ts'
import { retentions } from './retentions.ts'
import { supplierYears } from './supplierYear.ts'
import { withholdingSettings } from './withholding.ts'

const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 3).join(', ')} und ${list.length - 3} weitere` : list.join(', '))

export function checks(db: Db, c: Client, fy: FiscalYear): Check[] {
  const day = today() > fy.end ? fy.end : today()
  const found: Check[] = []
  const add = (id: string, tone: Check['tone'], title: string, text: string, tab: string) => void found.push({ id: `build-${id}`, tone, title, text, tab })

  const needed = supplierYears(db, c, year(day), day, withholdingSettings(db, c.id).rentOnly).filter((s) => s.needed && s.bills.some((b) => !b.kept && !b.exempt))
  if (needed.length) add('withhold', 'bad', 'Steuerabzug bei Bauleistungen nötig', `Ohne gültige Freistellungsbescheinigung müssen Sie ${buildRate('withholding', day)} % einbehalten: ${names(needed.map((s) => s.name))}. Sonst haften Sie (§ 48a Abs. 3 EStG).`, 'bauabzug')

  const newest = [...Map.groupBy(certificates(db, c.id), (x) => `${x.kind} ${x.partnerId}`).values()].map((l) => l.at(-1)!)
  const ending = newest.filter((x) => stateOf(x, day) === 'ending')
  if (ending.length) add('ending', 'warn', 'Bescheinigungen laufen bald ab', ending.map((x) => `${x.partner ?? 'Ihr eigener Nachweis'} am ${formatDate(x.validTo)}`).join(', ') + '.', 'nachweise')

  const findings = reverseFindings(db, c, fy)
  const by = (kind: (typeof findings)[number]['kind']) => findings.filter((f) => f.kind === kind)
  if (by('inputTax').length) add('inputTax', 'bad', 'Vorsteuer aus Bauleistungen prüfen', `${by('inputTax').length} Rechnungen von Baubetrieben sind mit Umsatzsteuer gebucht. Als Bauunternehmen schulden Sie die Steuer selbst, die ausgewiesene ist keine Vorsteuer (§ 13b UStG).`, 'nachweise')
  if (by('outputTax').length) add('outputTax', 'warn', 'Rechnungen an Bauunternehmen mit Steuer', `${names([...new Set(by('outputTax').map((f) => f.partner))])}: Der Kunde hat den Nachweis USt 1 TG vorgelegt und schuldet die Steuer selbst.`, 'nachweise')
  if (by('proof').length) add('proof', 'warn', 'Nachweis USt 1 TG fehlt', `Rechnungen ohne Steuer nach § 13b UStG an ${names([...new Set(by('proof').map((f) => f.partner))])}. Lassen Sie sich die Bescheinigung geben.`, 'nachweise')

  const due = retentions(db, c.id).filter((r) => r.state === 'open' && r.direction === 'customer' && r.dueDate <= day)
  if (due.length) add('due', 'warn', 'Einbehalte sind fällig', `${formatEuro(sum(due.map((r) => r.amount)))} können Sie jetzt von ${names([...new Set(due.map((r) => r.partner))])} verlangen.`, 'einbehalte')

  const list = projectSheets(db, c)
  const cap = buildRate('consumerCap', day)
  const over = list.filter((p) => p.consumer && !p.acceptedOn && advanceShare(p) > cap)
  if (over.length) add('cap', 'warn', `Abschläge über ${cap} %`, `${names(over.map((p) => p.nr))}: Von Verbrauchern dürfen Sie vor der Abnahme nicht mehr verlangen (§ 650m Abs. 1 BGB).`, 'projekte')
  const waiting = list.filter((p) => p.acceptedOn && p.acceptedOn <= day && (!p.final || ['planned', 'draft'].includes(p.final.state)))
  if (waiting.length) add('final', 'warn', 'Schlussrechnung fehlt', `${names(waiting.map((p) => `${p.nr} ${p.name}`))}: abgenommen, aber noch nicht abgerechnet.`, 'projekte')
  const loss = list.filter((p) => !p.acceptedOn && p.result !== null && p.result < 0)
  if (loss.length) add('loss', 'warn', 'Projekte mit Verlust', `${names(loss.map((p) => `${p.nr} ${formatEuro(p.result!)}`))}. Am Jahresende gehört der Verlust in die Bewertung.`, 'bewertung')
  if (!found.length) add('fine', 'good', 'Alles in Ordnung', 'Bescheinigungen, Einbehalte und Projekte passen zu den Buchungen.', 'projekte')
  return found
}
