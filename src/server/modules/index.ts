import system from './system/index.ts'
import clients from './clients/index.ts'
import ledger from './ledger/index.ts'
import files from './files/index.ts'
import booking from './booking/index.ts'
import documents from './documents/index.ts'
import bank from './bank/index.ts'
import opos from './opos/index.ts'
import assets from './assets/index.ts'
import reports from './reports/index.ts'
import margin from './margin/index.ts'
import vat from './vat/index.ts'
import elster from './elster/index.ts'
import closing from './closing/index.ts'
import payroll from './payroll/index.ts'
import hr from './hr/index.ts'
import taxes from './taxes/index.ts'
import practice from './practice/index.ts'
import propertyTax from './propertyTax/index.ts'
import withholding from './withholding/index.ts'
import charges from './charges/index.ts'
import reliefs from './reliefs/index.ts'
import costing from './costing/index.ts'
import industry from './industry/index.ts'
import invoicing from './invoicing/index.ts'
import cash from './cash/index.ts'
import exchange from './exchange/index.ts'
import audit from './audit/index.ts'
import portal from './portal/index.ts'
import advisory from './advisory/index.ts'
import legal from './legal/index.ts'
import estate from './estate/index.ts'
import publicSector from './public/index.ts'
import assistant from './assistant/index.ts'

/** Order matters for migrations and demo data: a module may use the tables of those before it. */
export const modules = {
  system,
  clients,
  ledger,
  files,
  booking,
  documents,
  opos,
  assets,
  reports,
  // These bring VAT into past months, so they come before the returns are filed.
  payroll,
  industry,
  costing,
  margin,
  vat,
  elster,
  closing,
  hr,
  taxes,
  practice,
  propertyTax,
  withholding,
  charges,
  reliefs,
  invoicing,
  cash,
  // Its demo statements repeat what the modules above have booked.
  bank,
  exchange,
  audit,
  portal,
  advisory,
  estate,
  legal,
  public: publicSector,
  assistant,
}
