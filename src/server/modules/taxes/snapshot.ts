import { allGroups, type Data, type FormDef, groupKey, isAutomatic, type Item, only, type Person, type Reader, splitPath, type Value, type Values } from './forms/types.ts'

const people: Person[] = ['A', 'B']
/** Every value of a return, entered or taken over from elsewhere, as it stands now. */
export function snapshot(reader: Reader): Data {
  const data: Data = {}
  for (const group of allGroups(reader.form)) {
    for (const person of group.perPerson ? people : [null]) {
      const items = reader.list(group.id, person ?? undefined).map((entry): Item => ({ id: entry.id, values: Object.fromEntries(group.fields.map((f) => [f.id, entry.value(f.id)] as const).filter(([, v]) => v !== null && v !== '')) }))
      const filled = group.list ? items : items.filter((i) => Object.keys(i.values).length)
      if (filled.length) data[groupKey(group, person)] = filled
    }
  }
  return data
}
export const flat = (data: Data): Record<string, Value> => Object.fromEntries(Object.entries(data).flatMap(([key, items]) => items.flatMap((i) => Object.entries(i.values).map(([field, v]) => [`${key}/${i.id}/${field}`, v]))))

/** What a new year starts with: names, dates, choices and lasting amounts; the money of the year stays out. */
export function carryOver(form: FormDef, last: Data): Data {
  const data: Data = {}
  for (const [key, items] of Object.entries(last)) {
    const group = allGroups(form).find((g) => g.id === splitPath(`${key}/${only}/x`).group)
    if (!group || (group.list && group.fields.find((f) => f.id === group.name)?.once)) continue
    const kept = items.filter((item) => !isAutomatic(item.id)).map((item) => ({ id: item.id, values: Object.fromEntries(group.fields.filter((f) => !f.once && !(f.books && item.values.client) && (f.type !== 'money' || f.keep)).flatMap((f) => (item.values[f.id] === undefined ? [] : [[f.id, item.values[f.id]!]]))) as Values }))
    const filled = group.list ? kept : kept.filter((i) => Object.keys(i.values).length)
    if (filled.length) data[key] = filled
  }
  return data
}
