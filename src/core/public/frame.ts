import { municipalAccounts } from '../payroll/municipal.ts'
import { under } from './accounts.ts'
import { articleNames, type Field, frameFields, readField, writeField } from './frameFields.ts'
import { placeOf, type Position, type Row, type StateProfile, type StatuteArticle } from './state.ts'
import { vatAccounts } from './vat.ts'

/** The rules of a state as a town loads them from its own documents: plain rows, as in the workbook. */
export interface FormLine {
  form: keyof typeof formNames
  nr: string
  label: string
  kind: 'in' | 'out' | 'sum' | ''
  accounts: string[]
  of: string[]
}
export interface OwnFrame {
  state: string
  name: string
  accounts: { nr: string; name: string; mark?: string }[]
  /** A row without `nr` names the area, the others its groups. */
  products: { area: string; nr: string; name: string }[]
  forms: FormLine[]
  values: Record<string, string>
}
export const formNames = { result: 'Ergebnis', notes: 'Verrechnung', internal: 'Intern', finance: 'Finanz', assets: 'Aktiva', liabilities: 'Passiva' } as const
/** Marks of an account: more than one bank, and what the town added to the official chart. */
export const marks = { bank: 'Bank', cash: 'Kasse', extra: 'Zusatz' } as const

type Bag = Record<string, unknown>
const at = (from: unknown, path: string[]): unknown => path.reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Bag)[k] : undefined), from)
function put(into: Bag, path: string[], value: unknown): void {
  let here = into
  for (const k of path.slice(0, -1)) here = (here[k] ??= {}) as Bag
  here[path.at(-1)!] = value
}
const yes = (value: unknown) => value === 'ja'

export function frameOf(p: StateProfile): OwnFrame {
  const rows = (form: FormLine['form'], list: Row[]) => list.map((r): FormLine => ({ form, nr: r.nr, label: r.label, kind: r.kind, accounts: r.accounts ?? [], of: r.of ?? [] }))
  const places = (form: FormLine['form'], list: Position[]) => list.map((r): FormLine => ({ form, nr: r.id, label: r.label, kind: '', accounts: r.accounts ?? [], of: [] }))
  const { fee } = p.dunning
  const rule = p.resultRule
  const special: Bag = {
    fee: { ...fee, maxOwn: fee.kind === 'own' ? fee.max : null, max: fee.kind === 'share' ? fee.max : null },
    deferral: p.deferral && { kind: p.deferral.aboveBase === null ? 'ao' : 'above', ...p.deferral },
    resultRule: rule.kind === 'waits' ? { kind: 'waits', split: rule.split ? 'ja' : 'nein', carries: rule.carries ? 'ja' : 'nein' } : rule,
    statuteForm: { ...p.statuteForm, signatures: p.statuteForm.signatures.join() },
    articleOrder: p.statuteForm.articles.map((a) => articleNames[a.kind]).join(', '),
    article: Object.fromEntries(p.statuteForm.articles.map((a) => [a.kind, a])),
    sources: p.sources.map((s) => [s.name, s.url]), deadlines: p.deadlines.map((d) => [d.what, d.when, d.law]),
    budget: { ...p.budget, cutPercent: p.budget.cutPercent || null },
    vat: p.vat ?? vatAccounts[p.state], payroll: municipalAccounts(p),
  }
  const bag = { ...p, ...special }
  return {
    state: p.state, name: p.name,
    accounts: p.frame.map((a) => ({ nr: a.nr, name: a.name, ...((mark) => (mark ? { mark } : {}))(p.ownAccounts.includes(a.nr) ? marks.extra : a.bank ? marks.bank : a.cash ? marks.cash : '') })),
    products: p.areas.flatMap((a) => [{ area: a.nr, nr: '', name: a.name }, ...a.groups.map((g) => ({ area: a.nr, nr: g.nr, name: g.name }))]),
    forms: [...rows('result', p.result), ...rows('notes', p.resultNotes), ...rows('internal', p.internal), ...rows('finance', p.finance), ...places('assets', p.balance.assets), ...places('liabilities', p.balance.liabilities)],
    values: Object.fromEntries(frameFields.map((f) => [f.key, writeField(f, at(bag, f.path))]).filter(([, v]) => v)),
  }
}

export type FramePart = 'accounts' | 'products' | 'forms' | 'keys' | 'texts'
export interface Problem {
  part: FramePart
  text: string
  /** The books cannot be kept; without it: something to know. */
  stops: boolean
  /** Line of `frameFields` it is about. */
  key?: string
}

const anyLaw = 'Haushaltsrecht des Landes'
/** Rows of the general report by the words of the official form. */
const bwaOf = (label: string, income: boolean): string => {
  const words: [RegExp, string][] = income
    ? [[/eigenleistung/i, 'eigenleistungen'], [/bestandsver/i, 'bestand'], [/zins|finanzertr/i, 'zinsertrag'], [/außerord/i, 'neutr_ertrag'], [/sonstige/i, 'sonst_erloese'], [/./, 'umsatz']]
    : [[/personal|versorgung/i, 'personal'], [/abschreib/i, 'abschreibung'], [/zins|finanzauf/i, 'zinsaufwand'], [/außerord/i, 'neutr_aufwand'], [/./, 'sonstige']]
  return words.find(([pattern]) => pattern.test(label))![1]
}

/** Longest beginning decides, as in the statements. */
export function classOf(p: Pick<StateProfile, 'classes'>, nr: string): keyof StateProfile['classes'] | null {
  let best: keyof StateProfile['classes'] | null = null
  let length = 0
  for (const [side, starts] of Object.entries(p.classes) as [keyof StateProfile['classes'], string[]][]) for (const s of starts) if (s.length > length && nr.startsWith(s)) (best = side), (length = s.length)
  return best
}

/** Builds the profile the program works with. What cannot be read counts as missing and is named. */
export function profileFrom(f: OwnFrame): { profile: StateProfile; problems: Problem[] } {
  const problems: Problem[] = []
  const bag: Bag = {}
  const nullable = new Set(['rows.ordinary', 'rows.extraordinary', 'rows.direct', 'places.deficit', 'reserves.equalisation', 'reserves.lossCarried', 'deficit', 'budget.materiality'])
  const empty = (field: Field): unknown => {
    if (nullable.has(field.key)) return null
    if (['starts', 'rows', 'positions', 'lines', 'list', 'steps'].includes(field.type)) return []
    return field.type === 'pairs' || field.type === 'triples' ? {} : field.type === 'number' || field.type === 'cents' ? null : ''
  }
  for (const field of frameFields) {
    let value: unknown = null
    try {
      value = readField(field, f.values[field.key] ?? '')
    } catch (e) {
      problems.push({ part: field.part, key: field.key, stops: true, text: (e as Error).message })
    }
    if (value === null && field.need && !problems.some((p) => p.key === field.key)) problems.push({ part: field.part, key: field.key, stops: true, text: `${field.group}: „${field.label}“ fehlt.` })
    put(bag, field.path, value ?? empty(field))
  }
  const get = <T>(...path: string[]) => at(bag, path) as T
  const text = (...path: string[]) => get<string>(...path) || ''
  const rows = (form: FormLine['form']) => f.forms.filter((r) => r.form === form).map((r): Row => ({ nr: r.nr, label: r.label, kind: r.kind || 'in', ...(r.accounts.length ? { accounts: r.accounts } : {}), ...(r.of.length ? { of: r.of } : {}) }))
  const places = (form: FormLine['form']) => f.forms.filter((r) => r.form === form).map((r): Position => ({ id: r.nr, label: r.label, ...(r.accounts.length ? { accounts: r.accounts } : {}) }))
  const kinds = Object.fromEntries(Object.entries(articleNames).map(([kind, name]) => [name.toLowerCase(), kind])) as Record<string, StatuteArticle['kind']>
  const articles = text('articleOrder').split(',').map((s) => s.trim()).filter(Boolean).flatMap((name): StatuteArticle[] => {
    const kind = kinds[name.toLowerCase()]
    if (!kind) problems.push({ part: 'texts', key: 'articleOrder', stops: true, text: `Haushaltssatzung: Einen Paragrafen „${name}“ kennt das Programm nicht. Möglich sind ${Object.values(articleNames).join(', ')}.` })
    const [what, none] = [text('article', kind ?? '', 'what'), text('article', kind ?? '', 'none')]
    return kind ? [{ kind, ...(what ? { what } : {}), ...(none ? { none } : {}) }] : []
  })
  const kind = text('fee', 'kind') || 'own'
  const n = (key: string) => get<number | null>('fee', key)
  const texts = get<Record<string, string>>('texts')
  for (const field of frameFields) if (field.law && field.path[0] === 'texts' && !texts[field.path[1]!]) texts[field.path[1]!] = anyLaw
  const laws = get<Record<string, string>>('noticeLaws')
  for (const key in laws) laws[key] ||= 'Satzung der Gemeinde'
  const result = rows('result')
  const equity = places('liabilities').filter((p) => p.id === text('places', 'equity') || p.id.startsWith(`${text('places', 'equity')}.`))
  const classes = get<StateProfile['classes']>('classes')
  const accounts = get<StateProfile['accounts']>('accounts')
  const invested = get<string[]>('invested')
  const vat = get<Record<string, string>>('vat')
  const payroll = Object.fromEntries(Object.entries(get<Record<string, string>>('payroll')).filter(([, nr]) => nr))
  const statute = get<StateProfile['statuteForm']>('statuteForm')
  const deferral = text('deferral', 'kind')
  const profile: StateProfile = {
    state: f.state, name: f.name, own: true, system: text('system'), law: text('law') || anyLaw, asOf: text('asOf'),
    sources: get<string[][]>('sources').map(([name = '', url = '']) => ({ name, url })), missing: [],
    ownAccounts: f.accounts.filter((a) => a.mark === marks.extra).map((a) => a.nr),
    deadlines: get<string[][]>('deadlines').map(([what = '', when = '', law = '']) => ({ what, when, law })),
    classes, liquid: get('liquid'), register: get('register'), building: get('building'), invested, invest: get('invest'), loans: get('loans'), owed: get('owed'), counters: get('counters'), penalised: get('penalised'), rows: get('rows'), places: get('places'),
    resultRule: text('resultRule', 'kind') === 'direct'
      ? { kind: 'direct', ordinary: get('resultRule', 'ordinary') || [[], ''], extraordinary: get('resultRule', 'extraordinary') || [[], ''], total: get('resultRule', 'total') || null }
      : { kind: 'waits', ...(yes(get('resultRule', 'split')) ? { split: true } : {}), ...(yes(get('resultRule', 'carries')) ? { carries: true } : {}) },
    reserves: get('reserves'),
    statuteForm: {
      ...statute, intro: statute.intro || 'Die Vertretung {{gemeinde}} hat am {{tag}} folgende Haushaltssatzung erlassen:', supplementIntro: statute.supplementIntro || 'Die Vertretung {{gemeinde}} hat am {{tag}} folgende Nachtragssatzung erlassen:',
      articles, signatures: (text('statuteForm', 'signatures') || 'mayor').split(',') as ('treasurer' | 'mayor')[],
    },
    texts: texts as StateProfile['texts'], result, resultNotes: rows('notes'), internal: rows('internal'), finance: rows('finance'), foreign: get('foreign'), unclear: get('unclear'), balance: { assets: places('assets'), liabilities: places('liabilities') },
    deficit: get('deficit'), flows: get('flows'), twins: get('twins'), accounts, byAsset: get('byAsset'), claims: get('claims'), debts: get('debts'), grantIncome: get('grantIncome'), reclassNegative: get('reclassNegative'),
    budget: { checked: get('budget', 'checked'), exempt: get('budget', 'exempt'), cutPercent: get<number | null>('budget', 'cutPercent') ?? 0, years: get<number | null>('budget', 'years') ?? 3, materiality: get('budget', 'materiality') },
    noticeLaws: laws, levies: get('levies'),
    dunning: {
      fee: kind === 'table' ? { kind, steps: get('fee', 'steps') } : kind === 'share' ? { kind, upTo: n('upTo') ?? 0, fee: n('fee') ?? 0, percent: n('percent') ?? 0, step: n('step') || 1, round: (text('fee', 'round') || 'cent') as 'cent', max: n('max'), withPenalty: n('withPenalty') } : { kind: 'own', min: n('min'), max: n('maxOwn') },
      deadlineDays: get<number | null>('dunning', 'deadlineDays') ?? 7, law: text('dunning', 'law') || '§ 259 AO', small: get<number | null>('dunning', 'small') ?? 0,
    },
    deferral: deferral ? { aboveBase: deferral === 'ao' ? null : (get<number | null>('deferral', 'aboveBase') ?? 0), law: text('deferral', 'law') || anyLaw } : null,
    feePeriod: get<number | null>('feePeriod', 'years') ? { years: get('feePeriod', 'years'), back: text('feePeriod', 'back') || `nach dem ${anyLaw}`, shortfall: (text('feePeriod', 'shortfall') || 'können') as 'können' } : null,
    remedy: { title: 'Rechtsbehelfsbelehrung', text: text('remedy', 'text'), law: text('remedy', 'law') },
    frame: [], lives: [], livesSource: '', areas: f.products.filter((p) => !p.nr).map((a) => ({ nr: a.area, name: a.name, groups: f.products.filter((p) => p.nr && p.area === a.area).map((p) => ({ nr: p.nr, name: p.name })) })),
    ...(vat.output ? { vat: vat as unknown as StateProfile['vat'] } : {}), ...(Object.keys(payroll).length ? { payroll } : {}),
  }
  profile.frame = f.accounts.map(({ nr, name, mark }) => {
    const side = classOf(profile, nr)
    const row = side === 'income' || side === 'expense' ? result[placeOf(result, nr)] : undefined
    return {
      nr, name, kind: side === 'asset' ? 'asset' : side === 'liability' ? (under(equity.flatMap((p) => p.accounts ?? []), nr) ? 'equity' : 'liability') : side === 'income' ? 'revenue' : side === 'expense' ? 'expense' : side ? 'stat' : 'carry',
      ...(side === 'asset' && under(invested, nr) ? { asset: true } : {}), ...(mark === marks.bank || nr === accounts.bank ? { bank: true } : {}), ...(mark === marks.cash || nr === accounts.cash ? { cash: true } : {}),
      ...(row ? { bwa: bwaOf(row.label, side === 'income') } : {}),
    }
  })
  profile.missing = missingOf(f)
  if (kind === 'table' && !(profile.dunning.fee as { steps: unknown[] }).steps.length) problems.push({ part: 'texts', key: 'fee.steps', stops: true, text: 'Mahnung: Die Stufen der Mahngebühr fehlen.' })
  if (profile.resultRule.kind === 'direct') for (const part of ['ordinary', 'extraordinary'] as const) if (!profile.resultRule[part][1]) problems.push({ part: 'keys', key: `resultRule.${part}`, stops: true, text: 'Jahresergebnis: Nennen Sie Rücklagen und Verlustvortrag, wenn das Ergebnis sofort verteilt wird.' })
  return { profile, problems: [...problems, ...frameProblems(profile)] }
}
/** What the town has not said yet, in the words of the page. */
function missingOf(f: OwnFrame): string[] {
  const has = (key: string) => Boolean(f.values[key]?.trim())
  const list: [string, string][] = [
    ['law', 'Haushaltsrecht: Vorschriften und Stand sind nicht eingetragen.'], ['deadlines', 'Fristen: Die Termine des Landes sind nicht eingetragen.'], ['remedy.text', 'Rechtsbehelfsbelehrung: Ohne sie lassen sich keine Bescheide freigeben.'],
    ['fee.kind', 'Mahngebühr: Den Betrag legen Sie unter Einstellungen fest.'], ['deferral.kind', 'Stundungszinsen auf örtliche Abgaben: Die Regel fehlt.'], ['feePeriod.years', 'Gebühren: Der längste Zeitraum einer Kalkulation fehlt.'],
    ['statuteForm.intro', 'Haushaltssatzung: Die Eingangsformel des Landes fehlt, das Programm nimmt eine neutrale.'], ['vat.output', 'Umsatzsteuer: Die Konten sind nicht benannt.'],
  ]
  return list.filter(([key]) => !has(key)).map(([, sentence]) => sentence).concat('Nutzungsdauern: Die Tabelle des Landes lesen Sie unter Gemeindevermögen, Nutzungsdauern ein.')
}

/** Does everything in the chart have its place, and does everything the rules name exist? */
export function frameProblems(p: StateProfile): Problem[] {
  const out: Problem[] = []
  const stop = (part: FramePart, text: string, key?: string) => void out.push({ part, text, stops: true, ...(key ? { key } : {}) })
  const some = (list: string[]) => `${list.slice(0, 8).join(', ')}${list.length > 8 ? ` und ${list.length - 8} weitere` : ''}`
  const have = new Set(p.frame.map((a) => a.nr))
  if (!p.frame.length) stop('accounts', 'Es gibt noch keine Konten.')
  if (have.size !== p.frame.length) stop('accounts', `Doppelte Kontonummern: ${some([...new Set(p.frame.map((a) => a.nr).filter((nr, i, all) => all.indexOf(nr) !== i))])}.`)
  const groups = p.areas.flatMap((a) => a.groups.map((g) => g.nr))
  if (!groups.length) stop('products', 'Es gibt noch keine Produktgruppen.')
  if (new Set(groups).size !== groups.length) stop('products', `Doppelte Produktgruppen: ${some([...new Set(groups.filter((nr, i) => groups.indexOf(nr) !== i))])}.`)

  const forms: [string, { nr: string; label: string; kind?: string; of?: string[]; accounts?: string[] }[]][] = [['Ergebnis', [...p.result, ...p.resultNotes, ...p.internal]], ['Finanz', p.finance], ['Aktiva', p.balance.assets.map((x) => ({ ...x, nr: x.id }))], ['Passiva', p.balance.liabilities.map((x) => ({ ...x, nr: x.id }))]]
  for (const [name, rows] of forms) {
    if (!rows.length) stop('forms', `Das Formular ${name} fehlt.`)
    const seen = new Set<string>()
    for (const r of rows) {
      if (seen.has(r.nr)) stop('forms', `${name}: Die Nummer ${r.nr} kommt zweimal vor.`)
      const later = (nr: string) => !seen.has(nr) && !rows.some((x) => x.nr === nr && !x.of)
      for (const part of r.of ?? []) if (later(part.replace(/^-/, ''))) stop('forms', `${name}, Zeile ${r.nr}: Die Summe nennt die Zeile ${part.replace(/^-/, '')}, die es darüber nicht gibt.`)
      seen.add(r.nr)
    }
    const starts = rows.flatMap((r) => r.accounts ?? [])
    const twice = [...new Set(starts.filter((s, i) => starts.indexOf(s) !== i))]
    if (twice.length) stop('forms', `${name}: Diese Kontengruppen stehen in zwei Zeilen: ${some(twice)}.`)
    const idle = rows.filter((r) => r.accounts?.length && !p.frame.some((a) => under(r.accounts!, a.nr))).map((r) => `${r.nr} ${r.label}`)
    if (idle.length) out.push({ part: 'forms', stops: false, text: `${name}: Zu diesen Zeilen gibt es kein Konto: ${some(idle)}.` })
  }

  // One euro on every account: it must arrive in the result, in the change of the liquid funds or on one side of the balance sheet, and only there.
  const lost: Record<string, string[]> = {}
  const aside: string[] = []
  const miss = (why: string, nr: string) => void (lost[why] ??= []).push(nr)
  const reach = (rows: Row[], from: string, to: string[]): number => {
    const worth = new Map(rows.map((r) => [r.nr, r.nr === from ? 1 : 0]))
    for (const r of rows) if (r.of && r.nr !== from) worth.set(r.nr, r.of.reduce((n, x) => n + (x.startsWith('-') ? -(worth.get(x.slice(1)) ?? 0) : (worth.get(x) ?? 0)), 0))
    return to.reduce((n, x) => n + (x.startsWith('-') ? -(worth.get(x.slice(1)) ?? 0) : (worth.get(x) ?? 0)), 0)
  }
  const nets = (row: Row) => /^(Saldo|Veränderung) /.test(row.label)
  const arrives = new Map<string, boolean>()
  const inSum = (rows: Row[], row: Row, to: string[], key: string) => {
    if (!arrives.has(key + row.nr)) arrives.set(key + row.nr, reach(rows, row.nr, to) === (row.kind === 'out' ? -1 : 1))
    return arrives.get(key + row.nr)!
  }
  for (const { nr } of p.frame) {
    const side = classOf(p, nr)
    if (side === null) {
      if (nr !== p.accounts.flowContra && nr !== p.accounts.opening && !nr.startsWith(p.accounts.opening.slice(0, 1) || 'x')) miss('Diese Konten gehören zu keiner Kontengruppe', nr)
    } else if (side === 'income' || side === 'expense') {
      const row = p.result[placeOf(p.result, nr)]
      const want = side === 'income' ? 'in' : 'out'
      const beside = p.internal[placeOf(p.internal, nr)] ?? p.resultNotes[placeOf(p.resultNotes, nr)]
      if (!row && !beside) miss('Diese Konten haben keine Zeile in der Ergebnisrechnung', nr)
      else if ((row ?? beside)!.kind !== want && !nets((row ?? beside)!)) miss(`Diese ${side === 'income' ? 'Ertrags' : 'Aufwands'}konten stehen auf der falschen Seite der Ergebnisrechnung`, nr)
      else if (row && !inSum(p.result, row, [p.rows.result], 'r')) miss('Diese Konten stehen in einer Zeile, die nicht im Jahresergebnis ankommt', nr)
    } else if (side === 'receipt' || side === 'payment') {
      const want = side === 'receipt' ? 'in' : 'out'
      const row = p.finance[placeOf(p.finance, nr)]
      const beside = under([...p.foreign[want], ...p.unclear[want]], nr)
      if (!row && !beside) miss('Diese Konten haben keine Zeile in der Finanzrechnung', nr)
      else if (row && row.kind !== want && !nets(row)) miss(`Diese ${side === 'receipt' ? 'Einzahlungs' : 'Auszahlungs'}konten stehen auf der falschen Seite der Finanzrechnung`, nr)
      else if (row && !beside && !inSum(p.finance, row, p.rows.change, 'f')) aside.push(nr)
    } else {
      const [left, right] = [placeOf(p.balance.assets, nr) >= 0, placeOf(p.balance.liabilities, nr) >= 0]
      if (left === right) miss(left ? 'Diese Konten stehen auf beiden Seiten der Bilanz' : 'Diese Konten haben keinen Platz in der Bilanz', nr)
      else if (left !== (side === 'asset') && nr !== p.accounts.allowancePublic && nr !== p.accounts.allowancePrivate) miss(`Diese ${side === 'asset' ? 'Aktiv' : 'Passiv'}konten stehen auf der falschen Seite der Bilanz`, nr)
    }
  }
  for (const [why, list] of Object.entries(lost)) stop('forms', `${why}: ${some(list)}.`)
  if (aside.length) out.push({ part: 'forms', stops: false, text: `Diese Konten stehen in einer Zeile, die nicht in der Änderung der Zahlungsmittel ankommt: ${some(aside)}. Bitte vergleichen Sie das mit dem amtlichen Formular.` })
  for (const [name, list] of [['Aktiva', p.balance.assets], ['Passiva', p.balance.liabilities]] as const) {
    const ids = new Set(list.map((x) => x.id))
    const above = list.flatMap((x) => x.id.split('.').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('.')))
    const gone = [...new Set(above)].filter((id) => !ids.has(id))
    if (gone.length) stop('forms', `${name}: Diese übergeordneten Posten fehlen: ${some(gone)}.`)
  }

  // What the rules name must exist.
  for (const f of frameFields) {
    if (f.part !== 'keys') continue
    const value = at(p, f.path)
    const say = (what: string, list: string[]) => list.length && stop('keys', `${f.group}, ${f.label}: ${what} ${some([...new Set(list)])} gibt es nicht.`, f.key)
    if (f.type === 'account' && value && !have.has(value as string) && f.path[0] !== 'vat') say('Das Konto', [value as string])
    if (f.type === 'pairs' && value && f.key !== 'reclassNegative') say('Die Konten', Object.values(value as Record<string, string | string[]>).flat().filter((nr) => !have.has(nr)))
    if (f.type === 'triples' && value) say('Die Konten', Object.values(value as Record<string, Record<string, string>>).flatMap((v) => Object.values(v)).filter((nr) => !have.has(nr)))
    if (f.type === 'row' || f.type === 'rows') {
      const rows = f.form === 'finance' ? p.finance : [...p.result, ...p.resultNotes]
      say('Die Zeile', ((Array.isArray(value) ? value : value ? [value] : []) as string[]).map((nr) => nr.replace(/^-/, '')).filter((nr) => !rows.some((r) => r.nr === nr)))
    }
    if (f.type === 'position' || f.type === 'positions') {
      const list = f.key === 'places.fixed' || f.key === 'places.claims' ? p.balance.assets : f.key === 'places.deficit' ? [] : p.balance.liabilities
      if (f.key !== 'places.deficit') say('Den Posten', ((Array.isArray(value) ? value : value ? [value] : []) as string[]).filter((id) => !list.some((x) => x.id === id)))
    }
  }
  if (p.vat) {
    const { cost, capital, received, refunded, paid, remitted, ...sheet } = p.vat
    const open = Object.entries(p.vat).filter(([, nr]) => !nr).map(([k]) => frameFields.find((f) => f.key === `vat.${k}`)!.label)
    if (open.length) out.push({ part: 'keys', stops: false, key: 'vat.output', text: `Umsatzsteuer: Es fehlen ${some(open)}. Ohne sie lässt sich die Umsatzsteuer nicht einrichten.` })
    const gone = [cost, capital, received, refunded, paid, remitted].filter((nr) => nr && !have.has(nr))
    if (gone.length) stop('keys', `Umsatzsteuer: Die Konten ${some(gone)} gibt es nicht.`, 'vat.received')
    const homeless = Object.values(sheet).filter((nr) => nr && !have.has(nr) && placeOf(p.balance.assets, nr) < 0 && placeOf(p.balance.liabilities, nr) < 0)
    if (homeless.length) stop('keys', `Umsatzsteuer: Die Konten ${some(homeless)} haben keinen Platz in der Bilanz.`, 'vat.input')
  }
  const { resultRule: rule } = p
  if (rule.kind === 'direct') {
    const named = [rule.ordinary, rule.extraordinary, ...(rule.total ? [rule.total.accounts] : [])].flatMap(([reserves, loss]) => [...reserves, loss]).filter((nr) => nr && !have.has(nr))
    if (named.length) stop('keys', `Jahresergebnis: Die Konten ${some([...new Set(named)])} gibt es nicht.`, 'resultRule.ordinary')
  }
  for (const [head, rows, key] of [['Ergebnisplan', [...p.result, ...p.resultNotes], 'statuteForm.result'], ['Finanzplan', p.finance, 'statuteForm.finance']] as const) {
    const wrong = p.statuteForm[key === 'statuteForm.result' ? 'result' : 'finance'].flatMap(([, list]) => list).map((nr) => nr.replace(/^-/, '')).filter((nr) => !rows.some((r) => r.nr === nr))
    if (wrong.length) stop('texts', `Haushaltssatzung, ${head}: Die Zeile ${some([...new Set(wrong)])} gibt es nicht.`, key)
  }
  return out
}
