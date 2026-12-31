/** Shared by server and browser: no imports from the server here. */
export type ReturnKind = 'est' | 'kst' | 'gewst' | 'fest' | 'other'
export type Person = 'A' | 'B'
export type Value = string | number | boolean | null
export type Values = Record<string, Value>

export interface Item {
  /** Stays the same from year to year, so that last year's values find their place. */
  id: string
  values: Values
}
/** Everything entered, by group ("couple", "job:A"). */
export type Data = Record<string, Item[]>

/** An entry with its list and what stands in it. */
export interface Linked {
  group: string
  values: Values
}
/** What belongs together with an entry: others that point to it, and the one it points to. */
export interface Around {
  from: Linked[]
  to: Linked | null
}
const nothingAround: Around = { from: [], to: null }

export type FieldType = 'money' | 'text' | 'date' | 'number' | 'select' | 'switch' | 'client' | 'entry'
export interface Field {
  id: string
  label: string
  type: FieldType
  /** Annex when it is not the one of the group. */
  form?: string
  hint?: string
  options?: Record<string, string>
  /** For 'entry': the list whose entries can be chosen. Several lists: the value is "list/entry". */
  from?: string | string[]
  /** Several lists: without a choice the only entry that fits is meant. */
  sole?: (to: Linked) => boolean
  /** Money that stays the same over the years, such as the cost of a building. */
  keep?: boolean
  /** Text, date or choice that belongs to one year only. */
  once?: boolean
  /** Only a note for the return; never part of the calculation. */
  info?: boolean
  /** Follows the books of the linked client, so a new year does not take over what the last one said. */
  books?: boolean
  /** Line of the printed form, where the form itself says it; two for the first and the second person. */
  line?: string | readonly [string, string] | ((values: Values) => string)
  when?: (values: Values, around: Around) => boolean
}
export interface Group {
  id: string
  title: string
  /** One set for each spouse. */
  perPerson?: boolean
  /** Several entries; the word for one of them. */
  list?: string
  /** Field that names an entry. */
  name?: string
  /** Annex of the official return, or the one for this entry. */
  form: string
  formOf?: (values: Values, around: Around) => string
  hint?: string
  /** First year the law knows it. */
  since?: number
  fields: Field[]
}
export interface Topic {
  id: string
  title: string
  /** What belongs here, in one sentence. */
  text: string
  groups: Group[]
}
export interface FormDef {
  kind: ReturnKind
  /** The official form when the kind alone does not say it: a Feststellung for a sole owner is ESt 1 D, not ESt 1 B. */
  sheet?: 'sole'
  topics: Topic[]
  /** Annexes in the order of the official return. */
  forms: Record<string, string>
}

/** The books that fill an entry. */
export const booksHere = (hint: string): Field => ({ id: 'client', label: 'Buchführung hier', type: 'client', info: true, hint })
export const money = (id: string, label: string, extra: Partial<Field> = {}): Field => ({ id, label, type: 'money', ...extra })
export const text = (id: string, label: string, extra: Partial<Field> = {}): Field => ({ id, label, type: 'text', ...extra })
export const date = (id: string, label: string, extra: Partial<Field> = {}): Field => ({ id, label, type: 'date', ...extra })
export const number = (id: string, label: string, extra: Partial<Field> = {}): Field => ({ id, label, type: 'number', ...extra })
export const toggle = (id: string, label: string, extra: Partial<Field> = {}): Field => ({ id, label, type: 'switch', ...extra })
export const select = (id: string, label: string, options: Record<string, string>, extra: Partial<Field> = {}): Field => ({ id, label, type: 'select', options, ...extra })

export const annexOf = (group: Group, field: Field, values: Values, around = nothingAround): string => field.form ?? group.formOf?.(values, around) ?? group.form

/** Single groups have exactly one entry with this id. */
export const only = '1'
export const groupKey = (group: Pick<Group, 'id' | 'perPerson'>, person?: Person | null): string => (group.perPerson ? `${group.id}:${person ?? 'A'}` : group.id)
export const pathOf = (key: string, item: string, field: string): string => `${key}/${item}/${field}`
export function splitPath(path: string): { key: string; group: string; person: Person | null; item: string; field: string } {
  const [key = '', item = '', field = ''] = path.split('/')
  const [group = '', person] = key.split(':')
  return { key, group, person: (person as Person | undefined) ?? null, item, field }
}

/** Entries that follow another part of the program, such as the special balance sheets. They come and go by themselves. */
const automatic = 'buch-'
export const automaticId = (...parts: (string | number)[]): string => automatic + parts.join('-')
export const isAutomatic = (id: string): boolean => id.startsWith(automatic)
/** The stored entries with the automatic ones of today; an old one stays only while somebody has typed something into it. */
export function withAutomatic(data: Data, today: Record<string, string[]>): Data {
  const merged: Data = { ...data }
  for (const key of new Set([...Object.keys(data), ...Object.keys(today)])) {
    const now = today[key] ?? []
    const stored = (data[key] ?? []).filter((i) => !isAutomatic(i.id) || now.includes(i.id) || Object.keys(i.values).length)
    merged[key] = [...stored, ...now.filter((id) => !stored.some((i) => i.id === id)).map((id) => ({ id, values: {} }))]
  }
  return merged
}

export const allGroups = (form: FormDef): Group[] => form.topics.flatMap((t) => t.groups)
export const inYear = (group: Group, year: number): boolean => !group.since || year >= group.since
export const findGroup = (form: FormDef, id: string): Group | undefined => allGroups(form).find((g) => g.id === id)

export interface Suggestion {
  value: Value
  /** Where it comes from: "Buchführung, Konto 2200". */
  source: string
  /** Our own figure for something the tax office still has to decide. */
  provisional?: true
}
export type Suggestions = Record<string, Suggestion>

const isEmpty = (v: Value | undefined): v is null | undefined | '' => v === null || v === undefined || v === ''
/** What was entered, otherwise what the books or another return say. */
export const effective = (data: Data, suggestions: Suggestions, path: string): Value => {
  const { key, item, field } = splitPath(path)
  const own = data[key]?.find((i) => i.id === item)?.values[field]
  return isEmpty(own) ? (suggestions[path]?.value ?? null) : own
}

type Lookup = (path: string) => Value
/** Everything a field of type 'entry' can point to; lists of a person are those of the same person. */
export const linkChoices = (form: FormDef, field: Field, data: Data, person: Person | null): string[] =>
  [field.from!].flat().flatMap((id) => (data[groupKey(findGroup(form, id)!, person)] ?? []).map((i) => (Array.isArray(field.from) ? `${id}/${i.id}` : i.id)))
const valuesIn = (group: Group, key: string, item: string, get: Lookup): Values => Object.fromEntries(group.fields.map((f) => [f.id, get(pathOf(key, item, f.id))]))
/** The entry a field of type 'entry' means, always as "list/entry"; null when there is none (any more). */
export function linkOf(form: FormDef, field: Field, value: Value | undefined, data: Data, person: Person | null, get: Lookup): string | null {
  const choices = linkChoices(form, field, data, person).map((c) => (Array.isArray(field.from) ? c : `${field.from}/${c}`))
  if (!isEmpty(value)) return choices.find((c) => c === (Array.isArray(field.from) ? value : `${field.from}/${value}`)) ?? null
  const fit = field.sole ? choices.filter((c) => field.sole!(linked(form, c, person, get))) : []
  return fit.length === 1 ? fit[0]! : null
}
function linked(form: FormDef, link: string, person: Person | null, get: Lookup): Linked {
  const [id, item] = link.split('/') as [string, string]
  const group = findGroup(form, id)!
  return { group: id, values: valuesIn(group, groupKey(group, person), item, get) }
}
export function aroundOf(form: FormDef, data: Data, year: number, key: string, item: string, get: Lookup): Around {
  const { group: id, person } = splitPath(`${key}/${item}/`)
  const link = (group: Group, field: Field, at: string) => linkOf(form, field, get(pathOf(groupKey(group, person), at, field.id)), data, person, get)
  const own = findGroup(form, id)
  const pointer = own?.fields.find((f) => f.type === 'entry')
  const to = own && pointer && link(own, pointer, item)
  return {
    to: to ? linked(form, to, person, get) : null,
    from: allGroups(form).filter((g) => inYear(g, year)).flatMap((g) => {
      const field = g.fields.find((f) => f.type === 'entry' && [f.from!].flat().includes(id))
      return field ? (data[groupKey(g, person)] ?? []).filter((i) => link(g, field, i.id) === `${id}/${item}`).map((i) => ({ group: g.id, values: valuesIn(g, groupKey(g, person), i.id, get) })) : []
    }),
  }
}
/** Name of the entry a field of type 'entry' points to. */
export function linkedName(form: FormDef, field: Field, value: Value | undefined, get: Lookup, person: Person | null = null): string {
  if (isEmpty(value)) return ''
  const [id, item] = Array.isArray(field.from) ? String(value).split('/') : [field.from!, String(value)]
  const from = findGroup(form, id!)
  return from?.name ? String(get(pathOf(groupKey(from, person), item!, from.name)) ?? '') : ''
}
/** What people call an entry of a list; one that belongs to a person starts with the name. */
export function entryTitle(form: FormDef, group: Group, key: string, item: string, get: Lookup): string {
  const link = group.fields.find((f) => f.type === 'entry')
  const who = link && linkedName(form, link, get(pathOf(key, item, link.id)), get, splitPath(pathOf(key, item, '')).person)
  const own = group.name && group.name !== link?.id ? String(get(pathOf(key, item, group.name)) ?? '') : ''
  return [who, own].filter(Boolean).join(': ') || group.list || group.title
}

/** Reads entries by name; a misspelt group or field fails loudly. */
export class Reader {
  constructor(
    readonly form: FormDef,
    readonly data: Data,
    readonly suggestions: Suggestions = {},
  ) {}

  #group(id: string): Group {
    const group = findGroup(this.form, id)
    if (!group) throw new Error(`Unknown group ${id}`)
    return group
  }
  list(id: string, person?: Person): Entry[] {
    const group = this.#group(id)
    const key = groupKey(group, person)
    const items = this.data[key] ?? []
    if (group.list) return items.map((i) => new Entry(group, key, i, this.suggestions))
    return [new Entry(group, key, items[0] ?? { id: only, values: {} }, this.suggestions)]
  }
  one = (id: string, person?: Person): Entry => this.list(id, person)[0]!
  at = (path: string): Value => effective(this.data, this.suggestions, path)
}

export class Entry {
  constructor(
    readonly group: Group,
    readonly key: string,
    readonly item: Item,
    readonly suggestions: Suggestions,
  ) {}
  get id() {
    return this.item.id
  }
  path = (field: string) => pathOf(this.key, this.item.id, field)
  value(field: string): Value {
    if (!this.group.fields.some((f) => f.id === field)) throw new Error(`Unknown field ${this.group.id}.${field}`)
    const own = this.item.values[field]
    return isEmpty(own) ? (this.suggestions[this.path(field)]?.value ?? null) : own
  }
  /** The value is a provisional one, and nobody has entered another. */
  provisional = (field: string): boolean => isEmpty(this.item.values[field]) && this.suggestions[this.path(field)]?.provisional === true
  /** Where the suggestion in use comes from; null when somebody has entered the value. */
  sourceOf = (field: string): string | null => (isEmpty(this.item.values[field]) ? (this.suggestions[this.path(field)]?.source ?? null) : null)
  /** Cents, 0 when empty. */
  money = (field: string): number => Number(this.value(field) ?? 0)
  number = (field: string, fallback = 0): number => Number(this.value(field) ?? fallback)
  text = (field: string): string => String(this.value(field) ?? '')
  date = (field: string): string | undefined => (this.value(field) as string | null) ?? undefined
  flag = (field: string): boolean => this.value(field) === true
  has = (field: string): boolean => !isEmpty(this.value(field))
  /** Any amount at all. */
  get filled(): boolean {
    return this.group.fields.some((f) => f.type === 'money' && this.money(f.id) !== 0)
  }
  /** What people call this entry: the employer, the address, the name of the child. */
  get name(): string {
    return this.group.name ? this.text(this.group.name) : this.group.title
  }
}
