export const estateSchema: string[] = [
  `CREATE TABLE estateObjects (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('house','weg')), name TEXT NOT NULL, street TEXT, zip TEXT, city TEXT,
     cost1 TEXT NOT NULL, bank TEXT, books INTEGER NOT NULL DEFAULT 1, heatShare REAL NOT NULL DEFAULT 70, basis TEXT NOT NULL DEFAULT 'degree' CHECK (basis IN ('degree','time')),
     shop INTEGER NOT NULL DEFAULT 0, limits INTEGER NOT NULL DEFAULT 0, since TEXT, note TEXT, UNIQUE (clientId, cost1));
   CREATE TABLE estateUnits (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), objectId INTEGER NOT NULL REFERENCES estateObjects(id) ON DELETE CASCADE, nr TEXT NOT NULL, name TEXT,
     area REAL NOT NULL DEFAULT 0, mea REAL NOT NULL DEFAULT 0, UNIQUE (objectId, nr));
   CREATE TABLE estateLeases (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), unitId INTEGER NOT NULL REFERENCES estateUnits(id) ON DELETE CASCADE, partnerId INTEGER NOT NULL REFERENCES partners(id),
     start TEXT NOT NULL, "end" TEXT, persons REAL NOT NULL DEFAULT 1, dueDay INTEGER NOT NULL DEFAULT 3, collect INTEGER NOT NULL DEFAULT 0, deposit INTEGER NOT NULL DEFAULT 0, note TEXT);
   CREATE INDEX estateLeasesByUnit ON estateLeases(unitId);
   CREATE TABLE estateTerms (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), leaseId INTEGER NOT NULL REFERENCES estateLeases(id) ON DELETE CASCADE, "from" TEXT NOT NULL,
     rent INTEGER NOT NULL, costs INTEGER NOT NULL, heating INTEGER NOT NULL, parking INTEGER NOT NULL, reserve INTEGER NOT NULL, UNIQUE (leaseId, "from"));
   CREATE TABLE estateDues (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), leaseId INTEGER NOT NULL REFERENCES estateLeases(id) ON DELETE CASCADE, month TEXT NOT NULL,
     rent INTEGER NOT NULL, costs INTEGER NOT NULL, heating INTEGER NOT NULL, parking INTEGER NOT NULL, reserve INTEGER NOT NULL, doc1 TEXT NOT NULL, entryIds TEXT NOT NULL DEFAULT '{}', UNIQUE (leaseId, month));
   CREATE TABLE estateMeters (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), unitId INTEGER NOT NULL REFERENCES estateUnits(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('heat','hotWater','water')), nr TEXT NOT NULL);
   CREATE TABLE estateReadings (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), meterId INTEGER NOT NULL REFERENCES estateMeters(id) ON DELETE CASCADE, date TEXT NOT NULL, value REAL NOT NULL, UNIQUE (meterId, date));
   CREATE TABLE estateStatements (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), objectId INTEGER NOT NULL REFERENCES estateObjects(id) ON DELETE CASCADE, "from" TEXT NOT NULL, "to" TEXT NOT NULL,
     data TEXT NOT NULL, sentOn TEXT, result TEXT, entryIds TEXT NOT NULL DEFAULT '[]', updatedAt TEXT NOT NULL, UNIQUE (objectId, "from"));
   CREATE TABLE estatePlans (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), objectId INTEGER NOT NULL REFERENCES estateObjects(id) ON DELETE CASCADE, year INTEGER NOT NULL,
     lines TEXT NOT NULL, reserve INTEGER NOT NULL DEFAULT 0, decidedOn TEXT, UNIQUE (objectId, year));`,
]
