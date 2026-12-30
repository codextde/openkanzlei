import { type Cents, percentOf, round, sum } from '../money.ts'

export interface OverheadBase {
  material: Cents
  wages: Cents
  /** Other cost booked on cost units (Sondereinzelkosten). */
  otherDirect: Cents
  materialOverhead: Cents
  productionOverhead: Cents
  adminOverhead: Cents
  salesOverhead: Cents
}
export interface OverheadRates {
  material: number | null
  production: number | null
  admin: number | null
  sales: number | null
}

const share = (part: Cents, base: Cents) => (base > 0 ? round((part * 100) / base, 2) : null)

/** Zuschlagssätze: material on direct material, production on direct wages, administration and sales on the production cost. */
export function overheadRates(b: OverheadBase): { productionCost: Cents; rates: OverheadRates } {
  const productionCost = b.material + b.materialOverhead + b.wages + b.productionOverhead + b.otherDirect
  return {
    productionCost,
    rates: { material: share(b.materialOverhead, b.material), production: share(b.productionOverhead, b.wages), admin: share(b.adminOverhead, productionCost), sales: share(b.salesOverhead, productionCost) },
  }
}

export interface PriceInput {
  material: { text: string; quantity: number; price: Cents }[]
  wages: { text: string; hours: number; rate: Cents }[]
  materialRate: number
  productionRate: number
  /** Special direct costs of production and of sales. */
  specialProduction: Cents
  adminRate: number
  salesRate: number
  specialSales: Cents
  profit: number
  /** Cash discount and commission are taken from the target price, the customer discount from the list price. */
  cashDiscount: number
  commission: number
  discount: number
  vat: number
}
export interface PriceLine {
  key: string
  label: string
  rate?: number
  amount: Cents
  total?: boolean
}

/** Zuschlagskalkulation from direct cost to the gross list price. */
export function calculatePrice(p: PriceInput): PriceLine[] {
  const lines: PriceLine[] = []
  const add = (key: string, label: string, amount: Cents, extra: Partial<PriceLine> = {}) => {
    lines.push({ key, label, amount, ...extra })
    return amount
  }
  const material = add('material', 'Fertigungsmaterial', sum(p.material.map((l) => round(l.quantity * l.price))))
  const materialOverhead = add('materialOverhead', 'Materialgemeinkosten', percentOf(material, p.materialRate), { rate: p.materialRate })
  const materialCost = add('materialCost', 'Materialkosten', material + materialOverhead, { total: true })
  const wages = add('wages', 'Fertigungslöhne', sum(p.wages.map((l) => round(l.hours * l.rate))))
  const productionOverhead = add('productionOverhead', 'Fertigungsgemeinkosten', percentOf(wages, p.productionRate), { rate: p.productionRate })
  add('specialProduction', 'Sondereinzelkosten der Fertigung', p.specialProduction)
  const productionCost = add('productionCost', 'Herstellkosten', materialCost + wages + productionOverhead + p.specialProduction, { total: true })
  const admin = add('admin', 'Verwaltungsgemeinkosten', percentOf(productionCost, p.adminRate), { rate: p.adminRate })
  const sales = add('sales', 'Vertriebsgemeinkosten', percentOf(productionCost, p.salesRate), { rate: p.salesRate })
  add('specialSales', 'Sondereinzelkosten des Vertriebs', p.specialSales)
  const full = add('fullCost', 'Selbstkosten', productionCost + admin + sales + p.specialSales, { total: true })
  const profit = add('profit', 'Gewinn', percentOf(full, p.profit), { rate: p.profit })
  const cash = add('cashPrice', 'Barverkaufspreis', full + profit, { total: true })
  const target = round((cash * 100) / (100 - p.cashDiscount - p.commission))
  const cashDiscount = add('cashDiscount', 'Kundenskonto', percentOf(target, p.cashDiscount), { rate: p.cashDiscount })
  add('commission', 'Vertreterprovision', target - cash - cashDiscount, { rate: p.commission })
  add('targetPrice', 'Zielverkaufspreis', target, { total: true })
  const list = round((target * 100) / (100 - p.discount))
  add('discount', 'Kundenrabatt', list - target, { rate: p.discount })
  add('listPrice', 'Listenverkaufspreis netto', list, { total: true })
  const vat = add('vat', 'Umsatzsteuer', percentOf(list, p.vat), { rate: p.vat })
  add('grossPrice', 'Listenverkaufspreis brutto', list + vat, { total: true })
  return lines
}
