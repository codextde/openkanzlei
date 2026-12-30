import { type Cents, sum } from '../../money.ts'
import type { AccountBalance, LegalGroup, ReportAccount } from '../../reports/statements.ts'

interface Row {
  id: string
  no: string
  label: string
  /** 0: main heading, 1: group, 2: position, 3: part of the position above ("davon"). */
  level: 0 | 1 | 2 | 3
  /** P&L only: adds to the result or reduces it. */
  sign?: 1 | -1
  /** Adds up the rows before it that carry amounts, from this row on. */
  from?: string
}
const row = (id: string, no: string, label: string, level: Row['level'] = 2, more: Partial<Row> = {}): Row => ({ id, no, label, level, ...more })

/** Annex 1 of the Pflege-Buchführungsverordnung, assets. */
const assets: Row[] = [
  row('a.a', 'A.', 'Anlagevermögen', 0),
  row('a.a1', 'I.', 'Immaterielle Vermögensgegenstände', 1),
  row('a.a1.1', '1.', 'Selbst geschaffene gewerbliche Schutzrechte und ähnliche Rechte und Werte'), row('a.a1.2', '2.', 'Entgeltlich erworbene Konzessionen, Schutzrechte, ähnliche Rechte und Lizenzen'),
  row('a.a1.3', '3.', 'Geschäfts- oder Firmenwert'), row('a.a1.4', '4.', 'Geleistete Anzahlungen'),
  row('a.a2', 'II.', 'Sachanlagen', 1),
  row('a.a2.1', '1.', 'Grundstücke mit Betriebsbauten, auch auf fremden Grundstücken'), row('a.a2.2', '2.', 'Grundstücke mit Wohnbauten, auch auf fremden Grundstücken'), row('a.a2.3', '3.', 'Grundstücke ohne Bauten'),
  row('a.a2.4', '4.', 'Technische Anlagen'), row('a.a2.5', '5.', 'Einrichtungen und Ausstattungen ohne Fahrzeuge'), row('a.a2.6', '6.', 'Fahrzeuge'), row('a.a2.7', '7.', 'Geleistete Anzahlungen und Anlagen im Bau'),
  row('a.a3', 'III.', 'Finanzanlagen', 1),
  row('a.a3.1', '1.', 'Anteile an verbundenen Unternehmen'), row('a.a3.2', '2.', 'Ausleihungen an verbundene Unternehmen'), row('a.a3.3', '3.', 'Beteiligungen'),
  row('a.a3.4', '4.', 'Ausleihungen an Unternehmen, mit denen ein Beteiligungsverhältnis besteht'), row('a.a3.5', '5.', 'Wertpapiere des Anlagevermögens'), row('a.a3.6', '6.', 'Sonstige Finanzanlagen'),
  row('a.b', 'B.', 'Umlaufvermögen', 0),
  row('a.b1', 'I.', 'Vorräte', 1), row('a.b1.1', '1.', 'Roh-, Hilfs- und Betriebsstoffe'), row('a.b1.2', '2.', 'Geleistete Anzahlungen'),
  row('a.b2', 'II.', 'Forderungen und sonstige Vermögensgegenstände', 1),
  row('a.b2.1', '1.', 'Forderungen aus Lieferungen und Leistungen'), row('a.b2.2', '2.', 'Forderungen an Gesellschafter oder Träger der Einrichtung'), row('a.b2.3', '3.', 'Forderungen gegen verbundene Unternehmen'),
  row('a.b2.4', '4.', 'Forderungen gegen Unternehmen, mit denen ein Beteiligungsverhältnis besteht'), row('a.b2.5', '5.', 'Forderungen aus öffentlicher Förderung'), row('a.b2.6', '6.', 'Forderungen aus nicht-öffentlicher Förderung'),
  row('a.b2.7', '7.', 'Eingefordertes, noch nicht eingezahltes Kapital'), row('a.b2.8', '8.', 'Sonstige Vermögensgegenstände'),
  row('a.b3', 'III.', 'Wertpapiere des Umlaufvermögens', 1), row('a.b4', 'IV.', 'Kassenbestand, Guthaben bei Kreditinstituten und Schecks', 1),
  row('a.c', 'C.', 'Ausgleichsposten', 0), row('a.c1', '1.', 'Ausgleichsposten aus Darlehensförderung'), row('a.c2', '2.', 'Ausgleichsposten für Eigenmittelförderung'),
  row('a.d', 'D.', 'Rechnungsabgrenzungsposten', 0), row('a.e', 'E.', 'Aktive latente Steuern', 0), row('a.f', 'F.', 'Aktiver Unterschiedsbetrag aus der Vermögensverrechnung', 0), row('a.g', 'G.', 'Nicht durch Eigenkapital gedeckter Fehlbetrag', 0),
]
const debts: Row[] = [
  row('p.a', 'A.', 'Eigenkapital', 0),
  row('p.a1', '1.', 'Gezeichnetes oder festgesetztes Kapital'), row('p.a2', '2.', 'Kapitalrücklagen'), row('p.a3', '3.', 'Gewinnrücklagen'), row('p.a4', '4.', 'Gewinnvortrag, Verlustvortrag'), row('p.a5', '5.', 'Jahresüberschuss, Jahresfehlbetrag'),
  row('p.b', 'B.', 'Sonderposten aus Zuschüssen und Zuweisungen zur Finanzierung des Sachanlagevermögens', 0),
  row('p.b1', '1.', 'Sonderposten aus öffentlichen Fördermitteln für Investitionen'), row('p.b2', '2.', 'Sonderposten aus nicht-öffentlicher Förderung für Investitionen'),
  row('p.c', 'C.', 'Rückstellungen', 0),
  row('p.d', 'D.', 'Verbindlichkeiten', 0),
  row('p.d1', '1.', 'Verbindlichkeiten aus Lieferungen und Leistungen'), row('p.d2', '2.', 'Verbindlichkeiten gegenüber Kreditinstituten'), row('p.d3', '3.', 'Erhaltene Anzahlungen'), row('p.d4', '4.', 'Verbindlichkeiten gegenüber Gesellschaftern oder dem Träger der Einrichtung'),
  row('p.d5', '5.', 'Verbindlichkeiten gegenüber verbundenen Unternehmen'), row('p.d6', '6.', 'Verbindlichkeiten gegenüber Unternehmen, mit denen ein Beteiligungsverhältnis besteht'),
  row('p.d7', '7.', 'Verbindlichkeiten aus öffentlichen Fördermitteln für Investitionen'), row('p.d8', '8.', 'Verbindlichkeiten aus nicht-öffentlicher Förderung für Investitionen'), row('p.d9', '9.', 'Sonstige Verbindlichkeiten'), row('p.d10', '10.', 'Verwahrgeldkonto'),
  row('p.e', 'E.', 'Ausgleichsposten aus Darlehensförderung', 0), row('p.f', 'F.', 'Rechnungsabgrenzungsposten', 0), row('p.g', 'G.', 'Passive latente Steuern', 0),
]
const plus = { sign: 1 } as const
const minus = { sign: -1 } as const
/** Annex 2, profit and loss. */
const profit: Row[] = [
  row('g1', '1.', 'Erträge aus Pflege (ambulant, teil- und vollstationär, Kurzzeit)', 2, plus), row('g2', '2.', 'Erträge aus Unterkunft und Verpflegung', 2, plus), row('g3', '3.', 'Erträge aus Zusatzleistungen und Transportleistungen', 2, plus),
  row('g4', '4.', 'Erträge aus gesonderter Berechnung von Investitionskosten', 2, plus), row('g4a', '4a.', 'Übrige Umsatzerlöse nach § 277 Abs. 1 HGB', 2, plus), row('g5', '5.', 'Zuweisungen und Zuschüsse zu Betriebskosten', 2, plus),
  row('g6', '6.', 'Bestandsveränderung', 2, plus), row('g7', '7.', 'Andere aktivierte Eigenleistungen', 2, plus), row('g8', '8.', 'Sonstige betriebliche Erträge', 2, plus),
  row('g9a', '9a.', 'Löhne und Gehälter', 2, minus), row('g9b', '9b.', 'Sozialabgaben, Altersversorgung und sonstige Aufwendungen', 2, minus),
  row('g10a', '10a.', 'Lebensmittel', 2, minus), row('g10b', '10b.', 'Aufwendungen für Zusatzleistungen', 2, minus), row('g10c', '10c.', 'Wasser, Energie, Brennstoffe', 2, minus), row('g10d', '10d.', 'Wirtschafts- und Verwaltungsbedarf', 2, minus),
  row('g11', '11.', 'Aufwendungen für zentrale Dienstleistungen', 2, minus), row('g12', '12.', 'Steuern, Abgaben, Versicherungen', 2, minus), row('g13', '13.', 'Sachaufwendungen für Hilfs- und Nebenbetriebe', 2, minus), row('g14', '14.', 'Mieten, Pacht, Leasing', 2, minus),
  row('z1', '', 'Zwischenergebnis', 1, { from: 'g1' }),
  row('g15', '15.', 'Erträge aus der Förderung von Investitionen', 2, plus), row('g16', '16.', 'Erträge aus der Auflösung von Sonderposten', 2, plus), row('g17', '17.', 'Erträge aus der Erstattung von Ausgleichsposten aus Darlehens- und Eigenmittelförderung', 2, plus),
  row('g18', '18.', 'Aufwendungen aus der Zuführung zu Sonderposten und Verbindlichkeiten', 2, minus), row('g19', '19.', 'Aufwendungen aus der Zuführung zu Ausgleichsposten aus Darlehensförderung', 2, minus),
  row('g20a', '20a.', 'Abschreibungen auf immaterielle Vermögensgegenstände und Sachanlagen', 2, minus), row('g20b', '20b.', 'Abschreibungen auf Forderungen und sonstige Vermögensgegenstände', 2, minus),
  row('g21', '21.', 'Instandhaltung und Instandsetzung', 2, minus), row('g22', '22.', 'Sonstige betriebliche Aufwendungen', 2, minus),
  row('z2', '', 'Zwischenergebnis', 1, { from: 'g15' }),
  row('g23', '23.', 'Erträge aus Beteiligungen', 2, plus), row('g24', '24.', 'Erträge aus Finanzanlagen', 2, plus), row('g25', '25.', 'Zinsen und ähnliche Erträge', 2, plus), row('g26', '26.', 'Abschreibungen auf Finanzanlagen und Wertpapiere des Umlaufvermögens', 2, minus), row('g27', '27.', 'Zinsen und ähnliche Aufwendungen', 2, minus),
  row('z3', '29.', 'Jahresüberschuss, Jahresfehlbetrag', 0, { from: 'g1' }),
]
export const pbvRows = { assets, debts, profit }

const direct: Record<string, string> = {
  'aktiva.A.I.1': 'a.a1.1', 'aktiva.A.I.2': 'a.a1.2', 'aktiva.A.I.3': 'a.a1.3', 'aktiva.A.I.4': 'a.a1.4', 'aktiva.A.II.2': 'a.a2.4', 'aktiva.A.II.4': 'a.a2.7',
  'aktiva.A.III.1': 'a.a3.1', 'aktiva.A.III.2': 'a.a3.2', 'aktiva.A.III.3': 'a.a3.3', 'aktiva.A.III.4': 'a.a3.4', 'aktiva.A.III.5': 'a.a3.5', 'aktiva.A.III.6': 'a.a3.6',
  'aktiva.B.I.1': 'a.b1.1', 'aktiva.B.I.2': 'a.b1.1', 'aktiva.B.I.3': 'a.b1.1', 'aktiva.B.I.4': 'a.b1.2', 'aktiva.B.I.5': 'p.d3', 'aktiva.B.II.1': 'a.b2.1', 'aktiva.B.II.2': 'a.b2.3', 'aktiva.B.II.3': 'a.b2.4', 'aktiva.B.II.einlagen': 'a.b2.7',
  'aktiva.B.III.1': 'a.b3', 'aktiva.B.III.2': 'a.b3', 'aktiva.B.IV': 'a.b4', 'aktiva.C': 'a.d', 'aktiva.D': 'a.e', 'aktiva.E': 'a.f', 'aktiva.G': 'a.g',
  'passiva.A.II': 'p.a2', 'passiva.A.RL': 'p.a2', 'passiva.AP': 'p.a3', 'passiva.A.IV': 'p.a4', 'passiva.C.2': 'p.d2', 'passiva.C.3': 'p.d3', 'passiva.C.4': 'p.d1', 'passiva.C.6': 'p.d5', 'passiva.C.7': 'p.d6', 'passiva.D': 'p.f', 'passiva.E': 'p.g',
  'guv.1': 'g4a', 'guv.2': 'g6', 'guv.3': 'g7', 'guv.5a': 'g10d', 'guv.5b': 'g10d', 'guv.6a': 'g9a', 'guv.7a': 'g20a', 'guv.7b': 'g20b', 'guv.9a': 'g23', 'guv.12': 'g26', 'guv.13a': 'g22', 'guv.14': 'g12', 'guv.16': 'g12', 'guv.16a': 'g8', 'guv.16b': 'g22',
}
const prefixes: [string, string][] = [
  ['passiva.A.I', 'p.a1'], ['passiva.A.EK', 'p.a1'], ['passiva.A.KA', 'p.a1'], ['passiva.ST', 'p.a1'], ['passiva.B', 'p.c'], ['passiva.C', 'p.d9'], ['guv.verwendung', 'p.a4'],
  ['guv.4', 'g8'], ['guv.6b', 'g9b'], ['guv.9', 'g23'], ['guv.10', 'g24'], ['guv.11', 'g25'], ['guv.13', 'g27'],
]
/** Other operating expenses are one row in the HGB and many here; the name of the account decides. */
function expenseRow(a: Pick<ReportAccount, 'name' | 'bwa'>): string {
  const has = (words: RegExp) => words.test(a.name)
  if (a.bwa === 'abschreibung') return 'g20b'
  if (a.bwa === 'reparatur') return 'g21'
  if (a.bwa === 'versicherung' || a.bwa === 'betr_steuern') return 'g12'
  if (!['raum', 'kfz', 'sonstige', 'werbung_reise'].includes(a.bwa ?? '')) return 'g22'
  if (has(/Heizung|Gas, Strom/)) return 'g10c'
  if (has(/Instandhaltung|[Rr]eparatur|Wartung/)) return 'g21'
  if (has(/^Kfz-Steuer|Versicherung|Abgaben|Ausgleichsabgabe/)) return 'g12'
  if (has(/[Mm]iete|[Pp]acht|[Ll]easing/)) return 'g14'
  return a.bwa === 'raum' || a.bwa === 'kfz' || has(/Porto|Telefon|Telefax|Bürobedarf|Zeitschriften|Fortbildung|Beratungskosten|Buchführungskosten|Prüfungskosten|Geldverkehr|Betriebsbedarf|Werkzeuge|Abfall|Fremdleistungen/) ? 'g10d' : 'g22'
}

/** Row of an account for a balance on its usual side; null for statistical accounts. */
export function pbvRow(a: Pick<ReportAccount, 'nr' | 'name' | 'bwa'>, home: string | undefined, own?: ReadonlyMap<string, string>): string | null {
  const mine = own?.get(a.nr)
  if (mine) return mine
  if (!home) return null
  if (home === 'guv.8') return expenseRow(a)
  if (home === 'guv.8.wu') return 'g22'
  if (home === 'aktiva.A.II.1') return /[Uu]nbebaut|ohne Bauten/.test(a.name) ? 'a.a2.3' : /Wohnbau/.test(a.name) ? 'a.a2.2' : 'a.a2.1'
  if (home === 'aktiva.A.II.3') return /Pkw|Lkw|Kfz|[Ff]ahrzeug|Transportmittel/.test(a.name) ? 'a.a2.6' : 'a.a2.5'
  if (home.startsWith('aktiva.B.II')) return direct[home] ?? (/Gesellschafter/.test(a.name) ? 'a.b2.2' : 'a.b2.8')
  if (home.startsWith('passiva.A.III')) return 'p.a3'
  // § 5 Abs. 3 PBV: what the owner puts in without leaving it for good is a capital reserve; what he takes out reduces it.
  if (/^passiva\.A\.EK\.[23]/.test(home) || (home.startsWith('passiva.A.KA') && /^Privat(einlagen|entnahmen|steuern)/.test(a.name))) return 'p.a2'
  // Travel to work and the flat tax on it: "sonstige Aufwendungen", group 64 of annex 4.
  if (home === 'guv.6a' && /Fahrtkosten/.test(a.name)) return 'g9b'
  // The register of fixed assets dissolves its special items here.
  if (home === 'guv.4' && /^Investitionszu(schüsse|lagen)/.test(a.name)) return 'g16'
  if (home.startsWith('passiva.SP')) return /zulagen|Landesrecht/.test(a.name) ? 'p.b1' : 'p.b2'
  if (home === 'passiva.C.8' && /Gesellschafter/.test(a.name)) return 'p.d4'
  return direct[home] ?? prefixes.find(([p]) => home.startsWith(p))?.[1] ?? null
}

export interface PbvLine {
  id: string
  no: string
  label: string
  level: Row['level']
  amount: Cents
  previous: Cents
  accounts: { nr: string; name: string; amount: Cents; previous: Cents }[]
}
export interface PbvReport {
  assets: PbvLine[]
  debts: PbvLine[]
  profit: PbvLine[]
  total: { assets: Cents; debts: Cents; previousAssets: Cents; previousDebts: Cents }
  /** Balances without a place in the annexes, debit positive. */
  unassigned: { nr: string; name: string; amount: Cents }[]
}

/** Part of an account that is due within a year, this year and the one before; without it the kind of account decides. */
export interface Due { now: ReadonlyMap<string, Cents>; before: ReadonlyMap<string, Cents> }
const longTerm = (a: Pick<ReportAccount, 'rlz'>) => a.rlz !== undefined && a.rlz !== '1'
/** Positions with a "davon" line in annex 1: claims show what runs longer than a year, debts what is due within one. */
const claims = ['a.b2.1', 'a.b2.2', 'a.b2.3', 'a.b2.4', 'a.b2.5', 'a.b2.6', 'a.b2.8']
const owed = ['p.d1', 'p.d2', 'p.d3', 'p.d4', 'p.d5', 'p.d6', 'p.d7', 'p.d8', 'p.d9']

/** Balance sheet and P&L after annexes 1 and 2 of the PBV, two years side by side. */
export function buildPbv(now: AccountBalance[], before: AccountBalance[], own: ReadonlyMap<string, string>, legal: LegalGroup, due: Due = { now: new Map(), before: new Map() }): PbvReport {
  const cells = new Map<string, Map<string, PbvLine['accounts'][number]>>()
  const unassigned: PbvReport['unassigned'] = []
  const result = { amount: 0, previous: 0 }
  const parts = new Map<string, { amount: Cents; previous: Cents }>()
  const addPart = (id: string, field: 'amount' | 'previous', amount: Cents) => void ((parts.get(id) ?? parts.set(id, { amount: 0, previous: 0 }).get(id)!)[field] += amount)
  const factorOf = (id: string) => (id.startsWith('a.') ? 1 : id.startsWith('p.') ? -1 : profit.find((r) => r.id === id)!.sign === 1 ? -1 : 1)
  for (const [list, field] of [[now, 'amount'], [before, 'previous']] as const) {
    for (const { account, amount } of list) {
      if (amount === 0) continue
      const usual = account.hgbLegal?.[legal] ?? account.hgb
      const wrong = usual && !usual.startsWith('guv.') && (usual.startsWith('aktiva') ? amount < 0 : amount > 0)
      const id = wrong && account.hgbAlt ? pbvRow({ ...account, nr: own.has(account.nr) ? '' : account.nr }, account.hgbAlt, own) : pbvRow(account, usual, own)
      if (!id) {
        if (field === 'amount') unassigned.push({ nr: account.nr, name: account.name, amount })
        continue
      }
      if (id.startsWith('g')) result[field] -= amount
      const cell = cells.get(id) ?? cells.set(id, new Map()).get(id)!
      const line = cell.get(account.nr) ?? cell.set(account.nr, { nr: account.nr, name: account.name, amount: 0, previous: 0 }).get(account.nr)!
      const value = factorOf(id) * amount || 0
      line[field] += value
      const home = wrong ? account.hgbAlt : usual
      if (claims.includes(id) && longTerm(account)) addPart(`${id}+`, field, value)
      if (owed.includes(id)) addPart(`${id}-`, field, (field === 'amount' ? due.now : due.before).get(account.nr) ?? (longTerm(account) ? 0 : value))
      if (id === 'p.d9' && home === 'passiva.C.8.sv') addPart('p.d9s', field, value)
      if (id === 'a.b3' && home === 'aktiva.B.III.1') addPart('a.b3v', field, value)
    }
  }
  /** The lines that say "davon" under a position. */
  const within = (id: string): PbvLine[] => {
    const line = (key: string, label: string): PbvLine => ({ id: key, no: '', label, level: 3, amount: 0, previous: 0, accounts: [], ...parts.get(key) })
    if (claims.includes(id)) return [line(`${id}+`, 'davon mit einer Restlaufzeit von mehr als einem Jahr')]
    if (id === 'a.b3') return [line('a.b3v', 'davon Anteile an verbundenen Unternehmen')]
    return owed.includes(id) ? [line(`${id}-`, 'davon mit einer Restlaufzeit bis zu einem Jahr'), ...(id === 'p.d9' ? [line('p.d9s', 'davon im Rahmen der sozialen Sicherheit')] : [])] : []
  }
  const ownSum = (id: string, field: 'amount' | 'previous') => (id === 'p.a5' ? result[field] : 0) + sum([...(cells.get(id)?.values() ?? [])].map((a) => a[field]))
  const block = (rows: Row[]): PbvLine[] =>
    rows
      .map((r) => {
        const members = r.level === 2 ? [r.id] : rows.filter((x) => x.id === r.id || x.id.startsWith(r.id) && /^[.\d]/.test(x.id.slice(r.id.length))).map((x) => x.id)
        const value = (field: 'amount' | 'previous') => sum(members.map((id) => ownSum(id, field)))
        return { id: r.id, no: r.no, label: r.label, level: r.level, amount: value('amount'), previous: value('previous'), accounts: [...(cells.get(r.id)?.values() ?? [])].sort((a, b) => a.nr.localeCompare(b.nr)) }
      })
      .filter((r) => r.amount !== 0 || r.previous !== 0 || r.accounts.length > 0)
      .flatMap((r) => [r, ...within(r.id)])
  const lines = (rows: Row[]): PbvLine[] =>
    rows
      .map((r, at) => {
        const start = r.from ? rows.findIndex((x) => x.id === r.from) : at
        const value = (field: 'amount' | 'previous') => (r.from ? sum(rows.slice(start, at).filter((x) => x.sign).map((x) => x.sign! * ownSum(x.id, field))) : ownSum(r.id, field))
        return { id: r.id, no: r.no, label: r.label, level: r.level, amount: value('amount'), previous: value('previous'), accounts: [...(cells.get(r.id)?.values() ?? [])].sort((a, b) => a.nr.localeCompare(b.nr)) }
      })
      .filter((r) => r.level < 2 || r.amount !== 0 || r.previous !== 0)
  // § 5 Abs. 3 PBV: only a corporation has subscribed capital.
  const [left, right] = [block(assets), block(debts.map((r) => (r.id === 'p.a1' ? { ...r, label: legal === 'kapges' ? 'Gezeichnetes Kapital' : 'Gewährtes Kapital' } : r)))]
  const top = (rows: PbvLine[], field: 'amount' | 'previous') => sum(rows.filter((r) => r.level === 0).map((r) => r[field]))
  return { assets: left, debts: right, profit: lines(profit), unassigned, total: { assets: top(left, 'amount'), debts: top(right, 'amount'), previousAssets: top(left, 'previous'), previousDebts: top(right, 'previous') } }
}
