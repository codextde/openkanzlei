import { type Cents, percentOf, splitGross } from '../money.ts'
import { isOssCode, type VatRule, vatRules } from '../vat/codes.ts'
import { parseTaxKey } from './taxkeys.ts'
import { type Account, type ChartName, type EntryInput, LedgerError, type Posting, type VatMethod } from './types.ts'

export interface LedgerContext {
  chart: ChartName
  vatMethod: VatMethod
  /** Pads a four-digit standard number to the account length of the client. */
  std(nr: string): string
  account(nr: string): Account | undefined
}

const money = (a: Account) => a.bank || a.cash || a.kind === 'customer' || a.kind === 'supplier' || a.kind === 'tax_in' || a.kind === 'tax_out' || a.kind === 'carry'
const profitAndLoss = (a: Account) => a.kind === 'revenue' || a.kind === 'expense'

/** "Verrechnungskonto erhaltene Anzahlungen": down payment invoices wait here for the money. */
export const advanceClearing = { skr03: '1593', skr04: '1495' } as const

export const discountAccounts = {
  customer: { skr03: { 19: '8736', 7: '8731', other: '8730' }, skr04: { 19: '4736', 7: '4731', other: '4730' } },
  supplier: { skr03: { 19: '3736', 7: '3731', other: '3730' }, skr04: { 19: '5736', 7: '5731', other: '5730' } },
} as const

/** Turns one booking line into balanced ledger postings: net, tax, reverse charge, discount, reversal. */
export function expand(entry: EntryInput, ctx: LedgerContext): Posting[] {
  if (!Number.isInteger(entry.amount) || entry.amount < 0) throw new LedgerError('Der Betrag muss positiv sein.', 'amount')
  if (entry.amount === 0 && !entry.discount) throw new LedgerError('Der Betrag fehlt.', 'amount')
  const account = ctx.account(entry.account)
  const contra = ctx.account(entry.contra)
  if (!account) throw new LedgerError(`Konto ${entry.account} gibt es nicht.`, 'account')
  if (!contra) throw new LedgerError(`Gegenkonto ${entry.contra} gibt es nicht.`, 'contra')
  if (account.nr === contra.nr) throw new LedgerError('Konto und Gegenkonto sind gleich.', 'contra')

  const key = parseTaxKey(entry.taxKey)
  if (!key) throw new LedgerError(`Steuerschlüssel ${entry.taxKey} gibt es nicht.`, 'taxKey')

  const lines: Posting[] = []
  const add = (target: Account | string, debitSide: boolean, amount: Cents, extra: Partial<Posting> = {}) => {
    const info = typeof target === 'string' ? ctx.account(target) : target
    if (!info) throw new LedgerError(`Das Konto ${target} fehlt im Kontenplan.`, 'taxKey')
    const cost = profitAndLoss(info) || info.asset
    lines.push({
      account: info.nr,
      debit: debitSide ? amount : 0,
      credit: debitSide ? 0 : amount,
      vatCode: null,
      vatBase: 0,
      vatRole: null,
      cost1: cost ? (entry.cost1 ?? null) : null,
      cost2: cost ? (entry.cost2 ?? null) : null,
      quantity: cost ? (entry.quantity ?? null) : null,
      ...extra,
    })
  }

  const accountIsDebit = entry.side === 'S'
  const taxable = ctx.vatMethod !== 'none'

  /** Books `gross` on `target` and splits the tax off; the other side is up to the caller. */
  const bookTaxed = (target: Account, debitSide: boolean, gross: Cents, rule: VatRule, pending: boolean) => {
    const outward = rule.direction === 'out' || rule.direction === 'none'
    const sign = outward === !debitSide ? 1 : -1
    if (rule.direction === 'both') {
      const tax = percentOf(gross, rule.rate)
      const normal = debitSide ? 1 : -1
      add(target, debitSide, gross, { vatCode: rule.code, vatBase: normal * gross, vatRole: 'base' })
      if (tax === 0 || !taxable || rule.noDeduct) {
        if (tax !== 0) {
          add(target, debitSide, tax)
          add(ctx.std(rule.taxOut![ctx.chart]), !debitSide, tax, { vatCode: rule.code, vatRole: 'out' })
        }
        return
      }
      add(ctx.std(rule.taxIn![ctx.chart]), debitSide, tax, { vatCode: rule.code, vatRole: 'in' })
      add(ctx.std(rule.taxOut![ctx.chart]), !debitSide, tax, { vatCode: rule.code, vatRole: 'out' })
      return
    }
    if (rule.rate === 0 || !taxable) {
      // Small businesses may take part in the One-Stop-Shop too.
      add(target, debitSide, gross, taxable || isOssCode(rule.code) ? { vatCode: rule.code, vatBase: sign * gross, vatRole: 'base' } : {})
      return
    }
    const { net, tax } = splitGross(gross, rule.rate)
    add(target, debitSide, net, { vatCode: rule.code, vatBase: pending ? 0 : sign * net, vatRole: 'base' })
    if (tax === 0) return
    const taxAccount = rule.direction === 'in' ? rule.taxIn! : pending ? rule.taxPending! : rule.taxOut!
    add(ctx.std(taxAccount[ctx.chart]), debitSide, tax, { vatCode: rule.code, vatRole: rule.direction === 'in' ? 'in' : pending ? 'pending' : 'out' })
  }

  const autos = key.suppressAuto ? [] : [account, contra].filter((a) => a.auto)
  if (autos.length === 2) throw new LedgerError('Beide Konten rechnen Steuer automatisch. Mit Schlüssel 40 lässt sich das aufheben.', 'taxKey')
  const automatic = autos[0]
  const rule = key.code ? vatRules[key.code] : automatic ? vatRules[automatic.auto!] : null
  // The One-Stop-Shop has three schemes but one account.
  if (key.code && automatic && automatic.auto !== key.code && !(isOssCode(key.code) && isOssCode(automatic.auto))) {
    throw new LedgerError(`Konto ${automatic.nr} rechnet „${vatRules[automatic.auto!].label}“ automatisch. Ein anderer Schlüssel ist hier nicht möglich.`, 'taxKey')
  }

  const person = [account, contra].find((a) => a.kind === 'customer' || a.kind === 'supplier')

  const pendingNr = rule?.taxPending && ctx.std(rule.taxPending[ctx.chart])
  const dueNr = rule?.taxPending && ctx.std(rule.taxOut![ctx.chart])
  /** Tax that becomes due on payment (§ 13 Abs. 1 Nr. 1 Buchst. b UStG): "nicht fällig" against due. */
  const transfer = Boolean(rule && pendingNr && ((account.nr === pendingNr && contra.nr === dueNr) || (account.nr === dueNr && contra.nr === pendingNr)))

  let taxed: Account | undefined
  if (rule && !transfer) {
    taxed =
      automatic ??
      [account, contra].find(profitAndLoss) ??
      [account, contra].find((a) => !money(a))
    if (!taxed && !entry.discount) throw new LedgerError('Der Steuerschlüssel passt zu keinem der beiden Konten.', 'taxKey')
  }

  const discount = entry.discount ?? 0
  if (discount < 0) throw new LedgerError('Der Skonto muss positiv sein.', 'discount')
  if (discount && !person) throw new LedgerError('Skonto geht nur mit einem Debitor oder Kreditor.', 'discount')

  for (const side of [account, contra]) {
    const debitSide = side === account ? accountIsDebit : !accountIsDebit
    const gross = entry.amount + (discount && side === person ? discount : 0)
    if (gross === 0) continue
    if (rule && transfer) {
      const base = entry.vatBase ?? percentOf(gross, 10_000 / rule.rate)
      add(side, debitSide, gross, side.nr === dueNr ? { vatCode: rule.code, vatBase: debitSide ? -base : base, vatRole: 'out' } : { vatCode: rule.code, vatRole: 'pending' })
    } else if (rule && side === taxed) {
      const other = side === account ? contra : account
      // What leaves the clearing account for down payments has been paid, so its tax is due (§ 13 Abs. 1 Nr. 1 Buchst. b UStG).
      const waits = other.kind === 'customer' || (other.openItem === true && other.nr !== ctx.std(advanceClearing[ctx.chart]))
      const pending = ctx.vatMethod === 'ist' && rule.direction === 'out' && waits
      bookTaxed(side, debitSide, gross, rule, pending)
    } else add(side, debitSide, gross)
  }

  if (discount && person) {
    const personDebit = person === account ? accountIsDebit : !accountIsDebit
    const table = discountAccounts[person.kind as 'customer' | 'supplier'][ctx.chart]
    const rate = rule?.rate ?? 0
    const number = rate === 19 && rule?.direction !== 'both' ? table[19] : rate === 7 && rule?.direction !== 'both' ? table[7] : table.other
    const target = ctx.account(ctx.std(number))
    if (!target) throw new LedgerError(`Das Skontokonto ${number} fehlt im Kontenplan.`, 'discount')
    if (rule) bookTaxed(target, !personDebit, discount, rule, ctx.vatMethod === 'ist' && rule.direction === 'out')
    else add(target, !personDebit, discount)
  }

  if (entry.reversal || key.reversal) {
    for (const line of lines) {
      line.debit = -line.debit || 0
      line.credit = -line.credit || 0
      line.vatBase = -line.vatBase || 0
      if (line.quantity) line.quantity = -line.quantity
    }
  }

  const debit = lines.reduce((t, l) => t + l.debit, 0)
  const credit = lines.reduce((t, l) => t + l.credit, 0)
  if (debit !== credit) throw new LedgerError(`Soll und Haben gehen nicht auf (${debit} / ${credit}).`)
  return lines
}
