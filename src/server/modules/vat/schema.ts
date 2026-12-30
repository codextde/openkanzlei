export const vatSchema = [
  `CREATE TABLE vatReturns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id),
     kind TEXT NOT NULL CHECK (kind IN ('ustva','sva','dfv','zm','oss','ust')), period TEXT NOT NULL,
     figures TEXT NOT NULL, options TEXT NOT NULL DEFAULT '{}', payable INTEGER NOT NULL DEFAULT 0, corrected INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','filed')), filingId INTEGER, filedAt TEXT, reference TEXT,
     entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX vatReturnsByPeriod ON vatReturns(clientId, kind, period, id);
   CREATE UNIQUE INDEX vatReturnsOpen ON vatReturns(clientId, kind, period) WHERE status = 'prepared';
   CREATE INDEX vatReturnsByFiling ON vatReturns(filingId);
   CREATE TRIGGER vatReturnsFixed BEFORE UPDATE OF clientId, kind, period, figures, options, payable, corrected, status, filingId, filedAt ON vatReturns WHEN OLD.status = 'filed'
     BEGIN SELECT RAISE(ABORT, 'Diese Meldung ist abgegeben und festgeschrieben.'); END;
   CREATE TRIGGER vatReturnsKept BEFORE DELETE ON vatReturns WHEN OLD.status = 'filed'
     BEGIN SELECT RAISE(ABORT, 'Diese Meldung ist abgegeben und festgeschrieben.'); END;

   CREATE TABLE vatIdChecks (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), vatId TEXT NOT NULL, service TEXT NOT NULL CHECK (service IN ('evatr','vies')),
     at TEXT NOT NULL, result TEXT NOT NULL CHECK (result IN ('valid','invalid')), code TEXT, message TEXT, requestId TEXT,
     name TEXT, city TEXT, matches TEXT NOT NULL DEFAULT '{}', answer TEXT NOT NULL, userId INTEGER);
   CREATE INDEX vatIdChecksByNumber ON vatIdChecks(clientId, vatId, id);
   CREATE TRIGGER vatIdChecksFixed BEFORE UPDATE ON vatIdChecks BEGIN SELECT RAISE(ABORT, 'Der Nachweis ist festgeschrieben.'); END;

   CREATE TABLE vatAssets (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, land INTEGER NOT NULL DEFAULT 0,
     start TEXT NOT NULL, inputTax INTEGER NOT NULL, deducted REAL NOT NULL, note TEXT, createdAt TEXT NOT NULL);
   CREATE INDEX vatAssetsByClient ON vatAssets(clientId);
   CREATE TABLE vatAssetYears (
     assetId INTEGER NOT NULL REFERENCES vatAssets(id) ON DELETE CASCADE, year INTEGER NOT NULL, used REAL NOT NULL, entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL, PRIMARY KEY (assetId, year));`,
  // Numbers waiting for the BZSt; nextAt is empty when nothing more happens by itself. A row goes when the answer is there.
  `CREATE TABLE vatIdQueue (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE, vatId TEXT NOT NULL, planned INTEGER NOT NULL DEFAULT 0,
     nextAt TEXT, tries INTEGER NOT NULL DEFAULT 0, error TEXT, createdAt TEXT NOT NULL, userId INTEGER, UNIQUE (clientId, vatId));
   CREATE INDEX vatIdQueueNext ON vatIdQueue(nextAt) WHERE nextAt IS NOT NULL;`,
  // The purchase of a municipality an asset came from.
  'ALTER TABLE vatAssets ADD COLUMN publicItemId INTEGER REFERENCES publicItems(id) ON DELETE SET NULL;',
]
