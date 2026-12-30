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

export type FieldType = 'money' | 'text' | 'date' | 'number' | 'select' | 'switch' | 'client' | 'entry'
export interface Field {
  id: string
  label: string
  type: FieldType
  /** Annex when it is not the one of the group. */
  form?: string
  hint?: string
  options?: Record<string, string>
  /** For 'entry': the list whose entries can be chosen. */
  from?: string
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
  when?: (values: Values) => boolean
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
  formOf?: (values: Values) => string
  hint?: string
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

export const annexOf = (group: Group, field: Field, values: Values): string => field.form ?? group.formOf?.(values) ?? group.form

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
/** Name of the entry a field of type 'entry' points to. */
export function linkedName(form: FormDef, field: Field, value: Value | undefined, get: Lookup): string {
  const from = findGroup(form, field.from!)
  return from?.name && !isEmpty(value) ? String(get(pathOf(from.id, String(value), from.name)) ?? '') : ''
}
/** What people call an entry of a list; one that belongs to a person starts with the name. */
export function entryTitle(form: FormDef, group: Group, key: string, item: string, get: Lookup): string {
  const link = group.fields.find((f) => f.type === 'entry')
  const who = link && linkedName(form, link, get(pathOf(key, item, link.id)), get)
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
