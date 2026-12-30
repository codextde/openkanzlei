export const farmingSchema: string[] = [
  `CREATE TABLE farmParcels (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, municipality TEXT, district TEXT, field TEXT, parcel TEXT,
     area REAL NOT NULL, use TEXT NOT NULL, held TEXT NOT NULL CHECK (held IN ('own','leased','out')), partner TEXT, rent INTEGER, "from" TEXT NOT NULL, until TEXT, notes TEXT);
   CREATE INDEX farmParcelsByClient ON farmParcels(clientId);
   CREATE TABLE farmPayments (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL, paidOn TEXT, notes TEXT);
   CREATE INDEX farmPaymentsByClient ON farmPayments(clientId, year);
   CREATE TABLE farmHerds (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, animal TEXT NOT NULL, boughtAs TEXT, use TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
   CREATE INDEX farmHerdsByClient ON farmHerds(clientId);
   CREATE TABLE farmMoves (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), herdId INTEGER NOT NULL REFERENCES farmHerds(id), date TEXT NOT NULL, kind TEXT NOT NULL,
     count INTEGER NOT NULL CHECK (count > 0), toHerdId INTEGER REFERENCES farmHerds(id), notes TEXT);
   CREATE INDEX farmMovesByClient ON farmMoves(clientId, date);
   CREATE TABLE farmStock (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), kind TEXT NOT NULL CHECK (kind IN ('animals','field','goods')),
     name TEXT NOT NULL, quantity REAL NOT NULL, unit TEXT NOT NULL, value INTEGER NOT NULL);
   CREATE INDEX farmStockByYear ON farmStock(clientId, fiscalYearId);
   CREATE TABLE farmAverages (clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), method TEXT NOT NULL, manual TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (clientId, fiscalYearId));
   CREATE TABLE farmGains (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, amount INTEGER NOT NULL, name TEXT NOT NULL);
   CREATE INDEX farmGainsByClient ON farmGains(clientId, date);`,
]
