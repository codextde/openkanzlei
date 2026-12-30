import { relations } from '../../advisory/giftTax.ts'
import { formatDate } from '../../dates.ts'
import { type Cents, formatEuro, sum } from '../../money.ts'
import type { AcquirerResult, EstateResult } from './assess.ts'
import { landKinds } from './property.ts'
import { german } from './params.ts'
import { debtName, debtValue, heirParts, type Piece } from './pieces.ts'
import { shareOf } from './relief.ts'
import { type Acquirer, type Asset, type AssetKind, assetKinds, type Debt, debtKinds, type Estate, type Person } from './types.ts'

export interface FormRow {
  line: string
  label: string
  value: string
}
export interface EntryForm {
  form: string
  /** Acquirer or asset the sheet belongs to. */
  about: string
  sections: { title: string; rows: FormRow[] }[]
}
/** Lines of the forms of the Bavarian tax administration as they were published on 2026-12-29. */
const lines: Record<'death' | 'gift', Partial<Record<AssetKind, [line: string, sum?: string]>>> = {
  death: { farm: ['32', '34'], land: ['36', '38'], business: ['40', '42'], shares: ['44', '46'], securities: ['48', '51'], bank: ['53', '56'], building: ['58'], taxRefund: ['60'], capital: ['62'], claim: ['64'], interest: ['67'], insurance: ['69', '71'], annuity: ['73'], cash: ['75'], metals: ['76'], household: ['77'], movables: ['78'], rights: ['79'] },
  gift: { farm: ['33', '35'], land: ['37', '39'], business: ['41', '43'], shares: ['50', '52'], securities: ['54', '57'], bank: ['59', '62'], building: ['65'], taxRefund: ['71'], capital: ['67'], claim: ['71'], interest: ['69'], insurance: ['73'], annuity: ['83'], cash: ['84'], metals: ['85'], household: ['86'], movables: ['87'], rights: ['88'] },
}
const units: AssetKind[] = ['farm', 'land', 'business', 'shares']
const totals: AssetKind[] = ['cash', 'metals', 'household', 'movables', 'rights']
const counted: Partial<Record<AssetKind, string>> = { farm: 'Wirtschaftliche Einheiten', land: 'Grundstücke', business: 'Betriebe', shares: 'Beteiligungen' }

const row = (line: string, label: string, value: string | number | null | undefined, always = false): FormRow[] => (value || always ? [{ line, label, value: typeof value === 'number' ? formatEuro(value) : (value ?? '') }] : [])
const section = (title: string, rows: FormRow[]) => (rows.length ? [{ title, rows }] : [])
const nameOf = (e: Estate, id: string) => e.acquirers.find((a) => a.id === id)?.name || 'Erwerber'

const personRows = (p: Person, at: [name: string, street: string, city: string, office: string, id: string, birth?: string]): FormRow[] => [
  ...row(at[0], 'Name, Vorname', p.name), ...row(at[5] ?? at[0], 'Geburtsdatum', formatDate(p.birthDate)), ...row(at[1], 'Straße, Hausnummer', p.street), ...row(at[2], 'Postleitzahl, Ort', p.city),
  ...row(at[3], 'Finanzamt, Steuernummer', [p.taxOffice, p.taxNumber].filter(Boolean).join(', ')), ...row(at[4], 'Steuer-Identifikationsnummer', p.taxId),
]

/** Lines 31 to 79 or 32 to 88: what belongs to the estate or to the gift. */
function assetRows(kind: Estate['kind'], list: { asset: Asset; name: string; value: Cents }[]): { land: FormRow[]; other: FormRow[] } {
  const of = (k: AssetKind) => list.filter((v) => v.asset.kind === k)
  const land: FormRow[] = []
  const other: FormRow[] = []
  for (const k of Object.keys(assetKinds) as AssetKind[]) {
    const [first, last] = lines[kind][k]!
    const rows = of(k)
    if (!rows.length) continue
    const all = sum(rows.map((v) => v.value))
    if (units.includes(k)) {
      const home = rows.filter((v) => v.asset.place !== 'third')
      const third = rows.filter((v) => v.asset.place === 'third')
      if (home.length) land.push(...row(first, `${counted[k]} im Inland, in der EU und im EWR`, String(home.length)), ...row(first, 'Gesamtwert', sum(home.map((v) => v.value)), true))
      if (third.length) land.push(...row(last!, `${counted[k]} in Drittstaaten: ${third.map((v) => v.asset.detail || v.name).join(', ')}`, sum(third.map((v) => v.value)), true))
    } else if (totals.includes(k)) other.push(...row(first, assetKinds[k], all, true))
    else {
      for (const v of rows) other.push(...row(first, [v.name === assetKinds[k] ? '' : v.name, v.asset.detail].filter(Boolean).join(', ') || assetKinds[k], v.value, true))
      if (last) other.push(...row(last, `Summe ${assetKinds[k]}`, all, true))
    }
  }
  return { land, other }
}

function estateForm(e: Estate, r: EstateResult): EntryForm {
  const g = e.giver
  const inside = r.assets.filter((v) => v.asset.via !== 'contract' && v.asset.via !== 'other')
  const { land, other } = assetRows('death', inside)
  const debts = (...kinds: Debt['kind'][]) => e.debts.filter((d) => kinds.includes(d.kind))
  const list = (kinds: Debt['kind'][], line: string, total?: string) => {
    const rows = debts(...kinds)
    return rows.length ? [...rows.flatMap((d) => row(line, [debtName(d), d.creditor].filter(Boolean).join(', '), debtValue(e, d, r), true)), ...(total ? row(total, 'Summe', sum(rows.map((d) => debtValue(e, d, r))), true) : [])] : []
  }
  const given = r.assets.filter((v) => v.asset.via === 'legacy')
  const costs = (kind: Debt['kind'], line: string) => row(line, kind === 'graveCare' ? 'Übliche Grabpflege, Jahreswert' : debtKinds[kind], sum(debts(kind).map((d) => d.value)))
  return {
    form: 'Erbschaftsteuererklärung, Mantelbogen', about: g.name, sections: [
      ...section('Erblasser', [
        ...row('1', 'Todestag', formatDate(e.date)), ...personRows(g, ['2', '3', '4', '5', '5', '2']), ...row('6', 'Sterbeort', e.place),
        ...row('8', 'Güterstand', { gains: 'gesetzlicher Güterstand (Zugewinngemeinschaft)', separate: 'vertraglicher Güterstand (Gütertrennung)', community: 'vertraglicher Güterstand (Gütergemeinschaft)', single: '' }[e.regime]),
        ...row('9', 'Testament oder Erbvertrag', { none: 'nein', will: 'ja, Testament', contract: 'ja, Erbvertrag' }[e.will]), ...row('10', 'Testamentsvollstrecker', e.executor ? 'ja' : ''), ...row('11', 'Name und Anschrift', e.executor),
      ]),
      ...section('Beteiligte', e.acquirers.flatMap((a, n) => row(String(20 + Math.min(3, Math.floor(n / 2))), `Anlage Erwerber Nr. ${n + 1}`, a.name || 'Erwerber'))),
      ...section('Land- und forstwirtschaftliches Vermögen, Grundvermögen, Betriebsvermögen, Anteile', land),
      ...section('Übriges Vermögen', other),
      ...section('Von Dritten außerhalb des Nachlasses erworben', r.assets.filter((v) => v.asset.via === 'contract' || v.asset.via === 'other').flatMap((v) => row('81', `${v.asset.to.map((p) => nameOf(e, p.who)).join(', ')}: ${v.name}`, v.value, true))),
      ...section('Schulden des Erblassers', [...list(['loan'], '87', '89'), ...list(['tax'], '92'), ...list(['other'], '95', '97')]),
      ...section('Erbfallkosten', [...costs('funeral', '99'), ...costs('grave', '100'), ...costs('graveCare', '101'), ...costs('settlement', '102'), ...costs('reimbursed', '103')]),
      ...section('Vermächtnisse, Auflagen, Pflichtteile', [
        ...given.flatMap((v) => row('106', `${v.asset.to.map((p) => nameOf(e, p.who)).join(', ')}: ${v.name}`, v.value, true)), ...list(['legacy'], '106'),
        ...(given.length || debts('legacy').length ? row('110', 'Summe', sum(given.map((v) => v.value)) + sum(debts('legacy').map((d) => debtValue(e, d, r))), true) : []),
        ...list(['compulsory'], '112', '114'), ...row('114a', 'Schulden hängen mit einzelnen Gegenständen zusammen', e.debts.some((d) => d.asset) ? `ja: ${e.debts.filter((d) => d.asset).map((d) => `${debtName(d)} (${r.assets.find((v) => v.asset.id === d.asset)?.name ?? ''})`).join(', ')}` : ''),
      ]),
      ...section('Schenkungen des Erblassers', e.acquirers.flatMap((a) => a.prior.map((p) => ({ a, p }))).flatMap(({ a, p }) => row('118', [a.name, p.label, formatDate(p.date), p.office].filter(Boolean).join(', '), p.value, true))),
    ],
  }
}

/** Requests that have no line of their own in the forms and go into the field for remarks. */
const requests = (e: Estate, a: Acquirer, r: AcquirerResult, line: string): FormRow[] => [
  ...row(line, 'Beschränkte Steuerpflicht (§ 2 Abs. 1 Nr. 3 ErbStG)', e.liability === 'limited' ? 'ja, nur Inlandsvermögen nach § 121 BewG' : ''),
  ...row(line, 'Antrag nach § 6 Abs. 2 oder § 15 Abs. 3 ErbStG', a.after.on ? `Verhältnis zum zuerst Verstorbenen: ${relations[a.after.relation]}` : ''),
  ...row(line, 'Gebundenes Vermögen vom zuerst Verstorbenen', a.after.on ? sum(r.pieces.filter((p) => e.assets.some((x) => x.id === p.asset && x.bound)).map((p) => p.value)) : 0),
  ...row(line, 'Anrechnung der Steuer des Vorerben (§ 6 Abs. 3 ErbStG)', Math.max(0, a.after.paid - a.after.kept)),
  ...row(line, 'Familienstiftung (§ 15 Abs. 2 ErbStG)', a.foundation === 'family' ? `Errichtung, entferntester Berechtigter: ${relations[a.relation]}` : a.foundation === 'later' ? 'Zustiftung' : ''),
  ...row(line, 'Anrechnung nach Auflösung einer Familienstiftung (§ 26 ErbStG)', a.dissolved.date && a.dissolved.tax ? `Steuer vom ${formatDate(a.dissolved.date)}: ${formatEuro(a.dissolved.tax)}` : ''),
  ...row(line, 'Erlass nach Bedarfsprüfung (§ 28a ErbStG), gesondert zu beantragen', r.remission?.amount),
]

function acquirerForm(e: Estate, a: Acquirer, r: AcquirerResult, n: number): EntryForm {
  const direct = (...via: Asset['via'][]) => r.pieces.filter((p) => p.asset && via.includes(e.assets.find((x) => x.id === p.asset)!.via) && e.assets.find((x) => x.id === p.asset)!.to.length)
  const total = (list: Piece[]) => sum(list.map((p) => p.value))
  const claims = (kind: 'legacy' | 'compulsory') => r.pieces.filter((p) => p.kind === kind)
  const own = (kinds: string[]) => e.debts.filter((d) => d.to.length && kinds.includes(d.kind) && shareOf(d.to, a.id) > 0)
  const other = [...direct('legacy', 'contract', 'other'), ...claims('legacy'), ...claims('compulsory')]
  const heir = a.num > 0
  return {
    form: 'Anlage Erwerber', about: `Nr. ${n + 1}, ${a.name || 'Erwerber'}`, sections: [
      ...section('Angaben zur Person', [
        ...row('2', 'Steuer-Identifikationsnummer', a.taxId), ...row('3', 'Name, Vorname', a.name), ...row('4', 'Geburtsdatum', formatDate(a.birthDate)), ...row('5', 'Straße, Hausnummer', a.street), ...row('6', 'Postleitzahl, Ort', a.city),
        ...row('7', 'Wohnsitzfinanzamt, Steuernummer', [a.taxOffice, a.taxNumber].filter(Boolean).join(', ')), ...row('12', 'Verwandtschaftsverhältnis zum Erblasser', relations[a.relation]),
        ...row('14', 'Versorgungsbezüge als Hinterbliebener', a.pensionValue ? `ja, Kapitalwert ${formatEuro(a.pensionValue)}` : ''), ...row('19', 'Ausgleichsforderung nach § 5 Abs. 1 ErbStG', r.gains), ...row('21', 'Gezahlte ausländische Erbschaftsteuer', a.foreignTax),
      ]),
      ...section('Erwerb durch Erbanfall', heir ? [
        ...row('23', 'Erbanteil', `${a.num}/${a.den}`), ...own(['loan', 'tax', 'other']).flatMap((d) => row('25', `Gesondert zu tragen: ${debtName(d)}`, d.value * shareOf(d.to, a.id))),
        ...own(['funeral', 'grave', 'graveCare', 'settlement']).flatMap((d) => row('27', `Eigene Erbfallkosten: ${debtName(d)}`, d.value * shareOf(d.to, a.id))), ...own(['legacy', 'compulsory']).flatMap((d) => row('29', `Gesondert zu tragen: ${debtName(d)}`, d.value * shareOf(d.to, a.id))),
      ] : []),
      ...section('Sonstige Erwerbe', other.length ? [
        ...row('33', 'Erwerb durch Vermächtnis', total([...direct('legacy'), ...claims('legacy')])), ...row('34', 'Vertrag zugunsten Dritter', total(direct('contract'))), ...row('35', 'Geltend gemachter Pflichtteil', total(claims('compulsory'))), ...row('36', 'Anderer sonstiger Erwerb', total(direct('other'))),
        ...row('38', 'Schulden dazu', sum(e.debts.filter((d) => d.asset && other.some((p) => p.asset === d.asset)).map((d) => d.value))),
        ...(heir ? [] : own(['funeral', 'grave', 'graveCare', 'settlement']).flatMap((d) => row('40', `Eigene Erbfallkosten: ${debtName(d)}`, d.value * shareOf(d.to, a.id)))),
        ...row('41', 'Darin enthaltener Hausrat', total(other.filter((p) => p.kind === 'household'))), ...row('42', 'Darin enthaltene andere bewegliche Gegenstände', total(other.filter((p) => p.kind === 'movables'))),
      ] : []),
      ...section('Schenkungen des Erblassers', [...row('48', 'Frühere Zuwendungen erhalten', a.prior.length ? 'ja' : 'nein'), ...a.prior.flatMap((p) => row('50', [p.label, formatDate(p.date), p.office].filter(Boolean).join(', '), p.value, true))]),
      ...section('Befreiungen und Anträge', [
        ...row('58', 'Pflege oder Unterhalt (§ 13 Abs. 1 Nr. 9 ErbStG)', a.care), ...row('58', a.otherReason || 'Weitere Befreiung nach § 13 ErbStG', a.otherExempt),
        ...row('58', 'Mehrfacher Erwerb desselben Vermögens (§ 27 ErbStG)', r.relief27 ? `Erwerb am ${formatDate(a.repeat.date)}, Steuer damals ${formatEuro(a.repeat.tax)}` : ''), ...row('58', 'Stundung für Wohngrundstücke (§ 28 Abs. 3 ErbStG), falls nötig', r.deferral.housing), ...requests(e, a, r, '58'),
      ]),
    ],
  }
}

/** Sheets for a family home, for let homes and for business property of one person. */
function reliefForms(e: Estate, a: Acquirer, r: AcquirerResult, all: EstateResult): EntryForm[] {
  const out: EntryForm[] = []
  let unit = 0
  for (const p of r.pieces) {
    const asset = e.assets.find((x) => x.id === p.asset)
    if (!asset) continue
    const place = e.properties.find((x) => x.id === asset.property)?.place || e.farms.find((x) => x.id === asset.farm)?.place || asset.detail || p.name
    const owed = e.debts.filter((d) => d.asset === asset.id)
    const debts = (label: string, line: string) => owed.flatMap((d) => row(line, `${label}: ${debtName(d)}`, debtValue(e, d, all) * shareOf(d.to.length ? d.to : asset.to.length ? asset.to : heirParts(e), a.id)))
    const inherited = e.kind === 'death' && !asset.to.length
    const more = !inherited ? '' : asset.takenBy === a.id ? 'ja, Übernahme bei der Teilung des Nachlasses' : 'nein'
    const whole = all.assets.find((v) => v.asset.id === asset.id)!
    const by = inherited ? 'Erbanfall' : 'sonstigen Erwerb'
    const base = [...row('1', 'Erwerber', a.name || 'Erwerber')]
    if (p.exemptions.some((x) => /Nr\. 4[bc]/.test(x.law ?? ''))) out.push({
      form: 'Anlage Steuerbefreiung Familienheim', about: `${a.name || 'Erwerber'}, ${p.name}`, sections: [{ title: 'Familienheim', rows: [...base, ...row('2', 'Lage', place), ...row('3', 'Wohn- und Nutzfläche des ganzen Objekts', `${german(asset.total)} m²`), ...row('3', 'Bisher vom Erblasser bewohnt', `${german(asset.home.area)} m²`), ...row('9', 'Vom Erwerber selbst genutzt', `${german(asset.home.area)} m²`), ...row('16', 'Grundbesitzwert', whole.value), ...row('18', 'Mehr als den Erbanteil erhalten', more), ...debts('Zusammenhängende Schuld', '25')] }],
    })
    if (p.exemptions.some((x) => x.law === '§ 13d ErbStG')) out.push({
      form: 'Anlage Steuerbefreiung für zu Wohnzwecken vermietete Grundstücke', about: `${a.name || 'Erwerber'}, ${p.name}`, sections: [{ title: 'Vermietete Wohnungen', rows: [...base, ...row('2', 'Erwerb durch', by), ...row('4', 'Lage', place), ...row('5', 'Wohn- und Nutzfläche des ganzen Objekts', `${german(asset.total)} m²`), ...row('5', 'Davon zu Wohnzwecken vermietet', `${german(asset.rented)} m²`), ...row('6', 'Grundbesitzwert', whole.value), ...row('8', 'Mehr als den Erbanteil erhalten', more), ...debts('Zusammenhängende Schuld', '15')] }],
    })
    if (!p.business) continue
    const b = p.business.input
    const favoured = r.relief.favoured[unit++]!
    if (b.option === 'none') continue
    const cash = b.cash
    out.push({
      form: 'Anlage Steuerentlastung für Unternehmensvermögen', about: `${a.name || 'Erwerber'}, ${p.name}`, sections: [
        { title: 'Begünstigungsfähiges Vermögen', rows: [...base, ...row('2', 'Erwerb durch', by), ...row(asset.kind === 'farm' ? '5' : asset.kind === 'shares' ? '13' : '8', [p.name, asset.detail].filter(Boolean).join(', '), p.business.whole, true), ...(asset.kind === 'shares' && b.sharePercent ? row('13', 'Beteiligung am Nennkapital', `${german(b.sharePercent)} %`) : []), ...debts('Zusammenhängende Schuld', asset.kind === 'farm' ? '6' : asset.kind === 'shares' ? '14' : '10'), ...row('15', 'Mehr als den Erbanteil erhalten', more)] },
        { title: 'Verwaltungsvermögen und Schulden', rows: [...row('21', 'Verwaltungsvermögen ohne Finanzmittel', b.adminAssets, true), ...row('22', 'Davon jung', b.youngAdmin, true), ...row('23', 'Finanzmittel', cash, true), ...row('24', 'Davon jung', b.youngCash, true), ...row('25', 'Schulden', b.debts, true), ...row('27', 'Anteil des Verwaltungsvermögens (Zeilen 21 und 23)', `${german(p.business.whole ? ((b.adminAssets + cash) / p.business.whole) * 100 : 0, 1, 1)} %`), ...row('', 'Zur Prüfung: begünstigtes Vermögen im Anteil', favoured, true)] },
        ...section('Anträge', [...row('32', 'Vorwegabschlag für Familienunternehmen', b.familyPercent ? `${german(b.familyPercent)} %` : ''), ...row('41', 'Optionsverschonung (§ 13a Abs. 10 ErbStG)', b.option === 'full' ? 'ja, gesondert beantragen' : 'nein'), ...row('44', 'Frühere Erwerbe begünstigten Vermögens', sum(a.prior.map((x) => x.favoured))), ...row('48', 'Abzugsbetrag früher in Anspruch genommen', a.deductionUsed ? 'ja' : ''), ...row('51', 'Stundung nach § 28 Abs. 1 ErbStG', a.deferralYears ? `${a.deferralYears} Jahre` : ''), ...row('59', 'Beschäftigte', b.employees ? String(b.employees) : ''), ...row('60', 'Ausgangslohnsumme', b.payroll)]),
      ],
    })
  }
  return out
}

function giftForms(e: Estate, a: Acquirer, r: AcquirerResult, all: EstateResult): EntryForm[] {
  const list = [...new Set(r.pieces.map((p) => p.asset))].flatMap((id) => {
    const v = all.assets.find((x) => x.asset.id === id)
    return v ? [{ asset: v.asset, name: v.name, value: sum(r.pieces.filter((p) => p.asset === id).map((p) => p.value)) }] : []
  })
  const { land, other } = assetRows('gift', list)
  const share = (d: Debt) => {
    const to = e.assets.find((x) => x.id === d.asset)?.to
    return debtValue(e, d, all) * shareOf(d.to.length ? d.to : to?.length ? to : heirParts(e), a.id)
  }
  const mine = e.debts.filter((d) => share(d) > 0)
  const costs = (kind: Debt['kind']) => sum(mine.filter((d) => d.kind === kind).map(share))
  const forms: EntryForm[] = [{
    form: 'Schenkungsteuererklärung, Mantelbogen', about: a.name, sections: [
      ...section('Zuwendung', [...row('2', 'Ausgeführt am', formatDate(e.date)), ...row('3', 'Notar, Urkunde', e.official ? e.place || 'beurkundet' : 'privatschriftlich, Vertrag beilegen')]),
      ...section('Schenker', personRows(e.giver, ['5', '6', '7', '8', '8'])), ...section('Beschenkter', personRows(a, ['10', '11', '12', '13', '13'])),
      ...section('Sonstige Angaben', [...row('15', 'Verwandtschaftsverhältnis zum Schenker', relations[a.relation]), ...row('17', 'Wer trägt die Schenkungsteuer', a.taxPaidByGiver ? 'Schenker' : 'Erwerber'), ...row('21', 'Gezahlte ausländische Schenkungsteuer', a.foreignTax), ...row('23', 'Weitere Schenkungen', a.prior.length ? 'ja, siehe Zeilen 92 bis 99' : 'nein')]),
      ...section('Land- und forstwirtschaftliches Vermögen, Grundvermögen, Betriebsvermögen, Anteile', land), ...section('Übriges Vermögen', other),
      ...section('Nebenkosten', [...row('90', 'Notar, Grundbuch, Handelsregister', costs('costs')), ...row('91', 'Steuerberatungskosten', costs('advice'))]),
      ...section('Vorschenkungen', a.prior.flatMap((p, n) => row(String(Math.min(99, 94 + n)), [p.label, formatDate(p.date), p.office].filter(Boolean).join(', '), p.value, true))),
      ...section('Bemerkungen, Anträge', [
        ...r.pieces.flatMap((p) => p.exemptions.map((x) => ({ p, x }))).flatMap(({ p, x }) => row('101', `${p.name}: ${x.label} (${x.law})`, -x.amount!)),
        ...row('101', 'Verschonung für Betriebsvermögen (§§ 13a bis 13c ErbStG)', r.relief.exempt), ...row('101', a.otherReason || 'Weitere Befreiung nach § 13 ErbStG', a.otherExempt), ...requests(e, a, r, '101'),
      ]),
    ],
  }]
  // Annex for debts and conditions: total and the group of the asset each belongs to.
  const group = (d: Debt): number => {
    const v = all.assets.find((x) => x.asset.id === d.asset)
    if (!v) return 7
    const p = r.pieces.find((x) => x.asset === v.asset.id)
    return v.asset.kind === 'business' ? 0 : v.asset.kind === 'farm' ? 1 : v.asset.kind === 'shares' ? 2 : p?.exemptions.some((x) => x.law === '§ 13d ErbStG') ? 3 : p?.exemptions.some((x) => x.law?.includes('4a')) ? 4 : p?.exempt ? 5 : 6
  }
  const groups = ['Betriebsvermögen', 'Land- und Forstwirtschaft', 'Anteile an Kapitalgesellschaften', 'Vermietete Wohnungen (§ 13d ErbStG)', 'Familienheim (§ 13 Abs. 1 Nr. 4a ErbStG)', 'Anderes begünstigtes Vermögen', 'Nicht begünstigtes Vermögen', 'Alle erworbenen Gegenstände']
  const block = (title: string, kinds: Debt['kind'][], line: number, total: number, first: number) => {
    const rows = mine.filter((d) => kinds.includes(d.kind))
    return section(title, rows.length ? [
      ...rows.flatMap((d) => row(String(line), [debtName(d), d.creditor].filter(Boolean).join(', ') + (d.right ? `, Jahreswert ${formatEuro(d.right.yearly)}` : ''), share(d), true)),
      ...(total === line ? [] : row(String(total), 'Gesamtwert', sum(rows.map(share)), true)), ...groups.flatMap((g, n) => row(String(first + n), `Davon zu: ${g}`, sum(rows.filter((d) => group(d) === n).map(share)))),
    ] : [])
  }
  const annex = [...block('Übernommene Verbindlichkeiten', ['assumed', 'loan', 'tax', 'other'], 2, 2, 3), ...block('Gegenleistungen', ['consideration'], 12, 12, 13), ...block('Leistungsauflagen', ['annuity'], 22, 26, 27), ...block('Nutzungs- und Duldungsauflagen', ['usufruct'], 36, 44, 45)]
  if (annex.length) forms.push({ form: 'Anlage Gegenleistungen und Auflagen', about: a.name, sections: annex })
  return forms
}

/** Data for the separate valuation of land and businesses (§ 151 BewG). */
function valueForm(e: Estate, r: EstateResult): EntryForm[] {
  const part = (a: Asset) => `${german((a.num / (a.den || 1)) * 100, 0, 2)} %`
  const land = r.assets.filter((v) => ['land', 'farm'].includes(v.asset.kind) && v.asset.place === 'domestic')
  const firms = r.assets.filter((v) => ['business', 'shares'].includes(v.asset.kind) && v.asset.place === 'domestic')
  const sections = [
    ...land.map((v) => {
      const p = e.properties.find((x) => x.id === v.asset.property)
      const f = e.farms.find((x) => x.id === v.asset.farm)
      const value = p ? r.properties[p.id]?.value : f ? r.farms[f.id]?.value : v.asset.value
      return { title: `A. Grundbesitz: ${v.name}`, rows: [
        ...row('Spalte 1', 'Lage und Größe', [p?.place ?? f?.place ?? v.asset.detail, p?.register ?? f?.register, p?.area ? `${german(p.area)} m²` : ''].filter(Boolean).join(', ')), ...row('Spalte 2', 'Grundstücksart', p ? landKinds[p.kind] : v.asset.kind === 'farm' ? 'Land- und forstwirtschaftlicher Grundbesitz' : 'Grundstück'),
        ...row('Spalte 3', 'Lagefinanzamt', p?.taxOffice || f?.taxOffice), ...row('Spalte 5', 'Bodenrichtwert', p?.landValue ? `${formatEuro(p.landValue)} je m²` : ''), ...row('Spalte 6', 'Geschätzter Wert des ganzen Grundstücks', value ?? 0), ...row('Spalte 7', 'Anteil', part(v.asset)),
      ] }
    }),
    ...firms.map((v) => ({ title: `B. Betriebsvermögen: ${v.name}`, rows: [...row('Spalte 2', 'Art und Name', [v.asset.kind === 'shares' ? 'Nicht notierte Anteile' : 'Betriebsvermögen', v.name].join(', ')), ...row('Spalte 3', 'Finanzamt, Steuernummer', v.asset.detail), ...row('Spalte 4', 'Gesamtwert', v.asset.value), ...row('Spalte 4', 'Anteil', part(v.asset))] })),
  ]
  return sections.length ? [{ form: 'Anlage Angaben zu Bedarfswerten', about: '', sections }] : []
}

/** Notice of the acquisition, § 30 Abs. 4 ErbStG, in the order of the form of the states. */
export function noticeOf(e: Estate, a: Acquirer, r: AcquirerResult): { title: string; rows: [string, string][] }[] {
  const person = (p: Person): [string, string][] => ([['Name', p.name], ['Geburtsdatum', formatDate(p.birthDate)], ['Steuer-Identifikationsnummer', p.taxId], ['Anschrift', [p.street, p.city].filter(Boolean).join(', ')], ['Finanzamt, Steuernummer', [p.taxOffice, p.taxNumber].filter(Boolean).join(', ')]] as [string, string][])
  const death = e.kind === 'death'
  if (e.periodic) return [
    { title: 'Familienstiftung', rows: person(a).filter(([, v]) => v) }, { title: 'Vermögen am Stichtag', rows: r.pieces.map((p) => [p.name, formatEuro(p.value)]) },
    ...(e.debts.length ? [{ title: 'Schulden', rows: e.debts.map((d): [string, string] => [debtName(d), formatEuro(d.value)]) }] : []),
  ]
  const why = [a.num > 0 && death ? 'Erbanfall' : '', ...r.pieces.map((p) => (p.kind === 'compulsory' ? 'Pflichtteil' : p.kind === 'legacy' ? 'Vermächtnis' : { estate: '', legacy: 'Vermächtnis', contract: 'Vertrag zugunsten Dritter', other: 'Sonstiger Erwerb' }[e.assets.find((x) => x.id === p.asset)!.via]))].filter(Boolean)
  return [
    { title: death ? 'Erblasser' : 'Schenker', rows: [...person(e.giver), ...(death ? ([['Todestag', formatDate(e.date)], ['Sterbeort', e.place]] as [string, string][]) : [])] },
    { title: 'Erwerber', rows: [...person(a), a.foundation === 'none' ? [`Verhältnis zum ${death ? 'Erblasser' : 'Schenker'}`, relations[a.relation]] : ['Familienstiftung', a.foundation === 'later' ? 'Zustiftung' : `Errichtung, entferntester Berechtigter: ${relations[a.relation]}`], ['Steuerpflicht', e.liability === 'limited' ? 'beschränkt, Schenker oder Erblasser und Erwerber leben im Ausland' : '']] },
    { title: death ? 'Rechtsgrund' : 'Ausführung', rows: death ? [['Erworben durch', [...new Set(why)].join(', ')]] : [['Ausgeführt am', formatDate(e.date)], ['Schenkungsteuer trägt', a.taxPaidByGiver ? 'der Schenker' : 'der Erwerber']] },
    { title: 'Frühere Zuwendungen', rows: a.prior.length ? a.prior.map((p) => [[p.label, formatDate(p.date)].filter(Boolean).join(', ') || 'Zuwendung', [formatEuro(p.value), p.office].filter(Boolean).join(', ')]) : [['Frühere Zuwendungen', 'keine']] },
    { title: 'Gegenstand und Wert des Erwerbs', rows: r.pieces.map((p) => [p.name, formatEuro(p.value)]) },
    ...(e.debts.length && death ? [{ title: 'Nachlassverbindlichkeiten', rows: e.debts.map((d): [string, string] => [debtName(d), formatEuro(d.value)]) }] : []),
  ].map((s) => ({ ...s, rows: (s.rows as [string, string][]).filter(([, v]) => v) }))
}

/** Entry aid in the order of the official forms. */
export function entryAid(e: Estate, r: EstateResult): EntryForm[] {
  const pairs = r.acquirers.map((x, n) => ({ x, n, a: e.acquirers.find((y) => y.id === x.id)! }))
  if (e.periodic) return pairs.flatMap(({ x, a }) => [
    { form: 'Angaben zur Ersatzerbschaftsteuer', about: a.name, sections: [
      ...section('Stiftung', [...row('', 'Steuer entstanden am', formatDate(e.date)), ...row('', 'Name', a.name), ...row('', 'Straße, Hausnummer', a.street), ...row('', 'Postleitzahl, Ort', a.city), ...row('', 'Finanzamt, Steuernummer', [a.taxOffice, a.taxNumber].filter(Boolean).join(', '))]),
      ...section('Vermögen', x.pieces.flatMap((p) => row('', p.name, p.value, true))), ...section('Schulden', e.debts.flatMap((d) => row('', [debtName(d), d.creditor].filter(Boolean).join(', '), debtValue(e, d, r), true))),
      ...section('Befreiungen und Anträge', [...row('', 'Verschonung für Betriebsvermögen (§ 13a Abs. 11 ErbStG)', x.relief.exempt), ...row('', 'Doppelter Freibetrag (§ 15 Abs. 2 Satz 3 ErbStG)', 'ja'), ...row('', 'Zahlung in 30 Jahresbeträgen (§ 24 ErbStG), falls gewünscht', x.annuity)]),
    ] },
    ...reliefForms(e, a, x, r).filter((f) => f.form.includes('Unternehmensvermögen')),
  ]).concat(valueForm(e, r))
  const forms = e.kind === 'death'
    ? [estateForm(e, r), ...pairs.map(({ x, a, n }) => acquirerForm(e, a, x, n)), ...pairs.flatMap(({ x, a }) => reliefForms(e, a, x, r))]
    : pairs.flatMap(({ x, a }) => [...giftForms(e, a, x, r), ...reliefForms(e, a, x, r).filter((f) => f.form.includes('Unternehmensvermögen'))])
  return [...forms, ...valueForm(e, r)]
}
