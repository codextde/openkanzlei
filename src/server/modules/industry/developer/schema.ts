export const developerSchema: string[] = [
  `CREATE TABLE devSites (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr TEXT NOT NULL, street TEXT, zip TEXT, city TEXT, leasehold INTEGER NOT NULL DEFAULT 0, missing TEXT NOT NULL DEFAULT '[]',
     permitOn TEXT, progress TEXT NOT NULL DEFAULT '{}', estimate INTEGER NOT NULL DEFAULT 0, openTax INTEGER NOT NULL DEFAULT 0, costBefore INTEGER NOT NULL DEFAULT 0, escrow TEXT, note TEXT, UNIQUE (clientId, nr));
   CREATE TABLE devUnits (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), siteId INTEGER NOT NULL REFERENCES devSites(id) ON DELETE CASCADE, nr TEXT NOT NULL, name TEXT NOT NULL, share REAL NOT NULL, price INTEGER NOT NULL DEFAULT 0,
     partnerId INTEGER REFERENCES partners(id) ON DELETE SET NULL, consumer INTEGER NOT NULL DEFAULT 1, contractOn TEXT, notaryOn TEXT, noticeOn TEXT, releaseOn TEXT, guaranteed INTEGER NOT NULL DEFAULT 0,
     security TEXT NOT NULL DEFAULT 'kept' CHECK (security IN ('kept','guarantee')), planned TEXT NOT NULL DEFAULT 'exempt' CHECK (planned IN ('exempt','option')), sale TEXT NOT NULL DEFAULT 'exempt' CHECK (sale IN ('exempt','option')),
     handoverOn TEXT, registeredOn TEXT, finalDocId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL, taxEntryId INTEGER REFERENCES entries(id) ON DELETE SET NULL, UNIQUE (siteId, nr));
   CREATE TABLE devStages (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), unitId INTEGER NOT NULL REFERENCES devUnits(id) ON DELETE CASCADE, position INTEGER NOT NULL, parts TEXT NOT NULL,
     docId INTEGER REFERENCES salesDocs(id) ON DELETE SET NULL);
   CREATE INDEX devStagesByUnit ON devStages(unitId, position);
   CREATE TABLE devValuations (
     clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), rows TEXT NOT NULL, entryIds TEXT NOT NULL, bookedAt TEXT NOT NULL, bookedBy INTEGER, PRIMARY KEY (clientId, fiscalYearId));`,
]
