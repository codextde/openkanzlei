import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { farmBooks } from './farmBooks.ts'
import type { Person, Reader } from './forms/types.ts'
import type { Hint } from './hints.ts'
import { kindLabel, ownIncome } from './incomeKind.ts'
import { mayAssess, mustAssess, officeName } from './soleFest.ts'
import { findReturn } from './store.ts'

type Add = (level: Hint['level'], topic: string, text: string) => void
const places = { trade: '„Eigener Betrieb“', free: '„Eigener Betrieb“', farm: '„Land- und Forstwirtschaft“', rent: '„Vermietung“', capital: '„Kapital“' } as const

/** Whether the businesses kept here stand where their income belongs, and with which tax office. */
export function ownHints(db: Db, owner: Client, year: number, r: Reader, persons: Person[], add: Add): void {
  const seen = new Set<number>()
  for (const p of persons) {
    for (const group of ['business', 'farm'] as const) {
      for (const e of r.list(group, p)) {
        if (!e.has('client')) continue
        const firm = getClient(db, e.number('client'))
        const own = ownIncome(db, firm)
        if (!own) continue
        const stands = group === 'farm' ? 'farm' : e.text('kind') || 'trade'
        if (stands !== own.kind && !(group === 'farm' && own.farmBeside)) add('wrong', 'selbstaendig', `${firm.name}: Die Einkünfte sind ${kindLabel(own.kind)} (${own.source}). Hier steht ${kindLabel(stands as typeof own.kind)}. Bitte den Eintrag unter ${places[own.kind]} führen oder die Einkunftsart bei ${firm.name} unter „Steuererklärungen“ ändern.`)
        else if (group === 'business' && own.kind === 'farm') add('check', 'selbstaendig', `${firm.name}: Unter „Land- und Forstwirtschaft“ stehen die Zeilen der Anlage L mit beiden Wirtschaftsjahren. Dort bitte die Buchführung wählen und den Eintrag hier löschen.`)
        if (group === 'farm') for (const text of farmBooks(db, firm, year)?.hints ?? []) add('check', 'selbstaendig', text)
        if (own.farmBeside && !r.list('farm', p).some((f) => f.number('client') === firm.id)) add('wrong', 'selbstaendig', `${firm.name}: Die Bücher enthalten auch eine Landwirtschaft (§ 13 EStG). Sie fehlt unter „Land- und Forstwirtschaft“.`)
        if (!seen.has(firm.id)) officeHint(db, owner, firm, year, add)
        seen.add(firm.id)
      }
    }
  }
}

function officeHint(db: Db, owner: Client, firm: Client, year: number, add: Add): void {
  const other = owner.id === firm.id ? mustAssess(db, firm) : Boolean(owner.taxOffice && firm.taxOffice && owner.taxOffice !== firm.taxOffice) && mayAssess(db, firm)
  if (!other || findReturn(db, firm.id, year, 'fest')) return
  add('check', 'selbstaendig', `${firm.name}: Für den Betrieb ist das ${place(firm.taxOffice)} zuständig, für die Einkommensteuer ein anderes Finanzamt. Der Gewinn wird dann gesondert festgestellt (§ 180 Abs. 1 Satz 1 Nr. 2 Buchst. b AO). Die Erklärung „Gesonderte Feststellung“ fehlt für ${year}.`)
}
const place = (nr: string | null) => {
  const name = officeName(nr)
  return /^\d*$/.test(name) ? `Finanzamt ${name}`.trim() : /^Finanzamt|finanzamt/.test(name) ? name : `Finanzamt ${name}`
}
