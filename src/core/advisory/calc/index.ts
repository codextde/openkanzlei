import { carCalculators } from './car.ts'
import { companyCalculators } from './company.ts'
import { moneyCalculators } from './money.ts'
import { propertyCalculators } from './property.ts'
import type { Calculator } from './types.ts'
import { wageCalculators } from './wages.ts'

export * from './types.ts'
export const calculators: Calculator[] = [...wageCalculators, ...carCalculators, ...moneyCalculators, ...propertyCalculators, ...companyCalculators]
