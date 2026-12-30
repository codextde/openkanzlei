export const ledgerSchema = [
  `CREATE TABLE partners (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('customer','supplier')),
     account TEXT NOT NULL, name TEXT NOT NULL, contact TEXT, street TEXT, zip TEXT, city TEXT, country TEXT NOT NULL DEFAULT 'DE',
     email TEXT, phone TEXT, vatId TEXT, taxNumber TEXT, iban TEXT, bic TEXT, customerNumber TEXT,
     termDays INTEGER, discountDays INTEGER, discountPercent REAL,
     dunningBlocked INTEGER NOT NULL DEFAULT 0, paymentBlocked INTEGER NOT NULL DEFAULT 0,
     mandateRef TEXT, mandateDate TEXT, defaultAccount TEXT, defaultTaxKey TEXT, notes TEXT, createdAt TEXT NOT NULL,
     UNIQUE (clientId, account));
   CREATE TABLE accountOverrides (
     clientId INTEGER NOT NULL REFERENCES clients(id), nr TEXT NOT NULL, name TEXT NOT NULL,
     basedOn TEXT, props TEXT NOT NULL DEFAULT '{}', hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (clientId, nr));
   CREATE TABLE costCenters (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), dimension INTEGER NOT NULL CHECK (dimension IN (1,2)),
     nr TEXT NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, UNIQUE (clientId, dimension, nr));
   CREATE TABLE batches (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     name TEXT NOT NULL, origin TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','committed')), committedAt TEXT, committedBy INTEGER,
     createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX batchesByClient ON batches(clientId, fiscalYearId);
   CREATE TABLE entries (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     batchId INTEGER NOT NULL REFERENCES batches(id), date TEXT NOT NULL, amount INTEGER NOT NULL, side TEXT NOT NULL CHECK (side IN ('S','H')),
     account TEXT NOT NULL, contra TEXT NOT NULL, taxKey TEXT, doc1 TEXT, doc2 TEXT, text TEXT, discount INTEGER,
     cost1 TEXT, cost2 TEXT, quantity REAL, dueDate TEXT, serviceDate TEXT, vatId TEXT, country TEXT, vatRate REAL,
     currency TEXT, fxAmount INTEGER, fxRate REAL, documentId INTEGER, book TEXT NOT NULL DEFAULT 'all', phase TEXT NOT NULL DEFAULT 'run',
     reversal INTEGER NOT NULL DEFAULT 0, reversalOf INTEGER REFERENCES entries(id), origin TEXT,
     journalNo INTEGER, hash TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX entriesByBatch ON entries(batchId);
   CREATE INDEX entriesByDate ON entries(clientId, date);
   CREATE INDEX entriesByDoc ON entries(clientId, doc1);
   CREATE INDEX entriesByOrigin ON entries(clientId, origin);
   CREATE INDEX entriesByDocument ON entries(documentId);
   CREATE UNIQUE INDEX entriesByJournal ON entries(fiscalYearId, journalNo) WHERE journalNo IS NOT NULL;
   CREATE TABLE postings (
     id INTEGER PRIMARY KEY, entryId INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, fiscalYearId INTEGER NOT NULL,
     date TEXT NOT NULL, phase TEXT NOT NULL, book TEXT NOT NULL, account TEXT NOT NULL, debit INTEGER NOT NULL, credit INTEGER NOT NULL,
     vatCode TEXT, vatBase INTEGER NOT NULL DEFAULT 0, vatRole TEXT, cost1 TEXT, cost2 TEXT, quantity REAL);
   CREATE INDEX postingsByAccount ON postings(clientId, fiscalYearId, account, date);
   CREATE INDEX postingsByEntry ON postings(entryId);
   CREATE INDEX postingsByVat ON postings(clientId, date) WHERE vatCode IS NOT NULL;
   CREATE INDEX postingsByCost ON postings(clientId, fiscalYearId, cost1) WHERE cost1 IS NOT NULL;

   CREATE TRIGGER entriesLockedUpdate BEFORE UPDATE ON entries WHEN OLD.journalNo IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'Diese Buchung ist festgeschrieben. Korrigieren geht nur mit einer Stornobuchung.'); END;
   CREATE TRIGGER entriesLockedDelete BEFORE DELETE ON entries WHEN OLD.journalNo IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'Diese Buchung ist festgeschrieben. Korrigieren geht nur mit einer Stornobuchung.'); END;
   CREATE TRIGGER postingsLockedInsert BEFORE INSERT ON postings WHEN (SELECT journalNo FROM entries WHERE id = NEW.entryId) IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'Diese Buchung ist festgeschrieben.'); END;
   CREATE TRIGGER postingsLockedUpdate BEFORE UPDATE ON postings WHEN (SELECT journalNo FROM entries WHERE id = OLD.entryId) IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'Diese Buchung ist festgeschrieben.'); END;
   CREATE TRIGGER postingsLockedDelete BEFORE DELETE ON postings WHEN (SELECT journalNo FROM entries WHERE id = OLD.entryId) IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'Diese Buchung ist festgeschrieben.'); END;
   CREATE TRIGGER batchesLocked BEFORE UPDATE ON batches WHEN OLD.status = 'committed'
     BEGIN SELECT RAISE(ABORT, 'Dieser Stapel ist festgeschrieben.'); END;
   CREATE TRIGGER batchesLockedDelete BEFORE DELETE ON batches WHEN OLD.status = 'committed'
     BEGIN SELECT RAISE(ABORT, 'Dieser Stapel ist festgeschrieben.'); END;`,
  // Who added an account: null is the user, "pack:hotel" an industry pack.
  'ALTER TABLE accountOverrides ADD COLUMN source TEXT;',
  // Charts of the firm. "like" is the four-digit account of the base chart that gives the functions, props what differs from it.
  `CREATE TABLE ownCharts (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, base TEXT NOT NULL CHECK (base IN ('skr03','skr04')), length INTEGER NOT NULL,
     createdAt TEXT NOT NULL, createdBy INTEGER, updatedAt TEXT NOT NULL);
   CREATE TABLE ownChartAccounts (
     chartId INTEGER NOT NULL REFERENCES ownCharts(id) ON DELETE CASCADE, nr TEXT NOT NULL, name TEXT NOT NULL, "like" TEXT,
     main INTEGER NOT NULL DEFAULT 0, guess INTEGER NOT NULL DEFAULT 0, props TEXT NOT NULL DEFAULT '{}', PRIMARY KEY (chartId, nr));
   CREATE TABLE clientCharts (clientId INTEGER PRIMARY KEY REFERENCES clients(id), chartId INTEGER NOT NULL REFERENCES ownCharts(id));`,
  // Sums of a year are read from the index alone; opening balances are few, but every report asks for them.
  `DROP INDEX postingsByAccount;
   CREATE INDEX postingsByAccount ON postings(clientId, fiscalYearId, account, date, phase, book, debit, credit);
   CREATE INDEX postingsOpening ON postings(clientId, fiscalYearId) WHERE phase = 'open';
   CREATE INDEX entriesForeign ON entries(clientId) WHERE fxAmount IS NOT NULL;`,
]
