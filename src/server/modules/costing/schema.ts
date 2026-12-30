export const costingSchema = [
  `CREATE TABLE costCenterInfo (
     clientId INTEGER NOT NULL REFERENCES clients(id), dimension INTEGER NOT NULL, nr TEXT NOT NULL,
     parent TEXT, area TEXT NOT NULL DEFAULT 'none', type TEXT, groupName TEXT, responsible TEXT, space REAL, staff REAL,
     start TEXT, "end" TEXT, partnerId INTEGER REFERENCES partners(id) ON DELETE SET NULL, planRevenue INTEGER, planCost INTEGER, status TEXT, note TEXT,
     PRIMARY KEY (clientId, dimension, nr));
   CREATE TABLE costAssignments (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), entryId INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
     cost1 TEXT, cost2 TEXT, share REAL NOT NULL DEFAULT 1, source TEXT NOT NULL DEFAULT 'manual', createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX costAssignmentsByEntry ON costAssignments(entryId);
   CREATE INDEX costAssignmentsByClient ON costAssignments(clientId);
   CREATE TABLE costKeys (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, kind TEXT NOT NULL, unit TEXT, shares TEXT NOT NULL DEFAULT '{}');
   CREATE TABLE costRules (
     clientId INTEGER NOT NULL REFERENCES clients(id), account TEXT NOT NULL, cost1 TEXT, cost2 TEXT, keyId INTEGER REFERENCES costKeys(id), PRIMARY KEY (clientId, account));
   CREATE TABLE costAllocations (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), position INTEGER NOT NULL, name TEXT NOT NULL, sender TEXT NOT NULL,
     method TEXT NOT NULL, percent REAL, price INTEGER, keyId INTEGER NOT NULL REFERENCES costKeys(id), active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE costRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, base INTEGER NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER,
     UNIQUE (clientId, month));
   CREATE TABLE costRunLines (
     id INTEGER PRIMARY KEY, runId INTEGER NOT NULL REFERENCES costRuns(id) ON DELETE CASCADE, position INTEGER NOT NULL, name TEXT NOT NULL,
     sender TEXT NOT NULL, receiver TEXT NOT NULL, amount INTEGER NOT NULL);
   CREATE INDEX costRunLinesByRun ON costRunLines(runId);
   CREATE TABLE imputedCosts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL, name TEXT NOT NULL, base INTEGER NOT NULL,
     rate REAL, years REAL, cost1 TEXT, start TEXT NOT NULL, "end" TEXT, active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE costPlans (
     clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), dimension INTEGER NOT NULL, nr TEXT NOT NULL,
     row TEXT NOT NULL, months TEXT NOT NULL, PRIMARY KEY (clientId, fiscalYearId, dimension, nr, row));
   CREATE TABLE priceCalculations (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, data TEXT NOT NULL, updatedAt TEXT NOT NULL, updatedBy INTEGER);
   CREATE TABLE businessPlans (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), name TEXT NOT NULL,
     active INTEGER NOT NULL DEFAULT 0, scenario TEXT NOT NULL DEFAULT 'base', data TEXT NOT NULL, note TEXT, updatedAt TEXT NOT NULL, updatedBy INTEGER);
   CREATE UNIQUE INDEX businessPlansActive ON businessPlans(clientId, fiscalYearId) WHERE active = 1;
   CREATE TABLE liquidityItems (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, amount INTEGER NOT NULL, kind TEXT NOT NULL,
     date TEXT NOT NULL, repeat TEXT NOT NULL DEFAULT 'none', until TEXT, active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE liquidityMoves (
     clientId INTEGER NOT NULL REFERENCES clients(id), ref TEXT NOT NULL, date TEXT, hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (clientId, ref));
   CREATE TABLE consolidationGroups (id INTEGER PRIMARY KEY, name TEXT NOT NULL, parentId INTEGER NOT NULL REFERENCES clients(id), taxRate REAL NOT NULL DEFAULT 30, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE groupMembers (
     id INTEGER PRIMARY KEY, groupId INTEGER NOT NULL REFERENCES consolidationGroups(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id),
     share REAL NOT NULL, acquired TEXT NOT NULL, price INTEGER NOT NULL, equity INTEGER NOT NULL, reserves INTEGER NOT NULL DEFAULT 0, reserveYears REAL NOT NULL DEFAULT 10,
     goodwillYears REAL NOT NULL DEFAULT 10, currency TEXT NOT NULL DEFAULT 'EUR', equityRate REAL NOT NULL DEFAULT 1, UNIQUE (groupId, clientId));
   CREATE TABLE groupRates (memberId INTEGER NOT NULL REFERENCES groupMembers(id) ON DELETE CASCADE, year TEXT NOT NULL, closing REAL NOT NULL, average REAL NOT NULL, PRIMARY KEY (memberId, year));
   CREATE TABLE groupLinks (
     id INTEGER PRIMARY KEY, groupId INTEGER NOT NULL REFERENCES consolidationGroups(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id),
     account TEXT NOT NULL, otherId INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE, UNIQUE (groupId, clientId, account));
   CREATE TABLE groupStocks (
     id INTEGER PRIMARY KEY, groupId INTEGER NOT NULL REFERENCES consolidationGroups(id) ON DELETE CASCADE, year TEXT NOT NULL, sellerId INTEGER NOT NULL REFERENCES clients(id),
     buyerId INTEGER NOT NULL REFERENCES clients(id), position TEXT NOT NULL, amount INTEGER NOT NULL, margin REAL NOT NULL);
   CREATE TABLE groupAdjustments (
     id INTEGER PRIMARY KEY, groupId INTEGER NOT NULL REFERENCES consolidationGroups(id) ON DELETE CASCADE, year TEXT NOT NULL, text TEXT NOT NULL,
     debit TEXT NOT NULL, credit TEXT NOT NULL, amount INTEGER NOT NULL);`,
  `CREATE TABLE babTemplates (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, data TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0,
     updatedAt TEXT NOT NULL, updatedBy INTEGER);
   CREATE INDEX babTemplatesByClient ON babTemplates(clientId);
   CREATE TABLE groupReports (
     groupId INTEGER NOT NULL REFERENCES consolidationGroups(id) ON DELETE CASCADE, year TEXT NOT NULL, data TEXT NOT NULL, updatedAt TEXT NOT NULL, updatedBy INTEGER,
     PRIMARY KEY (groupId, year));`,
  // Method and influence (§§ 290, 310 to 312 HGB). Until now every company was included in full.
  `ALTER TABLE groupMembers ADD COLUMN method TEXT NOT NULL DEFAULT 'full';
   ALTER TABLE groupMembers ADD COLUMN influence TEXT;
   ALTER TABLE groupMembers ADD COLUMN reason TEXT NOT NULL DEFAULT '';
   UPDATE groupMembers SET influence = 'control' WHERE share > 50;
   CREATE TABLE groupFigures (
     memberId INTEGER NOT NULL REFERENCES groupMembers(id) ON DELETE CASCADE, year TEXT NOT NULL, equity INTEGER NOT NULL, result INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (memberId, year));`,
  // Later purchases and sales, and the way shares are treated that change hands while control stays (DRS 23).
  `CREATE TABLE groupSteps (
     id INTEGER PRIMARY KEY, memberId INTEGER NOT NULL REFERENCES groupMembers(id) ON DELETE CASCADE, day TEXT NOT NULL, share REAL NOT NULL, price INTEGER NOT NULL, method TEXT NOT NULL, influence TEXT NOT NULL,
     reason TEXT NOT NULL DEFAULT '', equity INTEGER, paid INTEGER NOT NULL DEFAULT 0, reserves INTEGER NOT NULL DEFAULT 0, reserveYears REAL NOT NULL DEFAULT 10, goodwillYears REAL NOT NULL DEFAULT 10, rate REAL, UNIQUE (memberId, day));
   ALTER TABLE consolidationGroups ADD COLUMN shareView TEXT NOT NULL DEFAULT 'purchase';
   ALTER TABLE consolidationGroups ADD COLUMN segments TEXT;`,
  // The group accounts of a municipality are kept on its own page. A resting member keeps what was entered for it, but does not count.
  `ALTER TABLE consolidationGroups ADD COLUMN municipal INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE groupMembers ADD COLUMN resting INTEGER NOT NULL DEFAULT 0;`,
]
