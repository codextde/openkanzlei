export const assetsSchema = [
  `CREATE TABLE assets (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), number TEXT NOT NULL, name TEXT NOT NULL, account TEXT NOT NULL,
     type TEXT NOT NULL DEFAULT 'movable', state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','construction','disposed')),
     acquired TEXT NOT NULL, cost INTEGER NOT NULL, takeoverDate TEXT, plans TEXT NOT NULL DEFAULT '{}',
     cost1 TEXT, cost2 TEXT, costSplit TEXT NOT NULL DEFAULT '[]', location TEXT, serial TEXT, supplier TEXT, documentNo TEXT, documentId INTEGER, pictureId INTEGER,
     afaNo TEXT, quantity INTEGER NOT NULL DEFAULT 1, insured INTEGER, condition TEXT, lastSeen TEXT, notes TEXT,
     parentId INTEGER REFERENCES assets(id), splitDate TEXT,
     disposalDate TEXT, disposalKind TEXT, proceeds INTEGER, disposalMonth TEXT,
     createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (clientId, number));
   CREATE INDEX assetsByAccount ON assets(clientId, account);
   CREATE TABLE assetEvents (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), assetId INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
     type TEXT NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL DEFAULT '{}', entryIds TEXT NOT NULL DEFAULT '[]', note TEXT,
     createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX assetEventsByAsset ON assetEvents(assetId, date);
   CREATE TABLE assetFiles (assetId INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE, documentId INTEGER NOT NULL, clientId INTEGER NOT NULL REFERENCES clients(id), PRIMARY KEY (assetId, documentId));
   CREATE TABLE assetSources (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), assetId INTEGER REFERENCES assets(id) ON DELETE CASCADE, eventId INTEGER,
     entryId INTEGER NOT NULL, account TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT);
   CREATE INDEX assetSourcesByEntry ON assetSources(clientId, entryId);
   CREATE INDEX assetSourcesByAsset ON assetSources(assetId);
   CREATE TABLE assetRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     "to" TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('month','year','adopted')), perAsset INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
     createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX assetRunsByYear ON assetRuns(clientId, fiscalYearId);
   CREATE TABLE assetBookings (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     source TEXT NOT NULL CHECK (source IN ('asset','grant','lease','loan')), refId INTEGER NOT NULL, kind TEXT NOT NULL, book TEXT NOT NULL,
     amount INTEGER NOT NULL, runId INTEGER REFERENCES assetRuns(id) ON DELETE CASCADE, eventId INTEGER, entryId INTEGER NOT NULL);
   CREATE INDEX assetBookingsByRef ON assetBookings(clientId, fiscalYearId, source, refId);
   CREATE INDEX assetBookingsByEntry ON assetBookings(clientId, entryId);

   CREATE TABLE assetDeductions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     name TEXT NOT NULL, planned INTEGER NOT NULL, amount INTEGER NOT NULL, profit INTEGER, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE assetDeductionUses (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), deductionId INTEGER NOT NULL REFERENCES assetDeductions(id) ON DELETE CASCADE,
     kind TEXT NOT NULL CHECK (kind IN ('use','dissolve')), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), amount INTEGER NOT NULL, reduction INTEGER NOT NULL DEFAULT 0,
     assetId INTEGER REFERENCES assets(id), note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX assetDeductionUsesByParent ON assetDeductionUses(deductionId);
   CREATE TABLE assetGrants (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), assetId INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
     date TEXT NOT NULL, amount INTEGER NOT NULL, method TEXT NOT NULL CHECK (method IN ('reduce','special')), giver TEXT, note TEXT, eventId INTEGER, entryIds TEXT NOT NULL DEFAULT '[]',
     createdAt TEXT NOT NULL, createdBy INTEGER);

   CREATE TABLE assetCounts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
     createdAt TEXT NOT NULL, createdBy INTEGER, closedAt TEXT, closedBy INTEGER);
   CREATE TABLE assetCountItems (
     countId INTEGER NOT NULL REFERENCES assetCounts(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), assetId INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
     result TEXT NOT NULL CHECK (result IN ('found','missing')), location TEXT, condition TEXT, note TEXT, at TEXT NOT NULL, userId INTEGER, PRIMARY KEY (countId, assetId));

   CREATE TABLE leases (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, lessor TEXT NOT NULL, contractNo TEXT, object TEXT NOT NULL, documentId INTEGER,
     start TEXT NOT NULL, months INTEGER NOT NULL, every INTEGER NOT NULL DEFAULT 1, payment INTEGER NOT NULL, special INTEGER NOT NULL DEFAULT 0, vatRate REAL NOT NULL DEFAULT 19,
     account TEXT NOT NULL, cost1 TEXT, terms TEXT NOT NULL DEFAULT '{}', treatment TEXT NOT NULL DEFAULT 'lessor' CHECK (treatment IN ('lessor','lessee')), rate REAL, assetId INTEGER, loanId INTEGER,
     notes TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE loans (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, lender TEXT NOT NULL, contractNo TEXT, purpose TEXT, documentId INTEGER,
     account TEXT NOT NULL, interestAccount TEXT NOT NULL, feeAccount TEXT, moneyAccount TEXT, terms TEXT NOT NULL, collateral TEXT, secured INTEGER NOT NULL DEFAULT 0,
     notes TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE loanStatements (
     loanId INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     rest INTEGER NOT NULL, interest INTEGER NOT NULL, fees INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL, userId INTEGER, PRIMARY KEY (loanId, fiscalYearId));`,
  `CREATE TABLE assetLifeTables (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, source TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX assetLifeTablesByClient ON assetLifeTables(clientId);
   CREATE TABLE assetLives (
     tableId INTEGER NOT NULL REFERENCES assetLifeTables(id) ON DELETE CASCADE, no TEXT NOT NULL, position INTEGER NOT NULL, groupName TEXT NOT NULL, item TEXT NOT NULL,
     years REAL NOT NULL, yearsTo REAL, type TEXT, account TEXT, PRIMARY KEY (tableId, no));`,
  `CREATE TABLE assetReserves (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('gain','shares','replacement','damage')), sold TEXT NOT NULL, name TEXT NOT NULL,
     date TEXT NOT NULL, assetId INTEGER REFERENCES assets(id), price INTEGER NOT NULL DEFAULT 0, costs INTEGER NOT NULL DEFAULT 0, bookValue INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL,
     carried INTEGER NOT NULL DEFAULT 0, urban INTEGER NOT NULL DEFAULT 0, building INTEGER NOT NULL DEFAULT 0, extended INTEGER NOT NULL DEFAULT 0, reason TEXT, note TEXT, entryIds TEXT NOT NULL DEFAULT '[]',
     createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX assetReservesByClient ON assetReserves(clientId);
   CREATE TABLE assetReserveUses (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), reserveId INTEGER NOT NULL REFERENCES assetReserves(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('transfer','release')),
     date TEXT NOT NULL, amount INTEGER NOT NULL, reduction INTEGER NOT NULL DEFAULT 0, surcharge INTEGER NOT NULL DEFAULT 0, assetId INTEGER REFERENCES assets(id), eventId INTEGER, entryIds TEXT NOT NULL DEFAULT '[]', note TEXT,
     createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX assetReserveUsesByParent ON assetReserveUses(reserveId);`,
  `CREATE TABLE assetPriceSplits (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, input TEXT NOT NULL,
     landId INTEGER REFERENCES assets(id) ON DELETE SET NULL, buildingId INTEGER REFERENCES assets(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX assetPriceSplitsByClient ON assetPriceSplits(clientId);`,
]
