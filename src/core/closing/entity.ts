import type { LegalForm } from '../../server/module.ts'
import type { SizeClass } from './size.ts'

/**
 * Which rules the annual accounts follow (read on 29 December 2026):
 * corporation §§ 264 ff. HGB; law264a the same for a partnership without a liable natural person; cooperative §§ 336 to 339 HGB;
 * merchant §§ 238 to 256a HGB; voluntary: nobody asks for accounts after the HGB, but they are drawn up in the same way.
 */
export type AccountsLaw = 'corporation' | 'law264a' | 'cooperative' | 'merchant' | 'voluntary'

/** With its article in the four cases. */
export interface Noun {
  nom: string
  gen: string
  dat: string
  akk: string
  plural?: boolean
}
/** How the papers of a closing speak of a client. */
export interface Entity {
  form: LegalForm
  law: AccountsLaw
  /** Large enough for the Publizitätsgesetz: accounts, audit and disclosure follow §§ 5, 6, 9 PublG. */
  publicity?: boolean
  /** The client itself: die Gesellschaft, der Verein. */
  name: Noun
  /** What goes on: das Unternehmen, die Stiftung. */
  venture: Noun
  /** Who draws up the accounts and answers for them. */
  organ: Noun
  /** The same under a signature. */
  signs: string
  /** Its members in the dative, with a supervisory board where the law knows one; null where people act for themselves. */
  members: string | null
  /** Who owns shares: Gesellschafter, Aktionäre. */
  owners: Noun | null
  /** Who adopts the accounts. */
  adopts: Pick<Noun, 'nom' | 'plural'>
  /** Name of the capital the owners or founders gave. */
  capital: string
  register: string | null
  /** The register is a duty of this form; elsewhere an entry is possible. */
  registered: boolean
  /** Act of its own beside the HGB, in the dative. */
  act: string
  charter: string
  /** The name of the client stands after an article: die Muster GmbH, but Förderverein Muster. */
  article: boolean
  /** Papers that show who the client is. */
  proof: string
  /** People and bodies whose deals with the client have to be known, in the dative. */
  related: string
}

const f = (word: string): Noun => ({ nom: `die ${word}`, gen: `der ${word}`, dat: `der ${word}`, akk: `die ${word}` })
const m = (word: string): Noun => ({ nom: `der ${word}`, gen: `des ${word}s`, dat: `dem ${word}`, akk: `den ${word}` })
const n = (word: string): Noun => ({ nom: `das ${word}`, gen: `des ${word}s`, dat: `dem ${word}`, akk: `das ${word}` })
const many = (word: string, dative = word.endsWith('n') ? word : `${word}n`): Noun => ({ nom: `die ${word}`, gen: `der ${word}`, dat: `den ${dative}`, akk: `die ${word}`, plural: true })

const business = n('Unternehmen')
const shareholders = many('Gesellschafter')
type Row = Omit<Entity, 'form'>

const company: Row = {
  law: 'corporation', name: f('Gesellschaft'), venture: business, organ: f('Geschäftsführung'), signs: 'Geschäftsführung', members: 'Mitgliedern der Geschäftsführung', owners: shareholders, adopts: shareholders, capital: 'Stammkapital',
  register: 'Handelsregister', registered: true, act: 'dem GmbH-Gesetz', charter: 'Gesellschaftsvertrag', article: true, proof: 'Handelsregisterauszug, Gesellschaftsvertrag und Gesellschafterliste', related: 'Gesellschaftern, Angehörigen, Geschäftsführern und verbundenen Unternehmen',
}
const partnership: Row = {
  ...company, law: 'merchant', organ: many('persönlich haftenden Gesellschafter'), signs: 'Persönlich haftende Gesellschafter', members: null, capital: 'Kapitalanteile', act: '', proof: 'Handelsregisterauszug und Gesellschaftsvertrag', related: 'Gesellschaftern, Angehörigen und verbundenen Unternehmen',
}
const sole: Row = {
  ...partnership, name: business, organ: { nom: 'die Inhaberin oder der Inhaber', gen: 'der Inhaberin oder des Inhabers', dat: 'der Inhaberin oder dem Inhaber', akk: 'die Inhaberin oder den Inhaber' }, signs: 'Inhaberin oder Inhaber', owners: null, adopts: { nom: 'die Inhaberin oder der Inhaber' },
  capital: 'Kapital', registered: false, charter: '', article: false, proof: 'Gewerbeanmeldung und, falls eingetragen, Handelsregisterauszug', related: 'Angehörigen und verbundenen Unternehmen',
}
const free: Row = { ...sole, law: 'voluntary', register: null, proof: 'Zulassung und Anmeldung beim Finanzamt' }
const board = { organ: m('Vorstand'), signs: 'Vorstand', members: 'Mitgliedern des Vorstands' }

const entities: Record<LegalForm, Row> = {
  gmbh: company,
  ug: company,
  ag: {
    ...company, ...board, members: 'Mitgliedern des Vorstands und des Aufsichtsrats', owners: many('Aktionäre'), adopts: f('Hauptversammlung'), capital: 'Grundkapital', act: 'dem Aktiengesetz', charter: 'Satzung', proof: 'Handelsregisterauszug, Satzung und Aktienregister',
    related: 'Aktionären, Mitgliedern des Vorstands und des Aufsichtsrats, ihren Angehörigen und verbundenen Unternehmen',
  },
  eg: {
    ...company, ...board, law: 'cooperative', name: f('Genossenschaft'), members: 'Mitgliedern des Vorstands und des Aufsichtsrats', owners: many('Mitglieder'), adopts: f('Generalversammlung'), capital: 'Geschäftsguthaben der Mitglieder', register: 'Genossenschaftsregister', act: 'dem Genossenschaftsgesetz',
    charter: 'Satzung', proof: 'Auszug aus dem Genossenschaftsregister, Satzung und Mitgliederliste', related: 'Mitgliedern des Vorstands und des Aufsichtsrats, ihren Angehörigen und verbundenen Unternehmen',
  },
  gmbh_co_kg: { ...company, law: 'law264a', signs: 'Geschäftsführung der persönlich haftenden Gesellschafterin', capital: 'Kapitalanteile', act: '', proof: 'Handelsregisterauszüge und Gesellschaftsverträge der Gesellschaft und ihrer persönlich haftenden Gesellschafterin' },
  ohg: { ...partnership, organ: shareholders, signs: 'Gesellschafter' },
  kg: partnership,
  gbr: { ...partnership, law: 'voluntary', organ: shareholders, signs: 'Gesellschafter', register: 'Gesellschaftsregister', registered: false, proof: 'Gesellschaftsvertrag und, falls eingetragen, Auszug aus dem Gesellschaftsregister' },
  partg: {
    ...partnership, law: 'voluntary', name: f('Partnerschaft'), organ: many('Partner'), signs: 'Partner', owners: many('Partner'), adopts: many('Partner'), register: 'Partnerschaftsregister', charter: 'Partnerschaftsvertrag', proof: 'Partnerschaftsvertrag und Auszug aus dem Partnerschaftsregister',
    related: 'Partnern, Angehörigen und verbundenen Unternehmen',
  },
  einzelunternehmen: sole,
  freiberufler: free,
  privat: free,
  verein: {
    ...company, ...board, law: 'voluntary', name: m('Verein'), venture: m('Verein'), owners: null, adopts: f('Mitgliederversammlung'), capital: 'Vereinsvermögen', register: 'Vereinsregister', registered: false, act: '', charter: 'Satzung', article: false,
    proof: 'Satzung und, falls eingetragen, Auszug aus dem Vereinsregister', related: 'Mitgliedern des Vorstands, ihren Angehörigen und nahestehenden Einrichtungen',
  },
  stiftung: {
    ...company, ...board, law: 'voluntary', name: f('Stiftung'), venture: f('Stiftung'), owners: null, adopts: { nom: 'das nach der Satzung zuständige Organ' }, capital: 'Stiftungskapital', register: null, registered: false, act: '', charter: 'Satzung',
    proof: 'Satzung und Vertretungsnachweis der Stiftungsaufsicht', related: 'Mitgliedern des Vorstands, ihren Angehörigen und nahestehenden Einrichtungen',
  },
  bga: {
    ...company, law: 'voluntary', name: m('Betrieb'), venture: m('Betrieb'), organ: m('Träger'), signs: 'Für den Träger', members: null, owners: null, adopts: { nom: 'das nach Landesrecht zuständige Organ des Trägers' }, capital: 'Eigenkapital des Betriebs', register: null, registered: false, act: '',
    charter: 'Betriebssatzung', article: false, proof: 'Beschlüsse des Trägers und, falls es eine gibt, die Betriebssatzung', related: 'dem Träger und seinen anderen Einrichtungen',
  },
  kommune: {
    ...company, law: 'voluntary', name: f('Körperschaft'), venture: f('Körperschaft'), organ: f('Leitung der Verwaltung'), signs: 'Leitung der Verwaltung', members: null, owners: null, adopts: f('Vertretung'), capital: 'Eigenkapital', register: null, registered: false, act: '', charter: 'Hauptsatzung', article: false,
    proof: 'Hauptsatzung und Haushaltssatzung', related: 'Beteiligungen und anderen Einrichtungen der Körperschaft',
  },
}

/** The page with the people behind a client: its name, the button, what holds a share, and who acts for the client. */
export interface People {
  title: string
  one: string
  owner: string | null
  leads: string
}
const owning: People = { title: 'Gesellschafter', one: 'Gesellschafter', owner: 'Gesellschafter', leads: 'Geschäftsführung' }
const joint: People = { ...owning, leads: 'führt die Geschäfte' }
const own: People = { title: 'Inhaber', one: 'Inhaber', owner: 'Inhaber', leads: 'Inhaber' }
const members: People = { title: 'Vorstand', one: 'Person', owner: null, leads: 'Vorstand' }
const heads: People = { ...members, title: 'Leitung', leads: 'Leitung' }
/** Null: a private person has nobody beside itself. */
const people: Record<LegalForm, People | null> = {
  gmbh: owning, ug: owning, ag: { ...members, title: 'Aktionäre und Vorstand', owner: 'Aktionär' }, eg: { ...members, title: 'Mitglieder und Vorstand', owner: 'Mitglied' },
  gmbh_co_kg: owning, ohg: joint, kg: joint, gbr: joint, partg: { ...joint, title: 'Partner', one: 'Partner', owner: 'Partner' },
  einzelunternehmen: own, freiberufler: own, privat: null, verein: members, stiftung: members, bga: heads, kommune: heads,
}
export const peopleOf = (form: LegalForm): People | null => people[form]

/** What people of a free profession call their business; the plain word where the name does not tell. */
const callings: [RegExp, Noun][] = [[/anwalt|anwält|kanzlei|notar|steuerberat|wirtschaftsprüf/i, f('Kanzlei')], [/arzt|ärzt|praxis|therap|hebamme|heilpraktik|psycholog/i, f('Praxis')], [/architekt|ingenieur|büro/i, n('Büro')]]

export const legalFormKeys = Object.keys(entities) as LegalForm[]

export function entityOf(client: { legalForm: LegalForm; name?: string; industry?: string | null }): Entity {
  const row = entities[client.legalForm]
  const own = client.legalForm === 'freiberufler' && callings.find(([words]) => words.test(`${client.industry ?? ''} ${client.name ?? ''}`))?.[1]
  return { form: client.legalForm, ...row, ...(own ? { name: own, venture: own } : {}) }
}

/** The size classes of §§ 267, 267a HGB and what hangs on them: notes, audit and disclosure. */
export const hasSizes = (e: Pick<Entity, 'law'>): boolean => e.law === 'corporation' || e.law === 'law264a' || e.law === 'cooperative'

const adjectives = { klein: 'Kleine', mittel: 'Mittelgroße', gross: 'Große' } as const
export function sizeName(size: SizeClass, e: Pick<Entity, 'law'>): string {
  const word = e.law === 'corporation' ? 'Kapitalgesellschaft' : e.law === 'cooperative' ? 'Genossenschaft' : 'Gesellschaft'
  return `${size === 'kleinst' ? `Kleinst${word.toLowerCase()}` : `${adjectives[size]} ${word}`}${e.law === 'law264a' ? ' (§ 264a HGB)' : ''}`
}

const upper = (text: string) => text[0]!.toUpperCase() + text.slice(1)
const word = (noun: Noun) => noun.nom.slice(4)
/** Who gives the order: a business of a town is no person of its own. */
export const orderer = (e: Entity): Noun => (e.form === 'bga' ? e.organ : e.name)
/** What the accounts are measured by, in the dative. Where no law binds the client to these rules, it applies them of its own accord. */
export const norms = (e: Entity): string => (e.law === 'voluntary' && !e.publicity ? 'den angewandten handelsrechtlichen Vorschriften' : 'den gesetzlichen Vorschriften')
/** Who the voluntary accounts leave the last word to, after „aus“. */
const rules: Partial<Record<LegalForm, string>> = { verein: 'der Satzung', stiftung: 'Landesrecht und Satzung', bga: 'Landesrecht und Betriebssatzung' }

/**
 * Puts the words of this client into a text of the library, before anybody edits it. `{name.gen}` is a noun in a case, a capital letter
 * starts a sentence, `{organ.nom:hat/haben}` adds the verb in the right number. Double braces stay: they are values.
 */
export function phrase(e: Entity, text: string): string {
  const nouns: Record<string, Partial<Noun> | null> = { name: e.name, venture: e.venture, organ: e.organ, owners: e.owners, adopts: e.adopts, orderer: orderer(e) }
  const plain: Record<string, string> = {
    word: word(e.name), kind: `${word(e.name)}en`, to: `${e.name.dat.startsWith('dem ') ? 'zum' : 'zur'} ${word(e.name)}`, signs: e.signs, signsAs: e.signs.startsWith('Für ') ? 'Vertretung des Trägers' : e.signs.replace(/^P(?=ersönlich)/, 'p'), members: e.members ?? '', capital: e.capital, register: e.register ?? '', act: e.act, charter: e.charter,
    laws: ['Gesetze', e.charter].filter(Boolean).join(', '), proof: e.proof, related: e.related, rules: rules[e.form] ?? 'dem Vertrag', norms: norms(e), winding: e.form === 'ag' ? 'Abwicklung' : 'Liquidation', shares: e.form === 'ag' ? 'Aktien' : 'Anteile', reserves: equity[e.form]?.['passiva.A.III'] ?? 'Gewinnrücklagen',
    book: e.form === 'kommune' ? 'das Haushaltsrecht des Landes' : e.publicity ? 'das Publizitätsgesetz und die deutschen handelsrechtlichen Vorschriften, auf die es verweist' : e.law === 'voluntary' ? 'die deutschen handelsrechtlichen Vorschriften für alle Kaufleute in entsprechender Anwendung' : 'die deutschen handelsrechtlichen Vorschriften',
    client: e.form === 'bga' ? e.organ.nom : `${e.article ? 'die ' : ''}{{firma}}`,
    'client.nom': `${e.article ? 'die ' : ''}{{firma}}`, 'client.gen': `${e.article ? 'der' : 'von'} {{firma}}`, 'client.akk': `${e.article ? 'die ' : ''}{{firma}}`,
  }
  return text.replace(/(?<!\{)\{([A-Za-z]+)(?:\.(nom|gen|dat|akk))?(?::([^/{}]+)\/([^{}]+))?\}(?!\})/g, (all, key: string, form: keyof Noun & string | undefined, one: string | undefined, more: string | undefined) => {
    const name = key[0]!.toLowerCase() + key.slice(1)
    const noun = nouns[name]
    const found = noun && form ? `${noun[form as 'nom']}${one ? ` ${noun.plural ? more : one}` : ''}` : plain[form ? `${name}.${form}` : name]
    if (found === undefined) throw new Error(`Unbekanntes Wort in einem Textbaustein: ${all}`)
    return key[0] === name[0] ? found : upper(found)
  })
}
/** „vom Verein“, „von der Stiftung“. */
export const from = (noun: Noun): string => `von ${noun.dat}`.replace(/^von dem /, 'vom ')
/** Whether a block or a condition is meant for this client: by its law or by its legal form. */
export const fits = (e: Entity, names: string[]): boolean => names.includes(e.law) || names.includes(e.form) || (Boolean(e.publicity) && names.includes('publicity'))

const reserves = (word: string) => ({
  'passiva.A.III': word, 'passiva.A.III.4': `Andere ${word}`, 'guv.verwendung.3': `Entnahmen aus ${word}`, 'guv.verwendung.4': `Einstellungen in ${word} und in die Kapitalrücklage`,
})
const partners = (word: string) => ({ 'passiva.A.KA.1': `Kapitalanteile der ${word}`, 'aktiva.G': `Nicht durch Vermögenseinlagen gedeckte Verlustanteile und Entnahmen der ${word}` })
const equity: Partial<Record<LegalForm, Record<string, string>>> = {
  eg: { 'passiva.A.I': 'Geschäftsguthaben', ...reserves('Ergebnisrücklagen') },
  stiftung: { 'passiva.A.I': 'Stiftungskapital', ...reserves('Ergebnisrücklagen') },
  verein: { 'passiva.A.I': 'Vereinskapital', ...reserves('Rücklagen') },
  bga: { 'passiva.A.I': 'Kapital des Betriebs', ...reserves('Rücklagen') },
  kommune: { 'passiva.A.EK': 'Kapital' },
  freiberufler: { 'passiva.A.EK': 'Kapital' },
  privat: { 'passiva.A.EK': 'Kapital' },
  gbr: partners('Gesellschafter'),
  ohg: partners('Gesellschafter'),
  partg: partners('Partner'),
}
/** What the balance sheet calls the equity of this legal form; the names of §§ 266, 275 HGB stand elsewhere. */
export const statementWords = (form: LegalForm): { labels?: Record<string, string>; cooperative?: boolean } => ({ ...(equity[form] ? { labels: equity[form] } : {}), ...(form === 'eg' ? { cooperative: true } : {}) })
