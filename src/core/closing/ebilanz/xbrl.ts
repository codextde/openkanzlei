import { type Cents } from '../../money.ts'
import { el, type XmlNode, type XmlValue } from '../../xml.ts'
import { incomeKinds, type Master, revisions } from './master.ts'
import type { Ebilanz, PartnerLine } from './model.ts'
import type { Taxonomy } from './taxonomy.ts'

const gcd = 'de-gcd:genInfo'
const gaap = 'de-gaap-ci'
const nil = { 'xsi:nil': 'true' }
const amount = (cents: Cents) => (cents / 100).toFixed(2)

const text = (tag: string, value: string | null | undefined | boolean): XmlNode => {
  const content = typeof value === 'boolean' ? String(value) : value?.trim()
  return content ? el(tag, { contextRef: 'D' }, content) : el(tag, { contextRef: 'D', ...nil })
}
/** Tuple that holds one of its children: the chosen one with its text. */
const choice = (tag: string, child: string | null, label = ''): XmlNode => (child ? el(tag, null, el(`${tag}.${child}`, { contextRef: 'D' }, label)) : el(tag, nil))

const partNames: Record<string, string> = {
  L: 'Lagebericht', B: 'Bilanz', BVV: 'Steuerlicher Betriebsvermögensvergleich', EB: 'Eröffnungsbilanz ohne GuV', GuV: 'GuV', BAL: 'Anlagenspiegel (brutto)', EV: 'Ergebnisverwendung',
  STU: 'steuerliche Überleitungsrechnung', KS: 'Kontensalden zu einer oder mehreren Positionen', SGE: 'steuerliche Gewinnermittlung', SGEP: 'steuerliche Gewinnermittlung bei Feststellungsverfahren', KKE: 'Kapitalkontenentwicklung für Personenhandelsgesellschaften',
}

function masterData(m: Master, e: Ebilanz, taxonomy: Taxonomy): XmlValue[] {
  const id = `${gcd}.report.id`
  const company = `${gcd}.company.id`
  const applies = (part: string) => (part === 'EV' ? e.form !== 'EU' : part === 'SGE' || part === 'SGEP' ? e.form !== 'KSt' : part === 'KKE' ? e.form === 'PG' || e.form === 'MU' : part !== 'L')
  const number = (kind: string, value: string | null) => text(`${company}.idNo.type.companyId.${kind}`, value)
  const group = m.partnership
  return [
    text(`${gcd}.doc.id.generationDate`, m.created),
    el(`${id}.reportStatus`, null, text(`${id}.reportStatus.reportStatus.${m.final ? 'E' : 'V'}`, m.final ? 'endgültig' : 'vorläufig')),
    el(`${id}.revisionStatus`, null, text(`${id}.revisionStatus.revisionStatus.${m.revision}`, revisions[m.revision])),
    el(
      `${id}.reportElement`, null,
      ...Object.keys(partNames).filter(applies).map((part) => text(`${id}.reportElement.reportElements.${part}`, e.parts.includes(part) ? partNames[part] : null)),
    ),
    taxonomy.version === '6.9' && text(`${id}.reportElement.reportElements.transmissionNotYetPossible`, null),
    el(`${id}.statementType`, null, text(`${id}.statementType.statementType.E`, 'Jahresabschluss')),
    e.form === 'PG' && el(`${id}.statementType.tax`, null, text(`${id}.statementType.tax.statementTypeTax.GHB`, 'Gesamthandsbilanz')),
    group && el(`${id}.statementType.tax`, null, text(`${id}.statementType.tax.statementTypeTax.${group.kind}`, group.kind === 'SB' ? 'Sonderbilanz' : 'Ergänzungsbilanz')),
    group && el(`${id}.accordingTo`, null, text(`${id}.accordingTo.name`, group.name),
      el(`${id}.accordingTo.idNo`, null, number('ST13', group.taxNumber), group.businessId && number('STWID', group.businessId), number('BF4', group.taxOffice)), text(`${id}.accordingTo.yearEnd`, group.end)),
    text(`${id}.incomeStatementendswithBalProfit`, e.parts.includes('EV')),
    el(`${id}.accountingStandard`, null, text(`${id}.accountingStandard.accountingStandard.${e.standard}`, { HAOE: 'deutsches Handelsrecht (Einheitsbilanz)', HGBM: 'deutsches Handelsrecht', AO: 'deutsches Steuerrecht' }[e.standard])),
    choice(`${id}.specialAccountingStandard`, 'K', 'Kerntaxonomie'),
    el(`${id}.incomeStatementFormat`, null, text(`${id}.incomeStatementFormat.incomeStatementFormat.GKV`, 'Gesamtkostenverfahren')),
    el(`${id}.consolidationRange`, null, text(`${id}.consolidationRange.consolidationRange.EA`, 'Einzelabschluss')),
    text(`${gcd}.report.period.fiscalYearBegin`, m.start), text(`${gcd}.report.period.fiscalYearEnd`, m.end), text(`${gcd}.report.period.balSheetClosingDate`, m.end),
    text(`${gcd}.report.period.fiscalPreviousYearBegin`, m.previous?.start), text(`${gcd}.report.period.fiscalPreviousYearEnd`, m.previous?.end), text(`${gcd}.report.period.balSheetClosingDatePreviousYear`, m.previous?.end),
    text(`${company}.name`, m.name),
    el(`${company}.legalStatus`, null, text(`${company}.legalStatus.legalStatus.${m.legal.code}`, m.legal.label)),
    text(`${company}.location.street`, m.street), text(`${company}.location.houseNo`, m.houseNo), text(`${company}.location.zipCode`, m.zip), text(`${company}.location.city`, m.city), text(`${company}.location.country`, 'Deutschland'),
    el(`${company}.idNo`, null, number('ST13', m.taxNumber), number('STID', m.taxId), number('STWID', m.businessId), number('BF4', m.taxOffice)),
    text(`${company}.business`, m.business),
    choice(`${company}.incomeClassification`, m.income, incomeKinds[m.income]),
    e.form === 'PG' && text(`${company}.optionKStGs1a`, m.option1a),
    el(`${company}.entityWithTaxablePurposeBusiness`, null, text(`${company}.entityWithTaxablePurposeBusiness.${m.legal.code === 'GK' ? 'publicLaw' : e.form === 'KSt' ? 'normal' : 'merchantVesselsInInternationalTraffic'}`, null)),
    el(`${company}.domesticBranchOfForeignCompany`, null, text(`${company}.domesticBranchOfForeignCompany.other`, null)),
    ...(e.form === 'EU' ? [] : m.partners).map((p, index) => partner(p, index, e.form === 'PG' || e.form === 'MU')),
  ]
}

function partner(p: Master['partners'][number], index: number, business: boolean): XmlNode {
  const s = `${gcd}.company.id.shareholder`
  const person = { natural: ['NPP', 'natürliche Person (Privatvermögen)'], corporation: ['KOER', 'Körperschaft'], partnership: ['PG', 'Personengesellschaft'] }[p.person] as [string, string]
  const [kind, name] = p.person === 'natural' && business ? (['NPB', 'natürliche Person (Betriebsvermögen)'] as const) : person
  return el(
    s, null,
    text(`${s}.name`, p.name),
    p.firstName && text(`${s}.FirstName`, p.firstName),
    text(`${s}.id`, p.key),
    business && choice(`${s}.group`, p.liability === 'limited' ? 'limPartner' : 'genPartnerFullyLiable', p.liability === 'limited' ? 'Kommanditist' : 'Vollhafter'),
    business && el(`${s}.currentnumber`, { contextRef: 'D', unitRef: 'pure', decimals: '0' }, p.number ?? index + 1),
    text(`${s}.taxnumber`, p.taxNumber), text(`${s}.taxid`, p.taxId), text(`${s}.WID`, p.businessId),
    el(`${s}.legalStatus`, null, text(`${s}.legalStatus.legalStatus.${kind}`, name)),
    el(`${s}.ShareDivideKey`, null, text(`${s}.ShareDivideKey.numerator`, String(p.numerator)), text(`${s}.ShareDivideKey.denominator`, String(p.denominator))),
    business && text(`${s}.SpecialBalanceRequired`, p.specialBalance), business && text(`${s}.extensionRequired`, p.supplementaryBalance),
  )
}

const money = (tag: string, contextRef: string, cents: Cents) => el(`${gaap}:${tag}`, { contextRef, unitRef: 'EUR', decimals: '2' }, amount(cents))

function accountProofs(e: Ebilanz, taxonomy: Taxonomy): XmlNode[] {
  const field = (name: string) => `${gaap}:detailedInformation.accountbalances.${name}`
  return e.proofs.map((p) =>
    el(
      `${gaap}:detailedInformation.accountBalances`, null,
      text(field('positionName'), `${gaap}:${p.element}`), text(field('accountNumber'), p.nr), text(field('accountDescription'), p.nr || taxonomy.version === '6.9' ? p.name : null),
      money('detailedInformation.accountbalances.amount', 'D', p.amount),
      taxonomy.version !== '6.9' && text(field('notPossible'), !p.nr),
    ))
}

function reconciliation(e: Ebilanz): XmlNode[] {
  const line = (kind: 'bsAss' | 'bsEqLiab' | 'isChangeNetIncome', id: string, field: string, cents: Cents) =>
    el(`${gaap}:hbst.transfer.${kind}`, null, text(`${gaap}:hbst.transfer.${kind}.name`, `${gaap}:${id}`), money(`hbst.transfer.${kind}.${field}`, 'D', cents))
  return e.transfers.map((t) => {
    const rows = [...t.current.map(([id, cents]) => ({ id, cents, field: 'changeValueActualPeriod' })), ...t.previous.map(([id, cents]) => ({ id, cents, field: 'changeValuePreviousPeriod' }))]
    const of = (prefix: string, kind: Parameters<typeof line>[0]) => rows.filter((r) => r.id === prefix || r.id.startsWith(`${prefix}.`)).map((r) => line(kind, r.id, r.field, r.cents))
    return el(
      `${gaap}:hbst.transfer`, null,
      choice(`${gaap}:hbst.transfer.kind`, 'changeValue', t.title),
      ...of('bs.ass', 'bsAss'), ...of('bs.eqLiab', 'bsEqLiab'), ...of('is.netIncome', 'isChangeNetIncome'),
    )
  })
}

const accountKinds = 'table.kke.allKindsOfEquityAccounts'
const yearEnd = 'table.kke.sumEquityAccounts.sumYearEnd'
/** Capital accounts per partner: every line also for the group of partners and for all kinds of accounts. */
function capitalAccounts(lines: PartnerLine[]): { contexts: { id: string; member: string; key: string }[]; facts: XmlNode[] } {
  const totals = new Map<string, { member: string; key: string; line: Omit<PartnerLine, 'key' | 'liability' | 'kind'> }>()
  for (const line of lines) {
    const group = `${accountKinds}.${line.liability}Partners`
    for (const member of [accountKinds, group, `${group}.${line.kind}`]) {
      const id = `K${line.key}_${member.slice(accountKinds.length + 1).replace(/\./g, '_') || 'alle'}`
      const known = totals.get(id)?.line ?? { opening: 0, deposits: 0, withdrawals: 0, transfers: 0, share: 0 }
      totals.set(id, {
        member, key: line.key,
        line: { opening: known.opening + line.opening, deposits: known.deposits + line.deposits, withdrawals: known.withdrawals + line.withdrawals, transfers: known.transfers + line.transfers, share: known.share + line.share },
      })
    }
  }
  const facts = [...totals].flatMap(([id, { line }]) => {
    const parts: [string, Cents][] = [['begin', line.opening], ['deposits', line.deposits], ['withdrawals', line.withdrawals], ['incomeShare', line.share], ['capitalMovements', line.transfers]]
    return [
      money(yearEnd, id, line.opening + line.deposits - line.withdrawals + line.transfers + line.share),
      ...parts.map(([name, cents]) => (cents || name === 'begin' ? money(`${yearEnd}.${name}`, id, cents) : el(`${gaap}:${yearEnd}.${name}`, { contextRef: id, unitRef: 'EUR', ...nil }))),
      ...['capAdjust6bRes', 'capitalAdjustmentOther'].map((name) => el(`${gaap}:${yearEnd}.${name}`, { contextRef: id, unitRef: 'EUR', ...nil })),
    ]
  })
  return { contexts: [...totals].map(([id, { member, key }]) => ({ id, member, key })), facts }
}

/** XBRL instance for taxonomies 6.x. Version 7 replaces tuples by dimensions and needs a writer of its own. */
export function writeInstance(e: Ebilanz, m: Master, taxonomy: Taxonomy): XmlNode {
  const { date } = taxonomy
  const base = 'http://www.xbrl.de/taxonomies'
  const entity = () => el('xbrli:entity', null, el('xbrli:identifier', { scheme: 'http://www.rzf-nrw.de/Steuernummer' }, m.taxNumber || '0000000000000'))
  const schema = (module: string, shell: string) => el('link:schemaRef', { 'xlink:type': 'simple', 'xlink:href': `${base}/de-${module}-${date}/de-${module}-${date}-${shell}.xsd` })
  const duration = () => el('xbrli:period', null, el('xbrli:startDate', null, m.start), el('xbrli:endDate', null, m.end))
  const capital = e.form === 'PG' ? capitalAccounts(e.partners) : { contexts: [], facts: [] }
  const position = new Map(taxonomy.positions.map((p) => [p.id, p]))
  const context = (id: string) => (position.get(id)?.period === 'instant' ? 'I' : 'D')
  const facts = taxonomy.positions.filter((p) => p.statement !== 'gcd' && (e.values.has(p.id) || e.nil.has(p.id)))
  return el(
    'xbrli:xbrl',
    {
      'xmlns:xbrli': 'http://www.xbrl.org/2003/instance', 'xmlns:link': 'http://www.xbrl.org/2003/linkbase', 'xmlns:xlink': 'http://www.w3.org/1999/xlink', 'xmlns:xsi': 'http://www.w3.org/2001/XMLSchema-instance',
      'xmlns:iso4217': 'http://www.xbrl.org/2003/iso4217', ...(capital.contexts.length ? { 'xmlns:xbrldi': 'http://xbrl.org/2006/xbrldi' } : {}),
      'xmlns:de-gcd': `${base}/de-gcd-${date}`, 'xmlns:de-gaap-ci': `${base}/de-gaap-ci-${date}`,
    },
    schema('gcd', 'shell'), schema('gaap-ci', 'shell-fiscal'),
    el('xbrli:context', { id: 'I' }, entity(), el('xbrli:period', null, el('xbrli:instant', null, m.end))),
    el('xbrli:context', { id: 'D' }, entity(), duration()),
    ...capital.contexts.map((c) =>
      el('xbrli:context', { id: c.id }, entity(), duration(), el('xbrli:scenario', null,
        el('xbrldi:explicitMember', { dimension: `${gaap}:dim_kindsOfEquityAccounts` }, `${gaap}:${c.member}`),
        el('xbrldi:explicitMember', { dimension: `${gaap}:dim_taxTrans` }, `${gaap}:dim_${e.standard === 'HGBM' ? 'comBal' : 'taxBal'}`),
        el('xbrldi:typedMember', { dimension: `${gaap}:dim_partnerKey` }, el(`${gaap}:dim_keyType`, null, c.key))))),
    el('xbrli:unit', { id: 'EUR' }, el('xbrli:measure', null, 'iso4217:EUR')),
    (e.form === 'PG' || e.form === 'MU') && el('xbrli:unit', { id: 'pure' }, el('xbrli:measure', null, 'xbrli:pure')),
    ...masterData(m, e, taxonomy),
    ...facts.map((p) => (e.values.has(p.id) ? money(p.id, context(p.id), e.values.get(p.id)!) : el(`${gaap}:${p.id}`, { contextRef: context(p.id), unitRef: 'EUR', ...nil }))),
    ...capital.facts,
    ...reconciliation(e),
    ...accountProofs(e, taxonomy),
  )
}

/** User data for ELSTER; envelope, encryption and signature are added on sending. */
export const elsterPayload = (instance: XmlNode, end: string): XmlNode =>
  el('ebilanz:EBilanz', { version: '000002', 'xmlns:ebilanz': 'http://rzf.fin-nrw.de/RMS/EBilanz/2016/XMLSchema' }, el('ebilanz:stichtag', null, end.replaceAll('-', '')), instance)
