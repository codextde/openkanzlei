export const closingSchema = [
  `CREATE TABLE shareholders (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, firstName TEXT,
     role TEXT NOT NULL CHECK (role IN ('owner','unlimited','limited','shareholder')), person TEXT NOT NULL DEFAULT 'natural' CHECK (person IN ('natural','corporation','partnership')),
     manager INTEGER NOT NULL DEFAULT 0, numerator INTEGER NOT NULL DEFAULT 1, denominator INTEGER NOT NULL DEFAULT 1,
     nominal INTEGER, advance INTEGER NOT NULL DEFAULT 0, interest REAL NOT NULL DEFAULT 0,
     capitalAccount TEXT, privateAccounts TEXT NOT NULL DEFAULT '[]', loanAccount TEXT,
     taxNumber TEXT, taxId TEXT, street TEXT, zip TEXT, city TEXT, since TEXT, until TEXT);
   CREATE INDEX shareholdersByClient ON shareholders(clientId);
   CREATE TABLE closings (
     fiscalYearId INTEGER PRIMARY KEY REFERENCES fiscalYears(id), clientId INTEGER NOT NULL REFERENCES clients(id),
     data TEXT NOT NULL DEFAULT '{}', createdAt TEXT NOT NULL);
   CREATE TABLE closingSteps (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), key TEXT, section TEXT NOT NULL, title TEXT NOT NULL, hint TEXT, law TEXT,
     position INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','progress','done','none')), note TEXT,
     doneBy INTEGER, doneAt TEXT, reviewedBy INTEGER, reviewedAt TEXT);
   CREATE INDEX closingStepsByYear ON closingSteps(fiscalYearId);
   CREATE TABLE closingPapers (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), position TEXT NOT NULL, title TEXT NOT NULL, text TEXT, documentId INTEGER,
     createdAt TEXT NOT NULL, preparedBy INTEGER, preparedAt TEXT, reviewedBy INTEGER, reviewedAt TEXT);
   CREATE INDEX closingPapersByYear ON closingPapers(fiscalYearId);
   CREATE TABLE closingPoints (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), position TEXT, title TEXT NOT NULL, answer TEXT,
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')), asked INTEGER NOT NULL DEFAULT 0, userId INTEGER, createdBy INTEGER, createdAt TEXT NOT NULL, doneBy INTEGER, doneAt TEXT);
   CREATE INDEX closingPointsByYear ON closingPoints(fiscalYearId);
   CREATE TABLE closingWork (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), helper TEXT NOT NULL,
     input TEXT NOT NULL, updatedAt TEXT NOT NULL, updatedBy INTEGER, UNIQUE (fiscalYearId, helper));
   CREATE TABLE closingDeferrals (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), side TEXT NOT NULL CHECK (side IN ('active','passive')), title TEXT NOT NULL,
     amount INTEGER NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL, byDay INTEGER NOT NULL DEFAULT 0, account TEXT NOT NULL, booked TEXT NOT NULL, entryId INTEGER);
   CREATE INDEX closingDeferralsByClient ON closingDeferrals(clientId);
   CREATE TABLE closingProvisions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'other', account TEXT NOT NULL, expenseAccount TEXT NOT NULL,
     yearly INTEGER NOT NULL DEFAULT 0, taxRule TEXT NOT NULL DEFAULT 'same' CHECK (taxRule IN ('same','discount','none')), note TEXT);
   CREATE INDEX closingProvisionsByClient ON closingProvisions(clientId);
   CREATE TABLE closingProvisionYears (
     provisionId INTEGER NOT NULL REFERENCES closingProvisions(id) ON DELETE CASCADE, fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     opening INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0, usedBooked INTEGER NOT NULL DEFAULT 0, need INTEGER NOT NULL DEFAULT 0, due TEXT, rate REAL, note TEXT, PRIMARY KEY (provisionId, fiscalYearId));
   CREATE TABLE closingNotes (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), block TEXT, section TEXT NOT NULL, title TEXT NOT NULL,
     text TEXT, position INTEGER NOT NULL DEFAULT 0, included INTEGER);
   CREATE INDEX closingNotesByYear ON closingNotes(fiscalYearId);
   CREATE TABLE closingVersions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), version INTEGER NOT NULL, kind TEXT NOT NULL, draft INTEGER NOT NULL,
     documentId INTEGER NOT NULL, balances TEXT NOT NULL DEFAULT '{}', note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX closingVersionsByYear ON closingVersions(fiscalYearId);
   CREATE TABLE closingEvents (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), at TEXT NOT NULL, userId INTEGER, action TEXT NOT NULL, reason TEXT);
   CREATE TABLE closingPublications (
     fiscalYearId INTEGER PRIMARY KEY REFERENCES fiscalYears(id), clientId INTEGER NOT NULL, way TEXT NOT NULL CHECK (way IN ('publish','deposit')),
     approvedOn TEXT, sentOn TEXT, orderNumber TEXT, publishedOn TEXT, proofId INTEGER, note TEXT);
   CREATE TABLE taxonomyMappings (clientId INTEGER NOT NULL REFERENCES clients(id), account TEXT NOT NULL, element TEXT NOT NULL, PRIMARY KEY (clientId, account));
   CREATE TABLE carryQueue (fiscalYearId INTEGER PRIMARY KEY REFERENCES fiscalYears(id), clientId INTEGER NOT NULL);`,
  `CREATE TABLE partnerAssets (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), shareholderId INTEGER NOT NULL REFERENCES shareholders(id), kind TEXT NOT NULL CHECK (kind IN ('special','supplement')),
     account TEXT NOT NULL, name TEXT NOT NULL, acquired TEXT NOT NULL, cost INTEGER NOT NULL, months INTEGER, rate INTEGER, takenOn TEXT, takenValue INTEGER, leftOn TEXT);
   CREATE INDEX partnerAssetsByClient ON partnerAssets(clientId);
   CREATE TABLE partnerEntries (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), shareholderId INTEGER NOT NULL REFERENCES shareholders(id),
     kind TEXT NOT NULL CHECK (kind IN ('special','supplement')), date TEXT NOT NULL, debit TEXT NOT NULL, credit TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), opening INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL,
     createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX partnerEntriesByYear ON partnerEntries(fiscalYearId);`,
  // Number of the partner in the annex FB, a partner's car with its private use, and the car an entry belongs to.
  `ALTER TABLE shareholders ADD COLUMN number INTEGER;
   UPDATE shareholders SET number = (SELECT COUNT(*) FROM shareholders s WHERE s.clientId = shareholders.clientId AND s.id <= shareholders.id);
   ALTER TABLE partnerAssets ADD COLUMN car TEXT;
   ALTER TABLE partnerEntries ADD COLUMN carId INTEGER REFERENCES partnerAssets(id) ON DELETE SET NULL;`,
]
