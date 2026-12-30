import type { Content, TableCell } from 'pdfmake/interfaces'
import { type DigitTest, digitTest, enoughAmounts, fitNames } from '../../../core/audit/benford.ts'
import { type CheckKey, checkNames } from '../../../core/audit/checks.ts'
import { bases, riskLevel } from '../../../core/audit/materiality.ts'
import { purposes } from '../../../core/audit/programme.ts'
import { rateNames } from '../../../core/audit/series.ts'
import { formatDate, formatMonth } from '../../../core/dates.ts'
import { formatCents, formatEuro, formatWhole } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import type { FiscalYear } from '../clients/index.ts'
import { amountSets, amountsOf, courseOf, structureOf, tradeSource } from './analysis.ts'
import { type AuditFile, openPoints, positionTitle, viewFile } from './file.ts'
import { type FindingView, getAnalysis } from './findings.ts'
import { requestTable } from './requests.ts'
import { getSample, sampleSources } from './samples.ts'

const severities = { high: 'hoch', medium: 'mittel', low: 'gering' }
const statuses = { open: 'offen', clear: 'geklärt', error: 'Fehler' }
const th = (text: string, right = false): TableCell => ({ text, style: 'th', ...(right ? { alignment: 'right' as const } : {}) })
const grid = (widths: (number | string)[], head: TableCell[], body: TableCell[][]): Content => ({ table: { headerRows: 1, dontBreakRows: true, widths, body: [head, ...body] }, layout: plainTable, margin: [0, 2, 0, 8] })
const muted = (text: string): Content => ({ text, style: 'muted', margin: [0, 0, 0, 6] })
const side = (cents: number) => `${formatEuro(Math.abs(cents))}${cents ? (cents > 0 ? ' S' : ' H') : ''}`
const signed = (s: { name: string; at: string }) => `von ${s.name} am ${formatDate(s.at.slice(0, 10))}`
const percent = (value: number, digits = 1) => `${value.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })} %`

export function analysisPdf(db: Db, client: Client, fy: FiscalYear, payroll: boolean): Promise<Uint8Array> {
  const { run, findings } = getAnalysis(db, fy, payroll)
  const live = findings.filter((f) => !f.gone)
  const by = (key: CheckKey) => live.filter((f) => f.kind === key)
  const content: Content[] = [
    muted(`Ausgewertet am ${formatDate(run!.at.slice(0, 10))}${run!.by ? ` von ${run!.by}` : ''}: ${run!.entries.toLocaleString('de-DE')} Buchungen. Eine Auffälligkeit ist eine Frage an die Buchführung, kein Nachweis eines Fehlers.`),
    { text: 'Überblick', style: 'h2' },
    grid(['*', 90, 55, 70, 60], [th('Prüfung'), th('Untersucht', true), th('Treffer', true), th('Betrag', true), th('Offen', true)], run!.checks.map((c) => [
      checkNames[c.key], { text: `${c.looked.toLocaleString('de-DE')} ${c.unit}`, alignment: 'right' }, { text: c.found ? String(c.found) : '–', alignment: 'right' }, moneyCell(c.found ? by(c.key).reduce((n, f) => n + f.amount, 0) : null), { text: by(c.key).filter((f) => f.status === 'open').length || '–', alignment: 'right' },
    ])),
  ]
  const kinds = [...new Set(live.map((f) => f.kind))]
  if (kinds.length) content.push({ text: 'Auffälligkeiten', style: 'h2' })
  for (const kind of kinds) content.push({ text: checkNames[kind], bold: true, margin: [0, 6, 0, 2] }, findingTable(by(kind)))
  const gone = findings.filter((f) => f.gone)
  if (gone.length) content.push({ text: 'Erledigt durch Korrektur', style: 'h2' }, findingTable(gone))
  content.push(...digitContent(db, client, fy), ...courseContent(db, client, fy), ...structureContent(db, client, fy))
  return reportPdf(db, client, { title: 'Datenanalyse', subtitle: `Wirtschaftsjahr ${fy.name}`, content })
}
const findingTable = (rows: FindingView[]): Content => grid([38, '*', 62, 46], [th('Gewicht'), th('Befund'), th('Betrag', true), th('Status')], rows.map((f) => [
  severities[f.severity], { stack: [{ text: f.title }, { text: f.reason, style: 'muted', fontSize: 8 }, ...(f.note ? [{ text: `Vermerk${f.by ? ` ${f.by}` : ''}: ${f.note}`, fontSize: 8 }] : [])] }, moneyCell(f.amount || null), statuses[f.status],
]))

function digitContent(db: Db, client: Client, fy: FiscalYear): Content[] {
  const tests = (['purchases', 'sales'] as const).map((set) => ({ set, test: digitTest(amountsOf(db, client, fy, set).map((r) => r.amount), 1) })).filter((t) => t.test.n >= enoughAmounts)
  if (!tests.length) return []
  const line = (t: DigitTest) => `${t.n.toLocaleString('de-DE')} Beträge, Chi² ${t.chi2.toLocaleString('de-DE', { maximumFractionDigits: 1 })} (Grenze ${t.limit.toLocaleString('de-DE')} bei 5 % Irrtum), mittlere Abweichung ${t.mad.toLocaleString('de-DE', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}: ${fitNames[t.fit]}.`
  return [
    { text: 'Verteilung der Anfangsziffern (Benford)', style: 'h2' },
    ...tests.flatMap(({ set, test }): Content[] => [{ text: `${amountSets[set]}: ${line(test)}`, margin: [0, 0, 0, 2] }, grid(['*', ...test.rows.map(() => 42)], [th('Ziffer'), ...test.rows.map((r) => th(String(r.digit), true))], [
      ['Gebucht', ...test.rows.map((r): TableCell => ({ text: percent(r.actual * 100), alignment: 'right' }))], ['Erwartet', ...test.rows.map((r): TableCell => ({ text: percent(r.expected * 100), alignment: 'right' }))],
    ])]),
  ]
}
function courseContent(db: Db, client: Client, fy: FiscalYear): Content[] {
  const { points, middle } = courseOf(db, client, fy)
  if (middle === null) return []
  return [
    { text: 'Rohgewinnaufschlag im Jahresverlauf', style: 'h2' },
    muted(`Mittlerer Wert ${percent(middle)}. Markiert sind Monate, die weit davon abliegen.`),
    grid(['*', 80, 80, 70, 70], [th('Monat'), th('Erlöse', true), th('Wareneinsatz', true), th('Aufschlag', true), th('')], points.map((p) => [formatMonth(p.month), moneyCell(p.sales), moneyCell(p.goods), { text: p.markup === null ? '–' : percent(p.markup), alignment: 'right' }, p.odd ? 'auffällig' : ''])),
  ]
}
function structureContent(db: Db, client: Client, fy: FiscalYear): Content[] {
  const s = structureOf(db, client, fy)
  const odd = s.rows.filter((r) => r.odd)
  const content: Content[] = []
  if (s.before && odd.length) content.push({ text: `Kosten in Prozent der Erlöse, verändert gegenüber ${s.before}`, style: 'h2' }, grid(['*', 75, 55, 75, 55], [th('Konto'), th(fy.name, true), th('Anteil', true), th(s.before, true), th('Anteil', true)], odd.map((r) => [`${r.account} ${r.name}`, moneyCell(r.now), { text: percent(r.share), alignment: 'right' }, moneyCell(r.before), { text: percent(r.shareBefore), alignment: 'right' }])))
  if (s.trade) content.push(
    { text: `Vergleich mit den Richtsätzen: ${s.trade.name}`, style: 'h2' },
    grid(['*', 60, 90, 60, 80], [th('Kennzahl'), th('Betrieb', true), th('Rahmen', true), th('Mittelsatz', true), th('')], s.trade.rows.map((r) => [rateNames[r.key], { text: percent(r.own), alignment: 'right' }, { text: r.low === null ? '–' : `${r.low} bis ${r.high} %`, alignment: 'right' }, { text: `${r.middle} %`, alignment: 'right' }, { below: 'darunter', inside: '', above: 'darüber' }[r.state]])),
    muted(`Quelle: ${tradeSource.title}, ${tradeSource.publisher}, Schreiben vom ${formatDate(tradeSource.date)} (${tradeSource.reference}). Der Bundesfinanzhof zweifelt an der Eignung dieser Sammlung als Schätzungsgrundlage (Urteil vom 18.06.2025, X R 19/21); sie dient hier nur der Einordnung.`),
  )
  return content
}

export function filePdf(db: Db, client: Client, fy: FiscalYear, file: AuditFile, draft: boolean): Promise<Uint8Array> {
  const v = viewFile(db, client, fy, file)
  const p = v.plan
  const open = openPoints(v)
  const ticks = v.checklist.filter((c) => !c.done).length
  /** The audit of a small cooperative goes without the accounts: nothing to say about limits, samples and errors in them. */
  const accounts = !v.cooperative || v.cooperative.scope.withAccounts
  let chapter = 0
  const head = (title: string): Content => ({ text: `${++chapter}  ${title}`, style: 'h2' })
  const content: Content[] = [
    ...(draft && open.length ? [{ table: { widths: ['*'], body: [[{ stack: [{ text: 'Entwurf, noch offen:', bold: true }, { ul: open.filter((o) => !v.checklist.some((c) => c.text === o)).concat(ticks ? [`Abschlussliste: ${ticks} von ${v.checklist.length} Punkten`] : []) }], margin: [4, 3, 4, 3] }]] }, layout: { hLineColor: () => '#d3d3cc', vLineColor: () => '#d3d3cc' }, margin: [0, 0, 0, 8] } as Content] : []),
    head('Auftrag'),
    grid([130, '*'], [th('Art'), purposes[p.purpose]], [['Verantwortlich', p.lead || '–'], ['Durchsicht', p.reviewer || '–'], ['Zeitraum', p.start ? `${formatDate(p.start)} bis ${formatDate(p.until) || 'offen'}` : '–'], ['Geschäft', p.business || '–']]),
    ...(accounts ? [head('Wesentlichkeit'),
    { text: `Bezug: ${bases[p.base].label} von ${formatEuro(v.measure.value)}, davon ${p.percent.toLocaleString('de-DE')} %. ${p.baseReason}` },
    grid(['*', 90], [th('Grenze'), th('Betrag', true)], [['Ab dieser Summe verändert ein Fehler die Aussage des Abschlusses', moneyCell(v.measure.total)], [`Für einzelne Posten (${p.performancePercent} %)`, moneyCell(v.measure.performance)], [`Darunter bleibt ein Fehler unbeachtet (${p.trivialPercent} %)`, moneyCell(v.measure.trivial)]])] : []),
    head('Risiken'),
    v.risks.length ? grid([130, '*', 46, '*'], [th('Bereich'), th('Risiko'), th('Stufe'), th('Antwort')], v.risks.map((r) => [positionTitle(r.position), r.title, severities[riskLevel(r.likelihood, r.impact)], r.response])) : muted('Keine besonderen Risiken festgehalten.'),
    ...v.positions.map((x, n): Content => ({ unbreakable: true, stack: [
      ...(n === 0 ? [head(accounts ? 'Prüfung der Posten' : 'Prüfung der Bereiche')] : []),
      { columns: [{ text: x.title, bold: true, width: '*' }, { text: x.whole ? '' : `${side(x.now)}${v.before ? `, Vorjahr ${side(x.before)}` : ''}`, width: 'auto', style: 'muted' }], margin: [0, 6, 0, 1], columnGap: 8 },
      { text: x.aim, style: 'muted', fontSize: 8 },
      grid(['*', 52, 90], [th('Schritt'), th('Stand'), th('Wer, wann')], x.steps.map((s) => [{ stack: [s.text, ...(s.note ? [{ text: s.note, italics: true, fontSize: 8 }] : [])] }, { open: 'offen', done: 'erledigt', skipped: 'entfällt' }[s.state], s.at ? `${s.by ?? ''}, ${formatDate(s.at.slice(0, 10))}` : ''])),
      ...(x.papers.length ? [{ text: `Anlagen: ${x.papers.map((d) => d.name).join(', ')}`, fontSize: 8, margin: [0, -4, 0, 4] } as Content] : []),
      ...(x.signs.preparer ? [{ text: `Bearbeitet ${signed(x.signs.preparer)}${x.signs.reviewer ? `, durchgesehen ${signed(x.signs.reviewer)}` : ''}`, fontSize: 8, margin: [0, -2, 0, 6] } as Content] : []),
    ] })),
    ...(accounts || v.samples.length ? [head('Stichproben')] : []),
    ...(v.samples.length ? v.samples.flatMap((s) => samplePages(db, client, fy, s.id)) : accounts ? [muted('Keine Stichprobe gezogen.')] : []),
    ...(accounts || v.requests.length ? [head('Bestätigungen Dritter')] : []),
    ...(v.requests.length ? [requestTable(v.requests)] : accounts ? [muted('Keine Bestätigungen von Banken, Rechtsanwälten oder anderen Stellen eingeholt.')] : []),
    ...(accounts || v.corrections.length ? [head('Fehler und Korrekturen')] : []),
    ...(accounts && v.errors.length ? [grid(['*', 70], [th('Fehler aus der Datenanalyse'), th('Betrag', true)], v.errors.map((e) => [{ stack: [e.title, { text: e.note || e.reason, style: 'muted', fontSize: 8 }] }, moneyCell(e.amount || null)]))] : []),
    ...(v.corrections.length ? [grid(['*', 90, 60, 62, 62], [th('Korrektur'), th('Soll an Haben'), th('Betrag', true), th('Ergebnis', true), th('Stand')], v.corrections.map((c) => [{ stack: [c.text, ...(c.reason ? [{ text: c.reason, style: 'muted', fontSize: 8 }] : [])] }, `${c.debit} an ${c.credit}`, moneyCell(c.amount), moneyCell(c.effect), { proposed: 'vorgeschlagen', booked: 'gebucht', waived: 'nicht gebucht' }[c.state]]))] : accounts ? [muted('Keine Korrekturen vorgeschlagen.')] : []),
    ...(v.passed.gross ? [{ text: `Nicht gebuchte Korrekturen verändern das Ergebnis zusammen um ${formatEuro(v.passed.sum)}. Das liegt ${v.passed.gross < v.measure.total ? 'unter' : 'über'} der Wesentlichkeit von ${formatEuro(v.measure.total)}.` }] : []),
    head('Abschluss der Prüfung'),
    grid(['*', 40, 130], [th('Punkt'), th('Stand'), th('Vermerk')], v.checklist.map((c) => [c.text, c.done ? 'ja' : 'offen', [c.note, c.by && c.at ? `${c.by}, ${formatDate(c.at.slice(0, 10))}` : ''].filter(Boolean).join('\n')])),
    { text: 'Ergebnis', bold: true, margin: [0, 4, 0, 2] },
    { text: p.conclusion || 'Noch nicht festgehalten.' },
    { text: `Diese Unterlage fasst Arbeitspapiere zusammen. ${v.cooperative ? 'Sie ersetzt den Prüfungsbericht nach § 58 GenG nicht, den der Prüfungsverband unterzeichnet.' : 'Sie ist kein Bestätigungsvermerk nach § 322 HGB; den dürfen nur Wirtschaftsprüfer und vereidigte Buchprüfer erteilen (§ 319 Abs. 1 HGB).'}`, style: 'muted', fontSize: 8, margin: [0, 10, 0, 0] },
  ]
  return reportPdf(db, client, { title: v.cooperative ? 'Arbeitspapiere der Prüfung' : 'Prüfungsbericht', subtitle: `${accounts ? 'Abschluss zum' : 'Geschäftsjahr bis zum'} ${formatDate(fy.end)}${draft ? ', Entwurf' : ''}`, content })
}
function samplePages(db: Db, client: Client, fy: FiscalYear, id: number): Content[] {
  const s = getSample(db, client, fy, id)
  const how = s.method === 'units' ? `Auswahl nach Betrag: jeder ${formatWhole(s.interval!)}. Euro, Sicherheit ${percent(s.confidence * 100, 0)}, zulässiger Fehler ${formatWhole(s.tolerable)} €` : s.layers ? `Auswahl in Schichten: ${s.layers.map((l) => `${l.to === null ? `ab ${formatWhole(l.from)}` : `${formatWhole(l.from)} bis ${formatWhole(l.to)}`} € ${l.all ? `alle ${l.count}` : `${l.size} von ${l.count}`}`).join('; ')}. Zulässiger Fehler ${formatWhole(s.tolerable)} €` : `Zufallsauswahl, zulässiger Fehler ${formatWhole(s.tolerable)} €`
  const wrong = s.items.filter((i) => i.audited !== null && i.audited !== i.amount)
  return [
    { text: s.name, bold: true, margin: [0, 6, 0, 1] },
    { text: `${sampleSources[s.source]}${s.account ? ` ${s.account}` : ''}: ${s.population.toLocaleString('de-DE')} Posten über ${formatEuro(s.total)}. ${how}. Startzahl ${s.seed}. Gezogen ${s.count}, geprüft ${s.checked}.`, margin: [0, 0, 0, 2] },
    grid([52, 52, '*', 62, 62], [th('Datum'), th('Beleg'), th('Text'), th('Gebucht', true), th('Geprüft', true)], s.items.map((i) => [formatDate(i.date), i.doc ?? '', { stack: [i.text ?? '', ...(i.note ? [{ text: i.note, style: 'muted', fontSize: 8 }] : [])] }, moneyCell(i.amount), i.audited === null ? { text: 'offen', alignment: 'right' } : moneyCell(i.audited)])),
    { text: s.checked < s.count ? 'Noch nicht fertig.' : `${wrong.length} ${wrong.length === 1 ? 'Abweichung' : 'Abweichungen'} über ${formatEuro(s.known)}. Hochgerechnet ${formatEuro(s.likely)}${s.upper === null ? '' : `, höchstens ${formatCents(s.upper)} €`}: ${s.accept ? 'im zulässigen Rahmen' : 'über dem zulässigen Fehler'}.` },
  ]
}
