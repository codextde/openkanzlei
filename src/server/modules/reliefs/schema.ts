export const reliefSchema = [
  `CREATE TABLE researchProjects (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), title TEXT NOT NULL, number TEXT, mode TEXT NOT NULL CHECK (mode IN ('own','contract','cooperation')),
     start TEXT NOT NULL, "end" TEXT, appliedOn TEXT, decidedOn TEXT, certificate TEXT, aid INTEGER NOT NULL DEFAULT 0, note TEXT, createdAt TEXT NOT NULL);
   CREATE INDEX researchProjectsByClient ON researchProjects(clientId);
   CREATE TABLE researchCosts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalEnd TEXT NOT NULL, projectId INTEGER REFERENCES researchProjects(id) ON DELETE CASCADE,
     kind TEXT NOT NULL CHECK (kind IN ('person','contract','asset','funding')), data TEXT NOT NULL);
   CREATE INDEX researchCostsByYear ON researchCosts(clientId, fiscalEnd);
   CREATE TABLE researchHours (
     personId INTEGER NOT NULL REFERENCES researchCosts(id) ON DELETE CASCADE, projectId INTEGER NOT NULL REFERENCES researchProjects(id) ON DELETE CASCADE, date TEXT NOT NULL,
     minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 1440), PRIMARY KEY (personId, projectId, date)) WITHOUT ROWID;
   CREATE TABLE researchYears (
     clientId INTEGER NOT NULL REFERENCES clients(id), fiscalEnd TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', filedOn TEXT, ticket TEXT, filedAmount INTEGER, PRIMARY KEY (clientId, fiscalEnd));

   CREATE TABLE energyYears (clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, firm TEXT NOT NULL CHECK (firm IN ('production','farm','other')), PRIMARY KEY (clientId, year));
   CREATE TABLE energyUse (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, month INTEGER, energy TEXT NOT NULL, use TEXT NOT NULL, quantity REAL NOT NULL CHECK (quantity > 0), note TEXT);
   CREATE INDEX energyUseByYear ON energyUse(clientId, year);
   CREATE TABLE energyClaims (
     clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, relief TEXT NOT NULL, filedOn TEXT NOT NULL, amount INTEGER NOT NULL, paidOn TEXT, paid INTEGER, PRIMARY KEY (clientId, year, relief));

   CREATE TABLE dutyAnswers (clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (clientId, year));
   CREATE TABLE dutiesDone (clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, duty TEXT NOT NULL, doneOn TEXT NOT NULL, doneBy INTEGER, PRIMARY KEY (clientId, year, duty));`,
  `CREATE TABLE dutyReports (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('cbcr','dac6','matrix','mintax','intrastat')), data TEXT NOT NULL,
     version INTEGER NOT NULL DEFAULT 1, updatedAt TEXT NOT NULL, updatedBy INTEGER);
   CREATE INDEX dutyReportsByYear ON dutyReports(clientId, kind, year);
   CREATE TABLE dutyFiles (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), reportId INTEGER NOT NULL REFERENCES dutyReports(id) ON DELETE CASCADE, seq INTEGER NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL,
     sent TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (reportId, seq));
   CREATE TABLE intrastatLines (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, flow TEXT NOT NULL CHECK (flow IN ('A','D')), entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL,
     partner TEXT NOT NULL DEFAULT '', doc TEXT NOT NULL DEFAULT '', data TEXT NOT NULL);
   CREATE INDEX intrastatLinesByMonth ON intrastatLines(clientId, month);
   CREATE TABLE dutyQuantities (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('packaging','plastic')), month TEXT NOT NULL, material TEXT NOT NULL, kg REAL NOT NULL CHECK (kg > 0), note TEXT NOT NULL DEFAULT '');
   CREATE INDEX dutyQuantitiesByMonth ON dutyQuantities(clientId, kind, month);`,
  `ALTER TABLE energyUse ADD COLUMN trip TEXT;
   ALTER TABLE energyYears ADD COLUMN facts TEXT NOT NULL DEFAULT '{}';
   CREATE TABLE energyPeriods (
     clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, relief TEXT NOT NULL, period TEXT NOT NULL CHECK (period IN ('half','quarter','month')), PRIMARY KEY (clientId, year, relief));
   CREATE TABLE energyClaimsNew (
     clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, relief TEXT NOT NULL, part INTEGER NOT NULL DEFAULT 0, filedOn TEXT NOT NULL, amount INTEGER NOT NULL, paidOn TEXT, paid INTEGER,
     PRIMARY KEY (clientId, year, relief, part));
   INSERT INTO energyClaimsNew (clientId, year, relief, filedOn, amount, paidOn, paid) SELECT clientId, year, relief, filedOn, amount, paidOn, paid FROM energyClaims;
   DROP TABLE energyClaims;
   ALTER TABLE energyClaimsNew RENAME TO energyClaims;
   ALTER TABLE researchProjects ADD COLUMN application TEXT NOT NULL DEFAULT '{}';`,
  // Kinds of reports are checked where they are saved. The files move first: dropping their parent would take them along.
  `CREATE TABLE dutyReportsNew (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updatedAt TEXT NOT NULL, updatedBy INTEGER);
   INSERT INTO dutyReportsNew (id, clientId, year, kind, data, version, updatedAt, updatedBy) SELECT id, clientId, year, kind, data, version, updatedAt, updatedBy FROM dutyReports;
   CREATE TABLE dutyFilesNew (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), reportId INTEGER NOT NULL REFERENCES dutyReportsNew(id) ON DELETE CASCADE, seq INTEGER NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL,
     sent TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (reportId, seq));
   INSERT INTO dutyFilesNew (id, clientId, reportId, seq, name, content, sent, createdAt, createdBy) SELECT id, clientId, reportId, seq, name, content, sent, createdAt, createdBy FROM dutyFiles;
   DROP TABLE dutyFiles;
   DROP TABLE dutyReports;
   ALTER TABLE dutyReportsNew RENAME TO dutyReports;
   ALTER TABLE dutyFilesNew RENAME TO dutyFiles;
   CREATE INDEX dutyReportsByYear ON dutyReports(clientId, kind, year);`,
  `CREATE TABLE drinkTaxRows (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, way TEXT NOT NULL, product TEXT NOT NULL DEFAULT '', sugar REAL NOT NULL, litres REAL NOT NULL CHECK (litres > 0));
   CREATE INDEX drinkTaxRowsByMonth ON drinkTaxRows(clientId, month);
   CREATE TABLE drinkTaxYears (
     clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, small INTEGER NOT NULL DEFAULT 0, makerMonthly INTEGER NOT NULL DEFAULT 0, buyerMonthly INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (clientId, year));
   CREATE TABLE drinkTaxFiled (
     clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, way TEXT NOT NULL, filedOn TEXT NOT NULL, amount INTEGER NOT NULL, PRIMARY KEY (clientId, month, way));`,
  // What was made in the year decides about § 24, and only the own drinks are free.
  `ALTER TABLE drinkTaxYears ADD COLUMN produced REAL;
   ALTER TABLE drinkTaxRows ADD COLUMN bought INTEGER NOT NULL DEFAULT 0;`,
]
