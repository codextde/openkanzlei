export const auditSchema = [
  `
  CREATE TABLE auditRuns (
    fiscalYearId INTEGER PRIMARY KEY REFERENCES fiscalYears(id), clientId INTEGER NOT NULL REFERENCES clients(id), entries INTEGER NOT NULL, state TEXT NOT NULL, checks TEXT NOT NULL, at TEXT NOT NULL, userId INTEGER);
  CREATE TABLE auditFindings (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), kind TEXT NOT NULL, key TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('high','medium','low')), title TEXT NOT NULL, reason TEXT NOT NULL, entryIds TEXT NOT NULL, amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','clear','error')), note TEXT, decidedAt TEXT, decidedBy INTEGER, gone INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL,
    UNIQUE (fiscalYearId, kind, key));

  CREATE TABLE auditFiles (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL UNIQUE REFERENCES fiscalYears(id), plan TEXT NOT NULL, checklist TEXT NOT NULL DEFAULT '{}',
    finishedAt TEXT, finishedBy INTEGER, documentId INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE TABLE auditRisks (
    id INTEGER PRIMARY KEY, fileId INTEGER NOT NULL REFERENCES auditFiles(id) ON DELETE CASCADE, position TEXT NOT NULL, title TEXT NOT NULL, likelihood INTEGER NOT NULL CHECK (likelihood BETWEEN 1 AND 3), impact INTEGER NOT NULL CHECK (impact BETWEEN 1 AND 3), response TEXT NOT NULL DEFAULT '');
  CREATE INDEX auditRisksByFile ON auditRisks(fileId);
  CREATE TABLE auditSteps (
    id INTEGER PRIMARY KEY, fileId INTEGER NOT NULL REFERENCES auditFiles(id) ON DELETE CASCADE, position TEXT NOT NULL, text TEXT NOT NULL, own INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','done','skipped')), note TEXT, at TEXT, userId INTEGER);
  CREATE INDEX auditStepsByFile ON auditSteps(fileId);
  CREATE TABLE auditCorrections (
    id INTEGER PRIMARY KEY, fileId INTEGER NOT NULL REFERENCES auditFiles(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, text TEXT NOT NULL, debit TEXT NOT NULL, credit TEXT NOT NULL, taxKey TEXT, amount INTEGER NOT NULL CHECK (amount > 0),
    state TEXT NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','booked','waived')), reason TEXT, entryId INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX auditCorrectionsByFile ON auditCorrections(fileId);
  CREATE INDEX auditCorrectionsByEntry ON auditCorrections(entryId) WHERE entryId IS NOT NULL;
  CREATE TABLE auditSamples (
    id INTEGER PRIMARY KEY, fileId INTEGER NOT NULL REFERENCES auditFiles(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, name TEXT NOT NULL, source TEXT NOT NULL, account TEXT, method TEXT NOT NULL CHECK (method IN ('random','units')),
    seed INTEGER NOT NULL, confidence REAL NOT NULL, tolerable INTEGER NOT NULL, "interval" INTEGER, count INTEGER NOT NULL, total INTEGER NOT NULL, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX auditSamplesByFile ON auditSamples(fileId);
  CREATE TABLE auditSampleItems (
    id INTEGER PRIMARY KEY, sampleId INTEGER NOT NULL REFERENCES auditSamples(id) ON DELETE CASCADE, ref INTEGER NOT NULL, account TEXT, date TEXT, doc TEXT, text TEXT, amount INTEGER NOT NULL, hits INTEGER NOT NULL DEFAULT 1, certain INTEGER NOT NULL DEFAULT 0,
    audited INTEGER, note TEXT);
  CREATE INDEX auditSampleItemsBySample ON auditSampleItems(sampleId);`,
  `CREATE TABLE auditSources (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, supplier TEXT NOT NULL DEFAULT '', start TEXT NOT NULL, "end" TEXT NOT NULL, entries INTEGER NOT NULL, skipped INTEGER NOT NULL DEFAULT 0,
    accounts TEXT NOT NULL, checks TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX auditSourcesByClient ON auditSources(clientId);
  CREATE TABLE auditSourceRows (
    sourceId INTEGER NOT NULL REFERENCES auditSources(id) ON DELETE CASCADE, n INTEGER NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL, side TEXT NOT NULL, account TEXT NOT NULL, contra TEXT NOT NULL, taxKey TEXT, doc1 TEXT, text TEXT, phase TEXT NOT NULL, reversal INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (sourceId, n)) WITHOUT ROWID;
  CREATE TABLE auditSourceFindings (
    id INTEGER PRIMARY KEY, sourceId INTEGER NOT NULL REFERENCES auditSources(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL, reason TEXT NOT NULL, entryIds TEXT NOT NULL, amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','clear','error')), note TEXT, decidedAt TEXT, decidedBy INTEGER);
  CREATE INDEX auditSourceFindingsBySource ON auditSourceFindings(sourceId);`,
  // A layered sample has the method "random" and its layers beside it: the first table allows only two methods.
  `ALTER TABLE auditSamples ADD COLUMN layers TEXT;
  ALTER TABLE auditSampleItems ADD COLUMN layer INTEGER;
  ALTER TABLE auditFiles ADD COLUMN opinion TEXT;
  CREATE TABLE auditPapers (
    id INTEGER PRIMARY KEY, fileId INTEGER NOT NULL REFERENCES auditFiles(id) ON DELETE CASCADE, position TEXT NOT NULL, stepId INTEGER REFERENCES auditSteps(id) ON DELETE SET NULL, documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX auditPapersByFile ON auditPapers(fileId);
  CREATE INDEX auditPapersByDocument ON auditPapers(documentId);
  CREATE TABLE auditSigns (
    fileId INTEGER NOT NULL REFERENCES auditFiles(id) ON DELETE CASCADE, position TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('preparer','reviewer')), userId INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (fileId, position, role)) WITHOUT ROWID;
  CREATE TABLE auditRequests (
    id INTEGER PRIMARY KEY, fileId INTEGER NOT NULL REFERENCES auditFiles(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('bank','lawyer','other')), name TEXT NOT NULL, street TEXT, zip TEXT, city TEXT,
    replyBy TEXT NOT NULL, accounts TEXT NOT NULL DEFAULT '[]', sentAt TEXT, remindedAt TEXT, answeredAt TEXT, result TEXT CHECK (result IN ('agreed','differs','none')), note TEXT, documentId INTEGER REFERENCES documents(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX auditRequestsByFile ON auditRequests(fileId);`,
]
