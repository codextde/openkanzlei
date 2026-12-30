/** Units on invoices: UN/ECE Recommendation 20/21 code, German label, short form for tables, other names people write. */
const table: [code: string, label: string, short: string, ...names: string[]][] = [
  ['H87', 'Stück', 'Stk.', 'stk', 'st', 'stck', 'stücke', 'x', 'pcs', 'pc', 'piece', 'pieces', 'ea', 'each', 'exemplar', 'expl'],
  ['HUR', 'Stunde', 'Std.', 'std', 'stdn', 'stunden', 'h', 'hr', 'hrs', 'hour', 'hours', 'arbeitsstunde', 'arbeitsstunden', 'ah', 'zeitstunde', 'mannstunde'],
  ['LS', 'Pauschal', 'pausch.', 'psch', 'pausch', 'pauschale', 'pau', 'psl', 'ps', 'lump sum'],
  ['C62', 'Einheit', 'Einh.', 'einheiten', 'einh', 'eh', 'unit', 'units'],
  ['MIN', 'Minute', 'Min.', 'min', 'minuten', 'minutes'],
  ['DAY', 'Tag', 'Tag', 'tage', 'tg', 'day', 'days'],
  ['WEE', 'Woche', 'Woche', 'wochen', 'wo', 'week', 'weeks'],
  ['MON', 'Monat', 'Monat', 'monate', 'mon', 'mtl', 'month', 'months'],
  ['QAN', 'Quartal', 'Quartal', 'quartale', 'quarter'],
  ['ANN', 'Jahr', 'Jahr', 'jahre', 'year', 'years'],
  ['E49', 'Arbeitstag', 'AT', 'arbeitstage', 'at', 'manntag', 'manntage', 'mt', 'personentag', 'personentage', 'pt'],
  ['MTR', 'Meter', 'm', 'lfm', 'lfdm', 'lfd m', 'lm', 'laufmeter', 'laufende meter', 'laufender meter', 'mtr'],
  ['CMT', 'Zentimeter', 'cm'],
  ['MMT', 'Millimeter', 'mm'],
  ['KMT', 'Kilometer', 'km', 'fahrkilometer'],
  ['MTK', 'Quadratmeter', 'm²', 'm2', 'qm'],
  ['MTQ', 'Kubikmeter', 'm³', 'm3', 'cbm', 'kbm', 'fm', 'festmeter', 'rm', 'raummeter'],
  ['LTR', 'Liter', 'l', 'ltr', 'lt', 'litre'],
  ['MLT', 'Milliliter', 'ml'],
  ['KGM', 'Kilogramm', 'kg', 'kilo'],
  ['GRM', 'Gramm', 'g', 'gr'],
  ['TNE', 'Tonne', 't', 'to', 'tonnen'],
  ['KWH', 'Kilowattstunde', 'kWh', 'kilowattstunden'],
  ['MWH', 'Megawattstunde', 'MWh'],
  ['KWT', 'Kilowatt', 'kW', 'kwp'],
  ['HMT', 'Hektometer', 'hm'],
  ['SET', 'Satz', 'Satz', 'set', 'sätze', 'sets', 'garnitur'],
  ['PR', 'Paar', 'Paar', 'paare', 'pair', 'pairs'],
  ['DZN', 'Dutzend', 'Dtzd.', 'dtzd', 'dozen'],
  ['XPK', 'Packung', 'Pack', 'pck', 'pkg', 'packungen', 'vpe', 've', 'pkt'],
  ['XPA', 'Päckchen', 'Päckch.'],
  ['XPC', 'Paket', 'Paket', 'pakete', 'parcel'],
  ['XCT', 'Karton', 'Karton', 'ktn', 'krt', 'kartons', 'carton'],
  ['XBX', 'Kiste', 'Kiste', 'kisten', 'box', 'boxen'],
  ['XCR', 'Kasten', 'Kasten', 'kästen', 'ka'],
  ['XPX', 'Palette', 'Pal.', 'pal', 'paletten', 'plt', 'pallet'],
  ['XRO', 'Rolle', 'Rolle', 'rol', 'rollen', 'rl'],
  ['XSA', 'Sack', 'Sack', 'säcke', 'sck'],
  ['XBG', 'Beutel', 'Beutel', 'btl', 'tüte', 'tüten'],
  ['XBO', 'Flasche', 'Fl.', 'fl', 'flaschen'],
  ['XCA', 'Dose', 'Dose', 'dosen', 'ds'],
  ['XBJ', 'Eimer', 'Eimer', 'eim'],
  ['XTU', 'Tube', 'Tube', 'tuben'],
  ['E48', 'Leistung', 'Leist.', 'leistungen', 'service', 'lstg', 'einsatz'],
  ['ACT', 'Vorgang', 'Vorg.', 'vorgänge', 'aktivität'],
  ['P1', 'Prozent', '%', 'proz', 'vh'],
]

export const units = table.map(([code, label, short]) => ({ code, label, short }))
const byCode = new Map(units.map((u) => [u.code, u]))

const normalised = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[.,()/]/g, ' ').replace(/\s+/g, ' ').trim()
const byName = new Map<string, string>()
for (const [code, ...names] of table) for (const name of [...names, code]) if (!byName.has(normalised(name))) byName.set(normalised(name), code)

export const isUnit = (code: string): boolean => byCode.has(code)
export const unitShort = (code: string): string => byCode.get(code)?.short ?? code

/** Code for a written unit such as "Std." or "m²"; pieces when nothing is written, the neutral "Einheit" when unknown. */
export const unitFromText = (text: string): string => byName.get(normalised(text)) ?? (text.trim() ? 'C62' : 'H87')
