import { deferredRate } from '../../../core/closing/appropriation.ts'
import { entityOf, phrase } from '../../../core/closing/entity.ts'
import { type TableKey, tableKeys } from '../../../core/closing/noteTables.ts'
import { formatDate, today, year } from '../../../core/dates.ts'
import { taxOffice } from '../../../core/elster/taxnumber.ts'
import { type Cents, formatCents, parseCents, sum } from '../../../core/money.ts'
import { flatten, position } from '../../../core/reports/statements.ts'
import { corporateTaxRate } from '../../../core/tax/kst.ts'
import type { Db } from '../../db.ts'
import { type Client, corporations } from '../../module.ts'
import type { FiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { accountOf, previousYear } from '../reports/data.ts'
import type { Section } from '../reports/render.ts'
import type { HgbStatement } from '../reports/service.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { noteAnswers } from './facts.ts'
import { provisionLines } from './helpers/provisions.ts'
import { noteTable, type NoteTableView } from './noteTables.ts'
import { monthlyAverage } from './publicity.ts'
import { fixedValues, recordsOf } from './records.ts'
import { partsOf, reportSettings } from './reportParts.ts'
import { assetSection, liabilitySchedule, liabilitySection } from './schedules.ts'
import { fullName, shareholders } from './shareholders.ts'
import type { SizeView } from './size.ts'

export interface NoteValues {
  /** What the program knows, as text. */
  computed: Record<string, string>
  /** What a person filled in; wins over the computed value. */
  own: Record<string, string>
  all: Record<string, string>
  tables: Record<string, Section>
  /** Tables somebody fills in, with what is still wrong. */
  forms: Partial<Record<TableKey, NoteTableView>>
}

/** Accounts of a side whose name fits, both years. */
function pick(s: HgbStatement, parts: ('aktiva' | 'passiva' | 'guv')[], test: (name: string, nr: string, position: string) => boolean): [Cents, Cents] {
  const rows = parts.flatMap((p) => flatten(s[p], true)).filter((r) => r.account && test(r.account.name, r.account.nr, r.node.id))
  return [sum(rows.map((r) => r.account!.amount)), sum(rows.map((r) => r.account!.previous))]
}

export const courtName = (client: Pick<Client, 'registerCourt'>): string | null => (client.registerCourt ? (/gericht/i.test(client.registerCourt) ? client.registerCourt : `Amtsgericht ${client.registerCourt}`) : null)

const and = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} und ${items.at(-1)}` : items[0]!)
/** Values for the placeholders of the notes, the certificate and the completeness declaration. */
export function noteValues(db: Db, client: Client, fy: FiscalYear, s: HgbStatement, size: SizeView | null): NoteValues {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const chart = getChart(db, client)
  const people = shareholders(db, client.id, fy.end)
  const managers = people.filter((p) => p.manager)
  const before = previousYear(db, fy)
  const money = (id: string, field: 'amount' | 'previous' = 'amount') => position(s, id)?.[field] ?? 0
  const liabilities = liabilitySchedule(db, client, fy, s)
  const of = (field: 'upTo1' | 'from1To5' | 'over5' | 'secured') => sum(liabilities.map((l) => l[field]))
  const long = (nr: string) => ['1-5', '5+', '1+'].includes(accountOf(chart, nr).rlz ?? '')
  const figures: Record<string, [Cents, Cents] | Cents> = {
    forderungen_ueber_1j: pick(s, ['aktiva'], (_, nr, id) => id.startsWith('aktiva.B.II') && long(nr)),
    forderungen_gesellschafter: pick(s, ['aktiva'], (name, _, id) => id.startsWith('aktiva.B.II') && /Gesellschafter/.test(name)),
    ausleihungen_gesellschafter: pick(s, ['aktiva'], (name, _, id) => id.startsWith('aktiva.A.III') && /Gesellschafter/.test(name)),
    verb_gesellschafter: pick(s, ['passiva'], (name, _, id) => id.startsWith('passiva.C') && /Gesellschafter/.test(name)),
    disagio: pick(s, ['aktiva'], (name) => /^Damnum\/Disagio/.test(name)),
    ausserplanmaessige_abschreibungen: pick(s, ['guv'], (name) => /^Außerplanmäßige Abschreibung/.test(name)),
    verb_bis_1j: of('upTo1'), verb_ueber_1j: of('from1To5') + of('over5'), verb_ueber_5j: of('over5'), verb_gesichert: of('secured'),
    stammkapital: money('passiva.A.I'), bilanzgewinn: money('passiva.A.BG'), fehlbetrag: money('aktiva.F'),
    material_rhb: money('guv.5a'), material_leistungen: money('guv.5b'), loehne: money('guv.6a'), soziale_abgaben: money('guv.6b'), altersversorgung: money('guv.6b.av'),
    ertrag_abzinsung: money('guv.11.az'), aufwand_aufzinsung: money('guv.13.az'), ertrag_waehrung: [money('guv.4.wu'), money('guv.4.wu', 'previous')], aufwand_waehrung: [money('guv.8.wu'), money('guv.8.wu', 'previous')],
    ergebnis: Math.abs(s.profit), ergebnis_signiert: [s.profit, s.previousProfit], umsatz: [money('guv.1'), money('guv.1', 'previous')], bilanzsumme: [s.total.aktiva, s.total.previousAktiva],
    eigenkapital: money('passiva.A'), fluessige_mittel: money('aktiva.B.IV'), material: money('guv.5'), personal: money('guv.6'),
  }
  const answers = noteAnswers(db, fy)
  // Typed in for the proposal, or booked.
  const use = (name: string, id: string) => (answers.values[name] ? (parseCents(answers.values[name]) ?? 0) : money(id))
  const reserve = use('einstellung_ruecklagen', 'guv.verwendung.4')
  const paidOut = use('ausschuettung', 'guv.verwendung.6')
  const carried = position(s, 'passiva.A.IV')?.amount ?? money('guv.verwendung.1')
  Object.assign(figures, { ergebnisvortrag: Math.abs(carried), einstellung_ruecklagen: reserve, ausschuettung: paidOut, vortrag_neu: s.profit - reserve - paidOut })

  const computed: Record<string, string> = {}
  for (const [name, value] of Object.entries(figures)) {
    const [now, last] = Array.isArray(value) ? value : [value, null]
    if (now || last) computed[name] = formatCents(now)
    if (last !== null && (now || last)) computed[`${name}_vj`] = formatCents(last)
  }
  // How much the owners are to get is a proposal of the management: without a booking somebody has to say so.
  for (const name of ['einstellung_ruecklagen', 'vortrag_neu', 'verb_bis_1j', 'verb_ueber_1j', 'verb_ueber_5j', 'verb_gesichert', 'aufwand_aufzinsung', 'ertrag_abzinsung', 'umsatz', 'umsatz_vj', 'ergebnis_signiert_vj', 'bilanzsumme_vj', 'eigenkapital', 'fluessige_mittel', 'material', 'personal']) computed[name] ??= '0,00'
  const { values: records } = recordsOf(db, fy)
  const settings = reportSettings(db, fy)
  const parts = partsOf(client, size?.size ?? null, settings)
  const entity = entityOf(client)
  // What the members of a cooperative paid in, against last year (§ 338 Abs. 1 HGB).
  const moved = before && client.legalForm === 'eg' ? money('passiva.A.I') - money('passiva.A.I', 'previous') : null
  const owner = client.legalForm === 'bga' ? db.value<string>('SELECT c.name FROM publicActivities a JOIN clients c ON c.id = a.clientId WHERE a.booksId = ?', [client.id]) : null
  const { quarters, average } = size?.payroll ?? { quarters: [], average: 0 }
  const employees = size?.input.employees ?? average
  Object.assign(computed, {
    firma: client.name, ergebnis_bezeichnung: s.profit < 0 ? 'Jahresfehlbetrag' : 'Jahresüberschuss', vortrag_art: carried < 0 ? 'Verlustvortrag' : 'Gewinnvortrag',
    gj_beginn: formatDate(fy.start), gj_ende: formatDate(fy.end), stichtag: formatDate(fy.end), datum_bescheinigung: formatDate(today()), zusatz_gesellschaftsvertrag: '', zusatz_anhang: parts.anhang.on ? ' sowie des Anhangs' : '', zusatz_lage: '',
    mitarbeiter_gesamt: employees.toLocaleString('de-DE'), steuersatz_kst: corporateTaxRate(year(fy.end)).toLocaleString('de-DE'), gwg_grenze: '800',
    steuersatz_latent: deferredRate(corporateTaxRate(year(fy.end) + 1), client.tradeTaxRate ?? 0, corporations.includes(client.legalForm)).toLocaleString('de-DE', { maximumFractionDigits: 2 }), ausweis_latent: 'saldiert ausgewiesen',
    umfang_erleichterungen: settings.full ? 'teilweise' : 'in vollem Umfang', bestandteile: and(['Bilanz', 'Gewinn- und Verlustrechnung', ...(parts.anhang.on ? ['Anhang'] : [])]), funktion_unterzeichner: phrase(entity, '{signsAs}'), jahr: fy.name, vermoegen: formatCents(money('passiva.A') - money('aktiva.F')), bemerkungen: 'keine', eingehalten_status: 'eingehalten',
    // Proposals for the client to sign; what the notes say otherwise becomes a line to fill in.
    nicht_oder_wie_folgt_rechtsstreit: 'nicht', ...Object.fromEntries(([['', 'haftungsverhaeltnisse'], ['_verpflichtungen', 'finanzielle_verpflichtungen'], ['_derivate', 'derivate'], ['_kredite', 'kredite_organe']] as const).filter(([, flag]) => !answers.flags[flag]).map(([name]) => [`nicht_oder_wie_folgt${name}`, 'nicht'])),
    ek_quote: s.total.aktiva ? ((money('passiva.A') / s.total.aktiva) * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 }) : '0',
    ...(moved === null ? {} : { veraenderung_guthaben: moved ? `um ${formatCents(Math.abs(moved))} EUR ${moved > 0 ? 'vermehrt' : 'vermindert'}` : 'nicht verändert' }), ...(owner ? { traeger: owner } : {}),
    ...(client.industry ? { branche: client.industry } : {}), ...(client.taxNumber ? { steuernummer: client.taxNumber } : {}), ...(taxOffice(client.taxOffice)?.name ? { finanzamt: taxOffice(client.taxOffice)!.name.replace(/^Finanzamt /, '') } : {}),
    ...Object.fromEntries(quarters.map((n, i) => [`mitarbeiter_q${i + 1}`, String(n)])),
    ...(client.city ? { sitz: client.city, ort: client.city } : {}), ...(client.registerCourt ? { registergericht: courtName(client)! } : {}), ...(client.registerNumber ? { registernummer: client.registerNumber } : {}),
    ...(firm.name ? { kanzlei: firm.name } : {}), ...(firm.owner ? { berufstraeger: firm.owner } : {}), ...(client.bankName ? { bankverbindungen: client.bankName } : {}),
    ...(managers.length ? { unterzeichner: managers.map(fullName).join(', '), auskunftspersonen: managers.map(fullName).join(', '), vorstand_mitglieder: managers.map(fullName).join(', ') } : client.contact ? { unterzeichner: client.contact, auskunftspersonen: client.contact } : {}),
  })
  Object.assign(computed, records)
  const securities = [...new Set(liabilities.map((l) => l.security).filter(Boolean))]
  computed.art_sicherheiten = securities.join(', ') || 'keine'

  const tables: Record<string, Section> = { verbindlichkeitenspiegel: liabilitySection(liabilities) }
  const assets = assetSection(db, client, fy)
  if (assets) tables.anlagenspiegel = assets
  const provisions = provisionLines(db, fy).filter((l) => l.closing)
  if (provisions.length) tables.sonstige_rueckstellungen = { columns: [{ label: 'Art', width: '*' }, { label: 'Betrag EUR', type: 'money' }], rows: [...provisions.map((l) => ({ cells: [l.name, l.closing] })), { cells: ['Summe', sum(provisions.map((l) => l.closing))], look: 'sum' }] }
  if (managers.length) tables.geschaeftsfuehrer = { columns: [{ label: 'Name', width: '*' }, { label: 'Ausgeübter Beruf' }, { label: 'Seit' }], rows: managers.map((m) => ({ cells: [fullName(m), entity.organ.nom.replace(/^\w+ /, ''), formatDate(m.since)] })) }
  const revenue = flatten(s.guv, true).filter((r) => r.account && r.node.id === 'guv.1' && r.account.amount)
  if (revenue.length) tables.umsatzerloese = { columns: [{ label: 'Tätigkeit', width: '*' }, { label: `${fy.name} EUR`, type: 'money' }, { label: `${before?.name ?? 'Vorjahr'} EUR`, type: 'money' }], rows: revenue.map((r) => ({ cells: [r.account!.name, r.account!.amount, r.account!.previous] })) }
  const forms: NoteValues['forms'] = {}
  for (const key of tableKeys) {
    const { view, section } = noteTable(db, client, fy, s, size, key)
    forms[key] = view
    if (section) tables[key] = section
  }
  if (settings.publicity) {
    const row = (label: string, id: string) => ({ cells: [label, money(id), money(id, 'previous')] })
    tables.publizitaet = {
      columns: [{ label: 'Angabe', width: '*' }, { label: `${fy.name} EUR`, type: 'money' }, { label: `${before?.name ?? 'Vorjahr'} EUR`, type: 'money' }],
      rows: [row('Umsatzerlöse', 'guv.1'), row('Erträge aus Beteiligungen', 'guv.9'), row('Löhne und Gehälter', 'guv.6a'), row('Soziale Abgaben, Altersversorgung und Unterstützung', 'guv.6b'), { cells: ['Arbeitnehmer im Durchschnitt der letzten zwölf Monate', (settings.publicity.employees ?? monthlyAverage(db, fy)).toLocaleString('de-DE'), null] }],
    }
  }
  const own = Object.fromEntries(Object.entries(answers.values).filter(([name, v]) => v.trim() !== '' && !fixedValues.includes(name)))
  return { computed, own, all: { ...computed, ...own }, tables, forms }
}

