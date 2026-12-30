// bun tools/check-charts.ts: checks src/data/{skr03,skr04,hgb,bwa,eur,taxkeys}.json against each other. How they were made: docs/research/charts.md.
interface Account {
  nr: string
  name: string
  kind: string
  auto?: string
  hgb?: string
  hgbAlt?: string
  hgbUkv?: string
  hgbLegal?: Record<string, string>
  bwa?: string
  eur?: string
  eurAlt?: string
  ustva?: string
  ustvaAlt?: string
  ustvaInfo?: string
  gewst?: string
  nonDeductible?: number
  nonDeductibleTo?: string
  asset?: boolean
  afa?: string
  bank?: boolean
  cash?: boolean
  openItem?: boolean
  rlz?: string
  legacy?: boolean
}
interface Node {
  id: string
  label: string
  no: string
  sizes: string[]
  sign?: number
  davon?: boolean
  children?: Node[]
  sum?: string[]
  fromGkv?: string[]
  residual?: string[]
  source?: string
}
interface Row {
  id: string
  label: string
  type: string
  formula?: string
  line: number | null | Record<string, number | null>
}
type Chart = 'skr03' | 'skr04'
type PerChart = Record<Chart, string> | null
interface Key {
  key: string | null
  label: string
  code: string | null
  rate: number | null
  kind: 'out' | 'in' | 'reverse' | 'free' | 'control'
  accounts: PerChart
  accountsOut: PerChart
  accountsPending?: PerChart
  ustvaBase: string | null
  ustvaTax: string | null
  ustvaTaxOut?: string
  short?: string
}

const load = async <T>(name: string): Promise<T> => (await Bun.file(new URL(`../src/data/${name}.json`, import.meta.url)).json()) as T
const problems: string[] = []
const check = (ok: unknown, message: string) => void (ok || problems.push(message))
const duplicates = (list: string[]) => list.filter((x, i) => list.indexOf(x) !== i)

const kinds = new Set(['asset', 'liability', 'equity', 'revenue', 'expense', 'tax_in', 'tax_out', 'carry', 'stat'])
const fields = new Set('nr name kind auto hgb hgbAlt hgbUkv hgbLegal bwa eur eurAlt ustva ustvaAlt ustvaInfo gewst nonDeductible nonDeductibleTo asset afa bank cash openItem rlz legacy'.split(' '))
const gewst = new Set(['zinsen', 'renten', 'stille', 'miete_beweglich', 'miete_unbeweglich', 'leasing', 'leasing_elektro', 'lizenzen'])
const sizes = new Set(['kleinst', 'klein', 'mittel', 'gross'])
// Fields of the advance VAT return 2026 (form USt 1 A).
const ustva = new Set('81 86 87 35 36 77 76 80 41 44 49 43 48 91 89 93 95 98 94 96 46 47 73 74 84 85 42 60 21 45 66 61 62 67 63 59 64 65 69 50 37 39 83'.split(' '))

// --- hgb.json
const hgb = await load<Record<string, Node[] | Node>>('hgb')
const nodes = new Map<string, Node>()
const walk = (node: Node) => {
  check(!nodes.has(node.id), `hgb.json: ${node.id} twice`)
  check(node.label && typeof node.no === 'string', `hgb.json: ${node.id} without label or no`)
  check(node.sizes?.length && node.sizes.every((s) => sizes.has(s)), `hgb.json: ${node.id} has wrong sizes`)
  nodes.set(node.id, node)
  node.children?.forEach(walk)
}
for (const tree of Object.values(hgb)) [tree].flat().forEach(walk)
for (const tree of ['aktiva', 'passiva', 'guvGkv', 'guvUkv']) check(Array.isArray(hgb[tree]) && hgb[tree].length, `hgb.json: ${tree} is missing`)
for (const n of nodes.values()) {
  for (const id of [...(n.sum ?? []), ...(n.fromGkv ?? []), ...(n.residual ?? []), ...(n.source ? [n.source] : [])]) check(nodes.has(id), `hgb.json: ${n.id} refers to ${id}, which does not exist`)
  if (/^(guv|ukv|kst)\./.test(n.id)) check(n.sign === 1 || n.sign === -1, `hgb.json: ${n.id} without sign`)
}
/** Accounts belong on the lowest level; "davon" children only detail their parent. */
const postable = (id: string) => {
  const n = nodes.get(id)
  return !!n && !n.sum && !n.source && !n.fromGkv && (n.children ?? []).every((c) => c.davon)
}

// --- bwa.json and eur.json
const bwa = await load<Row[]>('bwa')
const eur = await load<Row[]>('eur')
const bwaRows = new Map(bwa.map((r) => [r.id, r]))
const eurRows = new Map(eur.map((r) => [r.id, r]))
for (const [name, rows] of [['bwa', bwa], ['eur', eur]] as const) for (const id of duplicates(rows.map((r) => r.id))) check(false, `${name}.json: ${id} twice`)
bwa.forEach((row, i) => {
  check(row.type === 'accounts' ? !row.formula : row.type === 'sum' && row.formula, `bwa.json: ${row.id} needs a type, and a formula if it is a sum`)
  for (const id of row.formula?.split(/\s*[+-]\s*/) ?? []) check(bwa.findIndex((r) => r.id === id) !== -1 && bwa.findIndex((r) => r.id === id) < i, `bwa.json: ${row.id} uses ${id}, which is not defined above it`)
})
for (const row of eur) {
  check(['income', 'expense', 'info', 'none'].includes(row.type), `eur.json: ${row.id} has type ${row.type}`)
  if (row.type !== 'none') check(row.line && typeof row.line === 'object' && row.line['2025'] && row.line['2026'], `eur.json: ${row.id} without form lines for 2025 and 2026`)
}

// --- taxkeys.json
const charts: Record<Chart, Account[]> = { skr03: await load('skr03'), skr04: await load('skr04') }
const byNr: Record<Chart, Map<string, Account>> = { skr03: new Map(charts.skr03.map((a) => [a.nr, a])), skr04: new Map(charts.skr04.map((a) => [a.nr, a])) }
const keys = await load<Key[]>('taxkeys')
const codes = new Map<string, Key>()
for (const id of duplicates(keys.flatMap((k) => k.key ?? []))) check(false, `taxkeys.json: key ${id} twice`)
for (const k of keys) {
  const name = `taxkeys.json: ${k.key ?? k.code}`
  check(k.label, `${name} without label`)
  if (k.kind === 'control') {
    check(k.key && !k.code, `${name} is a control key and must not have a code`)
    continue
  }
  if (!k.code) {
    check(false, `${name} without code`)
    continue
  }
  const same = codes.get(k.code)
  if (same) check(Bun.deepEquals([same.rate, same.accounts, same.accountsOut, same.ustvaBase, same.ustvaTax], [k.rate, k.accounts, k.accountsOut, k.ustvaBase, k.ustvaTax]), `${name} contradicts ${same.key}, both use ${k.code}`)
  else codes.set(k.code, k)
  if (k.short) check(keys.some((x) => x.key === k.short), `${name} refers to key ${k.short}, which does not exist`)
  for (const kz of [k.ustvaBase, k.ustvaTax, k.ustvaTaxOut]) check(!kz || ustva.has(kz), `${name} uses UStVA field ${kz}`)
  if (k.kind === 'free') check(!k.accounts && !k.accountsOut && k.rate === 0, `${name} is tax free but has accounts or a rate`)
  if (k.kind === 'reverse') check(k.accountsOut && (k.accounts || k.code.endsWith('NV')), `${name} needs an input and an output tax account`)
  if ((k.kind === 'in' || k.kind === 'out') && k.code !== 'LUF') check(k.accounts, `${name} needs a tax account`)
  for (const chart of ['skr03', 'skr04'] as const) {
    const tax = (list: PerChart | undefined, kind: string) => {
      if (list) check(byNr[chart].get(list[chart])?.kind === kind, `${name}: ${chart} ${list[chart]} is not an account of kind ${kind}`)
    }
    tax(k.accounts, k.kind === 'out' ? 'tax_out' : 'tax_in')
    tax(k.accountsOut, 'tax_out')
    tax(k.accountsPending, 'tax_out')
    // The tax account must feed the same field of the VAT return as the key.
    const input = k.kind !== 'out' && k.accounts ? byNr[chart].get(k.accounts[chart]) : undefined
    if (input) check(input.ustva === k.ustvaTax, `${name}: ${chart} ${input.nr} belongs to field ${input.ustva}, the key says ${k.ustvaTax}`)
    const output = k.ustvaTaxOut && k.accountsOut ? byNr[chart].get(k.accountsOut[chart]) : undefined
    if (output && !['73', '74'].includes(k.ustvaTaxOut!) && !['IGE5'].includes(k.code)) check([output.ustva, output.ustvaAlt, k.code === 'IGE16' && chart === 'skr04' ? '98' : null].includes(k.ustvaTaxOut), `${name}: ${chart} ${output.nr} belongs to field ${output.ustva}, the key says ${k.ustvaTaxOut}`)
  }
}

// --- the charts
const usedCodes = new Set<string>()
for (const chart of ['skr03', 'skr04'] as const) {
  const accounts = charts[chart]
  check(accounts.length >= 900, `${chart}: only ${accounts.length} accounts`)
  for (const nr of duplicates(accounts.map((a) => a.nr))) check(false, `${chart}: ${nr} twice`)
  accounts.forEach((a, i) => {
    const at = `${chart} ${a.nr} ${a.name}`
    const profitAndLoss = a.kind === 'revenue' || a.kind === 'expense'
    check(/^\d{4}$/.test(a.nr) && (i === 0 || accounts[i - 1]!.nr < a.nr), `${at}: number not four digits or not sorted`)
    check(a.name && a.name === a.name.normalize('NFC').trim() && !/\s{2}|\uFFFD|TODO/.test(a.name), `${at}: name is not clean`)
    check(kinds.has(a.kind), `${at}: kind ${a.kind}`)
    for (const field of Object.keys(a)) check(fields.has(field), `${at}: unknown field ${field}`)

    if (a.kind === 'carry' || a.kind === 'stat') check(!a.hgb && !a.bwa && !a.eur && !a.auto, `${at}: carry-forward and statistical accounts stay out of every report`)
    else check(a.hgb, `${at}: no HGB position`)
    for (const id of [a.hgb, a.hgbAlt, a.hgbUkv, ...Object.values(a.hgbLegal ?? {})]) if (id) check(postable(id) || (id === a.hgbUkv && nodes.has(id)), `${at}: HGB position ${id} does not exist or is a sum`)
    if (a.hgb) check(profitAndLoss ? a.hgb.startsWith('guv.') && !a.hgb.startsWith('guv.verwendung') : /^(aktiva|passiva|guv\.verwendung)\./.test(a.hgb), `${at}: ${a.kind} at ${a.hgb}`)
    if (profitAndLoss) check(a.bwa && a.eur, `${at}: no BWA or EÜR row`)
    if (a.bwa) check(bwaRows.get(a.bwa)?.type === 'accounts', `${at}: BWA row ${a.bwa} does not exist or is a sum`)
    for (const id of [a.eur, a.eurAlt]) if (id) check(eurRows.has(id), `${at}: EÜR row ${id} does not exist`)

    if (a.auto) {
      usedCodes.add(a.auto)
      const key = codes.get(a.auto)
      check(key, `${at}: unknown auto code ${a.auto}`)
      if (key) check((a.ustva ?? null) === key.ustvaBase, `${at}: field ${a.ustva}, but ${a.auto} reports the base in ${key.ustvaBase}`)
      const rate = a.name.match(/(\d+) % (?:USt|Vorsteuer|Umsatzsteuer)/)
      if (key?.rate && rate) check(Number(rate[1]) === key.rate, `${at}: ${a.auto} has ${key.rate} %`)
    }
    for (const kz of [a.ustva, a.ustvaAlt, a.ustvaInfo]) check(!kz || ustva.has(kz), `${at}: UStVA field ${kz}`)
    check(!a.gewst || (gewst.has(a.gewst) && a.kind === 'expense'), `${at}: gewst ${a.gewst}`)
    check(a.nonDeductible === undefined || (a.nonDeductible > 0 && a.nonDeductible <= 1), `${at}: nonDeductible ${a.nonDeductible}`)
    if (a.nonDeductibleTo) check(byNr[chart].get(a.nonDeductibleTo)?.nonDeductible === 1, `${at}: ${a.nonDeductibleTo} is not a non-deductible account`)
    check(!!a.asset === !!a.hgb?.startsWith('aktiva.A.'), `${at}: "asset" does not match ${a.hgb}`)
    if (a.afa) check(a.asset && byNr[chart].get(a.afa)?.hgb === 'guv.7a', `${at}: ${a.afa} is not a depreciation account`)
    check(!a.rlz || ['1', '1-5', '5+', '1+'].includes(a.rlz), `${at}: rlz ${a.rlz}`)
  })
}

// --- main accounts, written down by hand: SKR03 SKR04 | words of the name | hgb | bwa | eur | auto
const main = `
0027 0135 | EDV-Software | aktiva.A.I.2
0035 0150 | Firmenwert | aktiva.A.I.3
0065 0215 | Unbebaute Grundstücke | aktiva.A.II.1
0090 0240 | Geschäftsbauten | aktiva.A.II.1
0210 0440 | Maschinen | aktiva.A.II.2
0320 0520 | Pkw | aktiva.A.II.3
0350 0540 | Lkw | aktiva.A.II.3
0420 0650 | Büroeinrichtung | aktiva.A.II.3
0430 0640 | Ladeneinrichtung | aktiva.A.II.3
0480 0670 | Geringwertige Wirtschaftsgüter | aktiva.A.II.3
0485 0675 | Sammelposten | aktiva.A.II.3
0510 0820 | Beteiligungen | aktiva.A.III.3
0630 3150 | Verbindlichkeiten gegenüber Kreditinstituten | passiva.C.2
0800 2900 | Gezeichnetes Kapital | passiva.A.I
0840 2920 | Kapitalrücklage | passiva.A.II
0846 2930 | Gesetzliche Rücklage | passiva.A.III.1
0860 2970 | Gewinnvortrag | passiva.A.IV
0868 2978 | Verlustvortrag | passiva.A.IV
0880 2010 | Variables Kapital | passiva.A.EK.1
0900 2050 | Kommandit-Kapital | passiva.A.KA.2
0950 3000 | Pensionen | passiva.B.1
0957 3030 | Gewerbesteuerrückstellung | passiva.B.2
0963 3040 | Körperschaftsteuerrückstellung | passiva.B.2
0970 3070 | Sonstige Rückstellungen | passiva.B.3
0977 3095 | Abschluss- und Prüfungskosten | passiva.B.3
0980 1900 | Aktive Rechnungsabgrenzung | aktiva.C
0990 3900 | Passive Rechnungsabgrenzung | passiva.D
1000 1600 | Kasse | aktiva.B.IV
1200 1800 | Bank | aktiva.B.IV
1360 1460 | Geldtransit | aktiva.B.II.4
1400 1200 | Forderungen aus Lieferungen und Leistungen | aktiva.B.II.1
1410 1210 | Forderungen aus Lieferungen und Leistungen ohne Kontokorrent | aktiva.B.II.1
1460 1240 | Zweifelhafte Forderungen | aktiva.B.II.1
1500 1300 | Sonstige Vermögensgegenstände | aktiva.B.II.4
1510 1180 | Geleistete Anzahlungen | aktiva.B.I.4
1525 1350 | Kautionen | aktiva.B.II.4
1545 1420 | Umsatzsteuer-Vorauszahlungen | aktiva.B.II.4
1570 1400 | Abziehbare Vorsteuer | aktiva.B.II.4
1571 1401 | Abziehbare Vorsteuer 7 % | aktiva.B.II.4
1572 1402 | Vorsteuer aus innergemeinschaftlichem Erwerb | aktiva.B.II.4
1574 1404 | innergemeinschaftlichem Erwerb 19 % | aktiva.B.II.4
1576 1406 | Abziehbare Vorsteuer 19 % | aktiva.B.II.4
1577 1407 | § 13b UStG 19 % | aktiva.B.II.4
1588 1433 | Einfuhrumsatzsteuer | aktiva.B.II.4
1590 1370 | Durchlaufende Posten | aktiva.B.II.4
1600 3300 | Verbindlichkeiten aus Lieferungen und Leistungen | passiva.C.4
1700 3500 | Sonstige Verbindlichkeiten | passiva.C.8
1705 3560 | Darlehen | passiva.C.8
1710 3250 | Erhaltene Anzahlungen | passiva.C.3
1718 3272 | Anzahlungen 19 % USt | passiva.C.3 | | | UST19
1740 3720 | Lohn und Gehalt | passiva.C.8
1741 3730 | Lohn- und Kirchensteuer | passiva.C.8.st
1742 3740 | sozialen Sicherheit | passiva.C.8.sv
1755 3790 | Lohn- und Gehaltsverrechnung | passiva.C.8
1766 3816 | Umsatzsteuer nicht fällig 19 % | passiva.C.8.st
1771 3801 | Umsatzsteuer 7 % | passiva.C.8.st | | ein.140
1774 3804 | innergemeinschaftlichem Erwerb 19 % | passiva.C.8.st
1776 3806 | Umsatzsteuer 19 % | passiva.C.8.st | | ein.140
1780 3820 | Umsatzsteuer-Vorauszahlungen | passiva.C.8.st | | aus.186
1781 3830 | Vorauszahlungen 1/11 | passiva.C.8.st
1787 3837 | § 13b UStG 19 % | passiva.C.8.st
1789 3840 | laufendes Jahr | passiva.C.8.st
1790 3841 | Vorjahr | passiva.C.8.st
1800 2100 | Privatentnahmen | passiva.A.EK.3 | | priv.122
1810 2150 | Privatsteuern | passiva.A.EK.3 | | priv.122
1890 2180 | Privateinlagen | passiva.A.EK.2 | | priv.123
2020 6960 | Periodenfremde Aufwendungen | guv.8 | neutr_aufwand | aus.183
2100 7300 | Zinsen und ähnliche Aufwendungen | guv.13 | zinsaufwand | aus.234
2110 7310 | kurzfristige Verbindlichkeiten | guv.13 | zinsaufwand | aus.234
2120 7320 | langfristige Verbindlichkeiten | guv.13 | zinsaufwand | aus.234
2200 7600 | Körperschaftsteuer | guv.14 | steuern_ee | aus.168
2208 7608 | Solidaritätszuschlag | guv.14 | steuern_ee | aus.168
2310 6895 | Restbuchwert bei Buchverlust | guv.8 | neutr_aufwand | aus.135
2315 4855 | Restbuchwert bei Buchgewinn | guv.4 | neutr_ertrag | aus.135
2375 7680 | Grundsteuer | guv.16 | betr_steuern | aus.151
2400 6930 | Forderungsverluste | guv.8 | abschreibung | none
2406 6936 | Forderungsverluste 19 % | guv.8 | abschreibung | none | UST19
2520 4960 | Periodenfremde Erträge | guv.4 | neutr_ertrag | ein.103
2650 7100 | Zinsen und ähnliche Erträge | guv.11 | zinsertrag | ein.103
2700 4830 | sonstige | guv.4
2735 4930 | Auflösung von Rückstellungen | guv.4 | neutr_ertrag | none
2742 4970 | Versicherungsentschädigungen | guv.4 | neutr_ertrag | ein.103
3000 5100 | Roh-, Hilfs- und Betriebsstoffe | guv.5a | material | aus.100
3100 5900 | Fremdleistungen | guv.5b | material | aus.110
3120 5920 | Bauleistungen 19 % | guv.5b | material | aus.110 | RC13B19
3123 5923 | anderen EU-Land 19 % | guv.5b | material | aus.110 | RC13BEU19
3125 5925 | im Ausland ansässigen 19 % | guv.5b | material | aus.110 | RC13B19
3200 5200 | Wareneingang | guv.5a | material | aus.100
3300 5300 | Wareneingang 7 % | guv.5a | material | aus.100 | VST7
3400 5400 | Wareneingang 19 % | guv.5a | material | aus.100 | VST19
3425 5425 | Innergemeinschaftlicher Erwerb 19 % | guv.5a | material | aus.100 | IGE19
3731 5731 | Skonti 7 % | guv.5a | material | aus.100 | VST7
3736 5736 | Skonti 19 % | guv.5a | material | aus.100 | VST19
3800 5800 | Bezugsnebenkosten | guv.5a | material | aus.100
4100 6000 | Löhne und Gehälter | guv.6a | personal | aus.120
4110 6010 | Löhne | guv.6a | personal | aus.120
4120 6020 | Gehälter | guv.6a | personal | aus.120
4130 6110 | Gesetzliche soziale Aufwendungen | guv.6b | personal | aus.120
4138 6120 | Berufsgenossenschaft | guv.6b | personal | aus.120
4190 6030 | Aushilfslöhne | guv.6a | personal | aus.120
4210 6310 | Miete | guv.8 | raum | aus.150
4230 6320 | Heizung | guv.8 | raum | aus.151
4240 6325 | Gas, Strom, Wasser | guv.8 | raum | aus.151
4250 6330 | Reinigung | guv.8 | raum | aus.151
4320 7610 | Gewerbesteuer | guv.14 | steuern_ee | aus.168
4360 6400 | Versicherungen | guv.8 | versicherung | aus.223
4380 6420 | Beiträge | guv.8 | versicherung | aus.223
4510 7685 | Kfz-Steuer | guv.16 | betr_steuern | aus.145
4520 6520 | Fahrzeug-Versicherungen | guv.8 | kfz | aus.145
4530 6530 | Laufende Fahrzeug-Betriebskosten | guv.8 | kfz | aus.146
4540 6540 | Fahrzeug-Reparaturen | guv.8 | kfz | aus.146
4570 6560 | Mietleasing Kfz | guv.8 | kfz | aus.144
4600 6600 | Werbekosten | guv.8 | werbung_reise | aus.224
4630 6610 | Geschenke abzugsfähig | guv.8 | werbung_reise | aus.174
4635 6620 | Geschenke nicht abzugsfähig | guv.8 | werbung_reise | aus.164
4650 6640 | Bewirtungskosten | guv.8 | werbung_reise | aus.175
4654 6644 | Nicht abzugsfähige Bewirtungskosten | guv.8 | werbung_reise | aus.165
4660 6650 | Reisekosten Arbeitnehmer | guv.8 | werbung_reise | aus.120
4670 6670 | Reisekosten Unternehmer | guv.8 | werbung_reise | aus.221
4674 6674 | Verpflegungsmehraufwand | guv.8 | werbung_reise | aus.171
4730 6740 | Ausgangsfrachten | guv.8 | warenabgabe | aus.227
4760 6770 | Verkaufsprovisionen | guv.8 | warenabgabe | aus.110
4806 6495 | Wartungskosten für Hard- und Software | guv.8 | reparatur | aus.228
4822 6200 | immaterielle Vermögensgegenstände | guv.7a | abschreibung | aus.131
4830 6220 | Abschreibungen auf Sachanlagen | guv.7a | abschreibung | aus.130
4831 6221 | Abschreibungen auf Gebäude | guv.7a | abschreibung | aus.136
4832 6222 | Abschreibungen auf Fahrzeuge | guv.7a | abschreibung | aus.130
4855 6260 | geringwertiger Wirtschaftsgüter | guv.7a | abschreibung | aus.132
4862 6264 | Sammelposten | guv.7a | abschreibung | aus.137
4900 6300 | Sonstige betriebliche Aufwendungen | guv.8 | sonstige | aus.183
4910 6800 | Porto | guv.8 | sonstige | aus.229
4920 6805 | Telefon | guv.8 | sonstige | aus.280
4930 6815 | Bürobedarf | guv.8 | sonstige | aus.229
4940 6820 | Fachliteratur | guv.8 | sonstige | aus.229
4945 6821 | Fortbildungskosten | guv.8 | sonstige | aus.281
4950 6825 | Rechts- und Beratungskosten | guv.8 | sonstige | aus.194
4955 6830 | Buchführungskosten | guv.8 | sonstige | aus.194
4957 6827 | Abschluss- und Prüfungskosten | guv.8 | sonstige | aus.194
4960 6835 | Mieten für Einrichtungen | guv.8 | sonstige | aus.222
4964 6837 | Rechten | guv.8 | sonstige | aus.183
4970 6855 | Nebenkosten des Geldverkehrs | guv.8 | sonstige | aus.183
4980 6850 | Betriebsbedarf | guv.8 | sonstige | aus.183
4985 6845 | Werkzeuge und Kleingeräte | guv.8 | sonstige | aus.229
8100 4100 | Steuerfreie Umsätze § 4 Nr. 8 | guv.1 | umsatz | ein.103 | SF
8120 4120 | § 4 Nr. 1a | guv.1 | umsatz | ein.103 | DRITT
8125 4125 | § 4 Nr. 1b | guv.1 | umsatz | ein.103 | EUL
8195 4185 | Kleinunternehmer | guv.1 | umsatz | ein.111 | KU
8200 4200 | Erlöse | guv.1 | umsatz | ein.112
8290 4290 | Erlöse 0 % USt | guv.1 | umsatz | ein.103 | UST0PV
8300 4300 | Erlöse 7 % USt | guv.1 | umsatz | ein.112 | UST7
8336 4336 | anderen EU-Land | guv.1 | umsatz | ein.103 | EUS
8337 4337 | Leistungsempfänger | guv.1 | umsatz | ein.103 | RC13BAUS
8338 4338 | Drittland | guv.1 | umsatz | ein.103 | NSTB
8400 4400 | Erlöse 19 % USt | guv.1 | umsatz | ein.112 | UST19
8731 4731 | Gewährte Skonti 7 % | guv.1 | umsatz | ein.112 | UST7
8736 4736 | Gewährte Skonti 19 % | guv.1 | umsatz | ein.112 | UST19
8820 4845 | Sachanlagevermögen 19 % Buchgewinn | guv.4 | neutr_ertrag | ein.102 | UST19
8910 4620 | Entnahme 19 % | guv.1 | material | ein.108 | UST19
8921 4645 | Fahrzeug 19 % | guv.4 | sonst_erloese | ein.106 | UST19
8960 4810 | unfertige Erzeugnisse | guv.2 | bestand | none
8990 4820 | aktivierte Eigenleistungen | guv.3 | eigenleistungen | none
9000 9000 | Saldenvorträge, Sachkonten
9008 9008 | Saldenvorträge, Debitoren
9009 9009 | Saldenvorträge, Kreditoren`
const wanted = main.trim().split('\n').map((line) => line.split('|').map((x) => x.trim()))
for (const [numbers = '', words = '', ...expected] of wanted) {
  numbers.split(' ').forEach((nr, i) => {
    const chart = i === 0 ? 'skr03' : 'skr04'
    const a = byNr[chart].get(nr)
    check(a, `${chart}: main account ${nr} ${words} is missing`)
    if (!a) return
    check(words.split(/ (?=\d+ %)|(?<=%) /).every((w) => a.name.toLowerCase().includes(w.toLowerCase())), `${chart} ${nr}: expected "${words}", found "${a.name}"`)
    const found = [a.hgb, a.bwa, a.eur, a.auto]
    expected.forEach((value, j) => value && check(found[j] === value, `${chart} ${nr} ${a.name}: expected ${value}, found ${found[j]}`))
    if (expected.length === 3) check(!a.auto, `${chart} ${nr} ${a.name}: must not be an automatic account, found ${a.auto}`)
  })
}

if (problems.length) {
  console.error(problems.join('\n'))
  console.error(`\n${problems.length} problems`)
  process.exit(1)
}
console.log(`skr03 ${charts.skr03.length} accounts, skr04 ${charts.skr04.length}, ${nodes.size} HGB positions, ${bwa.length} BWA rows, ${eur.length} EÜR rows, ${keys.filter((k) => k.key).length} booking keys, ${codes.size} tax codes (${usedCodes.size} on accounts), ${wanted.length * 2} main accounts checked by hand: all good`)
