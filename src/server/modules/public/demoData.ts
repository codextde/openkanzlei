import type { TownVat } from '../../../core/public/vat.ts'

/** Invented municipality for the demo; the postcode does not exist. */
const euro = (n: number) => n * 100

export const productList: [nr: string, name: string, responsible: string, goal: string][] = [
  ['111', 'Verwaltungssteuerung und Service', 'Renate Voss', 'Bürgerinnen und Bürger erledigen ihre Anliegen in höchstens zwei Wochen.'],
  ['126', 'Brandschutz', 'Jens Harloff', 'Die Feuerwehr erreicht jeden Ort der Gemeinde in acht Minuten.'],
  ['211', 'Grundschule', 'Silke Brandner', 'Alle Klassenräume sind bis 2028 digital ausgestattet.'],
  ['365', 'Kindertageseinrichtung', 'Silke Brandner', 'Jedes Kind ab drei Jahren bekommt einen Platz.'],
  ['424', 'Sportstätten', 'Jens Harloff', ''],
  ['531', 'Photovoltaik auf der Grundschule', 'Ingo Thiele', 'Die Anlage deckt ihre Kosten.'],
  ['537', 'Abfallwirtschaft', 'Ingo Thiele', 'Die Gebühren decken die Kosten.'],
  ['538', 'Abwasserbeseitigung', 'Ingo Thiele', 'Die Gebühren decken die Kosten.'],
  ['541', 'Gemeindestraßen', 'Jens Harloff', 'Jedes Jahr wird ein Abschnitt erneuert.'],
  ['573', 'Parkdeck am Markt', 'Ingo Thiele', 'Das Parkdeck trägt sich selbst.'],
  ['611', 'Steuern und allgemeine Zuweisungen', 'Renate Voss', ''],
  ['612', 'Sonstige allgemeine Finanzwirtschaft', 'Renate Voss', ''],
]

interface AssetSeed {
  name: string
  account: string
  product: string
  life: string | null
  start: string
  cost: number
  years: number | null
  location: string
  grant?: { name: string; account: string; amount: number }
}
export const assetList: AssetSeed[] = [
  { name: 'Rathaus', account: '0392', product: '111', life: '039.6', start: '2005-07-01', cost: euro(2_400_000), years: 80, location: 'Marktplatz 1' },
  { name: 'Grundstück Rathaus', account: '0391', product: '111', life: null, start: '2005-07-01', cost: euro(350_000), years: null, location: 'Marktplatz 1' },
  { name: 'Grundschule am Wehr', account: '0322', product: '211', life: '032.1', start: '2012-08-01', cost: euro(3_600_000), years: 80, location: 'Wehrstraße 9', grant: { name: 'Schulbauförderung des Landes', account: '2311', amount: euro(1_800_000) } },
  { name: 'Straßennetz', account: '0451', product: '541', life: '045.2', start: '2001-01-01', cost: euro(5_000_000), years: 50, location: 'Gemeindegebiet', grant: { name: 'Erschließungsbeiträge', account: '2321', amount: euro(1_500_000) } },
  { name: 'Grund und Boden der Straßen', account: '0411', product: '541', life: null, start: '2001-01-01', cost: euro(600_000), years: null, location: 'Gemeindegebiet' },
  { name: 'Kanalnetz', account: '0441', product: '538', life: '044.1', start: '2008-01-01', cost: euro(3_200_000), years: 66, location: 'Gemeindegebiet', grant: { name: 'Kanalanschlussbeiträge', account: '2321', amount: euro(1_280_000) } },
  { name: 'Löschfahrzeug LF 20', account: '0712', product: '126', life: '071.40', start: '2019-04-01', cost: euro(380_000), years: 20, location: 'Feuerwache', grant: { name: 'Feuerschutzpauschale', account: '2311', amount: euro(120_000) } },
  { name: 'Möbel und Ausstattung Kindergarten', account: '0811', product: '365', life: '081.1', start: '2022-01-01', cost: euro(90_000), years: 15, location: 'Gartenweg 4' },
]
/** Beside the assets, debit positive. The general reserve takes the rest. */
export const openingList: Record<string, number> = { '1891': euro(640_000), '1893': euro(500_000), '1899': euro(800), '2041': -euro(420_000), '2511': -euro(480_000), '3271': -euro(2_100_000) }

/** Plan of the older year; the current one is a little higher. */
export const planList: [product: string, account: string, amount: number][] = [
  ['611', '4011', 2_600], ['611', '4015', 21_500], ['611', '4016', 118_000], ['611', '4013', 640_000], ['611', '4032', 800], ['611', '4021', 760_000], ['611', '4022', 92_000], ['611', '4111', 410_000], ['611', '5341', 52_000], ['611', '5374', 860_000], ['611', '5445', 4_000],
  ['612', '4617', 6_000], ['612', '5517', 58_000], ['612', '7927', 105_000],
  ['111', '4311', 24_000], ['111', '4411', 9_600], ['111', '5011', 96_000], ['111', '5012', 262_000], ['111', '5032', 58_000], ['111', '5121', 30_000], ['111', '5241', 41_000], ['111', '5431', 36_000], ['111', '5421', 22_000], ['111', '5711', 30_000],
  ['126', '5251', 14_000], ['126', '5281', 9_000], ['126', '4161', 6_000], ['126', '5711', 19_000],
  ['211', '4141', 38_000], ['211', '4161', 22_500], ['211', '5012', 74_000], ['211', '5241', 62_000], ['211', '5271', 11_000], ['211', '5711', 45_000],
  ['365', '4141', 214_000], ['365', '4321', 46_000], ['365', '5012', 320_000], ['365', '5022', 18_000], ['365', '5032', 70_000], ['365', '5241', 18_000], ['365', '5711', 6_000],
  ['424', '4461', 700], ['424', '5241', 12_000], ['424', '5318', 6_000],
  ['531', '4421', 2_600], ['531', '5241', 900],
  ['537', '4321', 26_000], ['537', '5233', 26_000],
  ['538', '4321', 90_000], ['538', '4371', 19_400], ['538', '5242', 34_000], ['538', '5233', 42_000], ['538', '5711', 48_500],
  ['541', '4371', 30_000], ['541', '5242', 68_000], ['541', '5711', 100_000],
  ['573', '4411', 65_000], ['573', '5241', 21_500],
]

/** Every month: product, account, share of the yearly plan. Wages and what the bank collects are booked without an order. */
export const monthlyList: [product: string, account: string, text: string][] = [
  ['111', '5011', 'Bezüge'], ['111', '5012', 'Entgelte Verwaltung'], ['111', '5032', 'Sozialversicherung Verwaltung'], ['211', '5012', 'Entgelte Schule'], ['365', '5012', 'Entgelte Kindergarten'], ['365', '5022', 'Zusatzversorgung Kindergarten'], ['365', '5032', 'Sozialversicherung Kindergarten'],
]
export const quarterlyIn: [product: string, account: string, text: string][] = [
  ['611', '4021', 'Gemeindeanteil an der Einkommensteuer'], ['611', '4022', 'Gemeindeanteil an der Umsatzsteuer'], ['611', '4111', 'Schlüsselzuweisungen'], ['365', '4141', 'Betriebskostenzuschuss Kindergarten'], ['211', '4141', 'Schulpauschale'],
]
export const supplierList = [
  { key: 'kreis', name: 'Kreis Hohenau', street: 'Kreishausplatz 1', zip: '59998', city: 'Hohenau', iban: 700110 },
  { key: 'zweckverband', name: 'Zweckverband Entsorgung Auental', street: 'Deponieweg 3', zip: '59997', city: 'Talheim an der Aue', iban: 700220 },
  { key: 'stadtwerke', name: 'Energie Auental GmbH', street: 'Werkstraße 20', zip: '59998', city: 'Hohenau', iban: 700330 },
  { key: 'bau', name: 'Tiefbau Reinders GmbH', street: 'Im Gewerbepark 7', zip: '59997', city: 'Talheim an der Aue', iban: 700440 },
  { key: 'buero', name: 'Bürohaus Köhne e. K.', street: 'Lange Straße 44', zip: '59998', city: 'Hohenau', iban: 700550 },
  { key: 'reinigung', name: 'Gebäudereinigung Blitz & Sauber', street: 'Ringstraße 12', zip: '59998', city: 'Hohenau', iban: 700660 },
  { key: 'land', name: 'Landeskasse Auental', street: 'Behördenweg 5', zip: '59998', city: 'Hohenau', iban: 700880 },
  { key: 'bank', name: 'Sparkasse Auental', street: 'Marktplatz 4', zip: '59998', city: 'Hohenau', iban: 700990 },
  { key: 'verein', name: 'Turn- und Sportverein Auenrode 1921 e. V.', street: 'Am Sportplatz 2', zip: '59999', city: 'Auenrode', iban: 700770 },
] as const
/** What the municipality orders in a year: day, supplier, product, account, amount, text. */
export const orderList: [day: string, supplier: (typeof supplierList)[number]['key'], product: string, account: string, amount: number, text: string, vat?: TownVat][] = [
  ['01-20', 'kreis', '611', '5374', 215_000, 'Kreisumlage 1. Quartal'], ['04-20', 'kreis', '611', '5374', 215_000, 'Kreisumlage 2. Quartal'], ['07-20', 'kreis', '611', '5374', 215_000, 'Kreisumlage 3. Quartal'], ['10-20', 'kreis', '611', '5374', 215_000, 'Kreisumlage 4. Quartal'],
  ['04-30', 'land', '611', '5341', 26_000, 'Gewerbesteuerumlage 1. Rate'], ['10-30', 'land', '611', '5341', 25_500, 'Gewerbesteuerumlage 2. Rate'],
  ['02-10', 'zweckverband', '537', '5233', 12_400, 'Abfuhr und Verwertung 1. Halbjahr'], ['08-10', 'zweckverband', '537', '5233', 12_400, 'Abfuhr und Verwertung 2. Halbjahr'], ['03-12', 'zweckverband', '538', '5233', 20_600, 'Klärwerksumlage 1. Halbjahr'], ['09-11', 'zweckverband', '538', '5233', 20_600, 'Klärwerksumlage 2. Halbjahr'],
  ['01-28', 'stadtwerke', '211', '5241', 14_800, 'Wärme und Strom Grundschule'], ['04-28', 'stadtwerke', '111', '5241', 9_700, 'Wärme und Strom Rathaus'], ['10-28', 'stadtwerke', '211', '5241', 12_900, 'Wärme und Strom Grundschule'], ['05-28', 'stadtwerke', '365', '5241', 7_400, 'Wärme und Strom Kindergarten'], ['11-10', 'stadtwerke', '424', '5241', 6_300, 'Flutlicht und Heizung Sporthalle', 'VST19'], ['06-10', 'stadtwerke', '531', '5241', 714, 'Wartung Photovoltaikanlage', 'VST19'],
  ['03-18', 'bau', '541', '5242', 31_900, 'Fahrbahnschäden nach dem Winter'], ['06-24', 'bau', '538', '5242', 24_300, 'Kanalreinigung und Kamerafahrt'], ['09-16', 'bau', '541', '5242', 22_700, 'Gehweg Lindenstraße'],
  ['02-05', 'buero', '111', '5431', 8_900, 'Büromaterial und Druck'], ['08-14', 'buero', '111', '5431', 11_600, 'Software und Lizenzen'], ['08-21', 'buero', '211', '5271', 9_800, 'Lernmittel zum Schuljahr'], ['06-12', 'buero', '126', '5281', 7_100, 'Schutzkleidung Feuerwehr'],
  ['03-30', 'reinigung', '211', '5241', 11_200, 'Reinigung Grundschule 1. Quartal'], ['06-30', 'reinigung', '211', '5241', 11_200, 'Reinigung Grundschule 2. Quartal'], ['09-30', 'reinigung', '111', '5241', 13_400, 'Reinigung Rathaus'], ['05-06', 'verein', '424', '5318', 6_000, 'Zuschuss Jugendarbeit'],
]

/** What it bills with VAT, gross in cents. */
export const incomeList: [day: string, partner: (typeof supplierList)[number]['key'], product: string, account: string, amount: number, text: string][] = [
  ['03-31', 'stadtwerke', '531', '4421', 49_980, 'Einspeisung Strom 1. Quartal'], ['06-30', 'stadtwerke', '531', '4421', 107_100, 'Einspeisung Strom 2. Quartal'], ['09-30', 'stadtwerke', '531', '4421', 99_960, 'Einspeisung Strom 3. Quartal'], ['12-10', 'stadtwerke', '531', '4421', 47_600, 'Einspeisung Strom 4. Quartal'],
  ['04-15', 'verein', '424', '4461', 42_840, 'Nutzung der Sporthalle im Sommerhalbjahr'],
]

interface Household {
  name: string
  street: string
  /** Assessment basis of the land tax in cents, and its kind. */
  basis: number
  type: 'a' | 'wohn' | 'nichtwohn'
  use?: number
  bin?: 'tonne60' | 'tonne120' | 'tonne1100'
  bins?: number
  dog?: string
  mandate?: boolean
}
export const households: Household[] = [
  { name: 'Familie Hartwig', street: 'Am Bach 3', basis: 118_40, type: 'wohn', use: 142, bin: 'tonne120', dog: 'Balu', mandate: true },
  { name: 'Erna Pohlmann', street: 'Lindenstraße 17', basis: 64_10, type: 'wohn', use: 38, bin: 'tonne60', mandate: true },
  { name: 'Kemal Yıldız', street: 'Lindenstraße 21', basis: 97_30, type: 'wohn', use: 120, bin: 'tonne120', mandate: true },
  { name: 'Marit und Jonte Folkerts', street: 'Wehrstraße 2', basis: 131_75, type: 'wohn', use: 156, bin: 'tonne120', dog: 'Frieda' },
  { name: 'Wohnungsgenossenschaft Auenrode eG', street: 'Schulstraße 5 bis 11', basis: 2_480_00, type: 'wohn', use: 6_900, bin: 'tonne1100', bins: 4, mandate: true },
  { name: 'Dirk Overkamp', street: 'Mühlenweg 8', basis: 88_20, type: 'wohn', use: 97, bin: 'tonne120', dog: 'Rocky' },
  { name: 'Hof Averbeck GbR', street: 'Außenbereich 4', basis: 905_00, type: 'a', bin: 'tonne120' },
  { name: 'Waldgenossenschaft Eichholz', street: 'Eichholz', basis: 60_00, type: 'a' },
  { name: 'Metallbau Sprenger GmbH', street: 'Industriestraße 1', basis: 6_200_00, type: 'nichtwohn', use: 8_400, bin: 'tonne1100', bins: 6, mandate: true },
  { name: 'Logistikzentrum Auental GmbH & Co. KG', street: 'Industriestraße 12', basis: 7_450_00, type: 'nichtwohn', use: 12_600, bin: 'tonne1100', bins: 10 },
  { name: 'Gasthof Zur Mühle, Inh. Carla Wendt', street: 'Mühlenweg 1', basis: 410_00, type: 'nichtwohn', use: 1_150, bin: 'tonne1100', bins: 1 },
]
export const trades: { name: string; street: string; advance: number; mandate?: boolean }[] = [
  { name: 'Metallbau Sprenger GmbH', street: 'Industriestraße 1', advance: 61_300_00, mandate: true },
  { name: 'Logistikzentrum Auental GmbH & Co. KG', street: 'Industriestraße 12', advance: 87_600_00 },
  { name: 'Gasthof Zur Mühle, Inh. Carla Wendt', street: 'Mühlenweg 1', advance: 1_240_00 },
]
export const rateList: [key: string, from: number, value: number][] = [
  ['grundsteuer.a', 0, 290], ['grundsteuer.b.wohn', 0, 640], ['grundsteuer.b.nichtwohn', 0, 830], ['gewerbesteuer', 0, 425],
  ['tarif:schmutz', 0, 298], ['tarif:schmutz', 1, 312], ['tarif:tonne60', 0, 84_00], ['tarif:tonne120', 0, 146_00], ['tarif:tonne1100', 0, 1_180_00], ['tarif:hund1', 0, 72_00], ['tarif:hund1', 1, 84_00],
]
export const tariffList = [
  { key: 'schmutz', name: 'Schmutzwasser', levy: 'abwasser', unit: 'm³', mode: 'use', due: 'quarter', product: '538', law: 'Gebührensatzung Abwasser' },
  { key: 'tonne60', name: 'Restmüll 60 Liter', levy: 'abfall', unit: 'Tonne', mode: 'yearly', due: 'quarter', product: '537', law: 'Gebührensatzung Abfall' },
  { key: 'tonne120', name: 'Restmüll 120 Liter', levy: 'abfall', unit: 'Tonne', mode: 'yearly', due: 'quarter', product: '537', law: 'Gebührensatzung Abfall' },
  { key: 'tonne1100', name: 'Restmüll 1.100 Liter', levy: 'abfall', unit: 'Behälter', mode: 'yearly', due: 'quarter', product: '537', law: 'Gebührensatzung Abfall' },
  { key: 'hund1', name: 'Erster Hund', levy: 'hundesteuer', unit: 'Hund', mode: 'yearly', due: '07-01', product: '611', law: 'Hundesteuersatzung' },
] as const

/** Texts and loan terms of the annual accounts; `year` counts from the current one. */
export const yearTexts = [
  { year: -1, key: 'loan:3271', text: '{"five":42000000,"more":147000000}' },
  { year: 0, key: 'loan:3271', text: '{"five":47000000,"more":160500000}' },
  { year: -1, key: 'notes', text: 'Vermögensgegenstände stehen mit den Anschaffungs- oder Herstellungskosten in der Bilanz, vermindert um lineare Abschreibungen. Die Nutzungsdauern folgen der örtlichen Tabelle, die sich an der Rahmentabelle des Landes ausrichtet.\n\nZuwendungen und Beiträge für Anlagen stehen als Sonderposten auf der Passivseite und werden über dieselbe Dauer aufgelöst. Die Pensionsrückstellung entspricht dem versicherungsmathematischen Wert der Eröffnungsbilanz.\n\nBürgschaften und andere Haftungsverhältnisse bestehen nicht.' },
  { year: -1, key: 'report', text: 'Das Jahr schließt mit einem Überschuss. Die Steuererträge blieben leicht unter dem Ansatz, die Unterhaltung der Gebäude kostete weniger als geplant.\n\nIn den nächsten Jahren steht der Ausbau der Bachstraße an, den das Land zur Hälfte fördert. Ein Risiko bleibt die Gewerbesteuer: Zwei Betriebe tragen den größten Teil.' },
] as const
