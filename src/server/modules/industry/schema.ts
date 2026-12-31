import { churchSchema } from './church/schema.ts'
import { constructionSchema } from './construction/schema.ts'
import { developerSchema } from './developer/schema.ts'
import { estateSchema } from './estate/schema.ts'
import { farmingSchema } from './farming/schema.ts'
import { healthSchema } from './health/schema.ts'
import { hotelSchema } from './hotel/schema.ts'
import { nonprofitSchema } from './nonprofit/schema.ts'
import { retailSchema } from './retail/schema.ts'

/** Migrations run once and in order. After a release, later ones go to the end of this list, also those of a single pack. */
export const schema: string[] = [
  `CREATE TABLE industryPacks (
     clientId INTEGER NOT NULL REFERENCES clients(id), pack TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}',
     activatedAt TEXT NOT NULL, activatedBy INTEGER, PRIMARY KEY (clientId, pack));`,
  ...nonprofitSchema,
  ...churchSchema,
  ...healthSchema,
  ...hotelSchema,
  ...farmingSchema,
  ...constructionSchema,
  ...estateSchema,
  ...retailSchema,
  // invoiceId and part: which invoice a deduction belongs to and how much of it was paid. late: base of earlier payments it makes up for.
  `ALTER TABLE buildWithheld ADD COLUMN invoiceId INTEGER REFERENCES entries(id) ON DELETE SET NULL;
   ALTER TABLE buildWithheld ADD COLUMN part INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE buildWithheld ADD COLUMN late INTEGER NOT NULL DEFAULT 0;
   UPDATE buildWithheld SET part = base, invoiceId = (SELECT e.id FROM entries e JOIN partners p ON p.id = buildWithheld.partnerId AND p.account IN (e.account, e.contra)
     WHERE e.clientId = buildWithheld.clientId AND e.doc1 = buildWithheld.doc1 AND e.id <> buildWithheld.entryId ORDER BY e.id LIMIT 1);`,
  ...developerSchema,
  // extras: changes of the price after the contract. earlierDocIds: final invoices that were cancelled. amount and kept: what an instalment asked for.
  `ALTER TABLE devUnits ADD COLUMN extras TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE devUnits ADD COLUMN earlierDocIds TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE devStages ADD COLUMN amount INTEGER;
   ALTER TABLE devStages ADD COLUMN kept INTEGER;`,
  // Record of crops (§ 142 AO); relief: why a year needs none, or none for the forest.
  `CREATE TABLE farmCrops (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), parcelId INTEGER REFERENCES farmParcels(id) ON DELETE SET NULL,
     name TEXT NOT NULL, place TEXT, area REAL NOT NULL, crop TEXT NOT NULL, extra INTEGER NOT NULL DEFAULT 0, sown TEXT, harvested TEXT, notes TEXT);
   CREATE INDEX farmCropsByYear ON farmCrops(clientId, fiscalYearId);
   CREATE TABLE farmCropYears (clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), relief TEXT NOT NULL CHECK (relief IN ('forest','released')), PRIMARY KEY (clientId, fiscalYearId));`,
]
