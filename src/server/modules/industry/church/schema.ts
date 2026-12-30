export const churchSchema: string[] = [
  `CREATE TABLE churchCapital (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL, giver TEXT, note TEXT);
   CREATE INDEX churchCapitalByClient ON churchCapital(clientId, date);
   CREATE TABLE churchShifts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, name TEXT NOT NULL, book INTEGER NOT NULL, proceeds INTEGER NOT NULL, costs INTEGER NOT NULL DEFAULT 0, note TEXT);
   CREATE INDEX churchShiftsByClient ON churchShifts(clientId, date);
   CREATE TABLE churchAssets (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), account TEXT, name TEXT NOT NULL, kind TEXT NOT NULL, part TEXT NOT NULL,
     book INTEGER NOT NULL DEFAULT 0, market INTEGER, UNIQUE (fiscalYearId, account));
   CREATE INDEX churchAssetsByClient ON churchAssets(clientId, fiscalYearId);
   CREATE TABLE churchActivities (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, sovereign INTEGER NOT NULL DEFAULT 0, assets INTEGER NOT NULL DEFAULT 0, lease INTEGER NOT NULL DEFAULT 0,
     competition INTEGER NOT NULL DEFAULT 0, note TEXT);
   CREATE TABLE churchActivityYears (
     clientId INTEGER NOT NULL REFERENCES clients(id), activityId INTEGER NOT NULL REFERENCES churchActivities(id) ON DELETE CASCADE, year INTEGER NOT NULL, turnover INTEGER NOT NULL, profit INTEGER, PRIMARY KEY (activityId, year));`,
]
