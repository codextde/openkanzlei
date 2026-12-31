export const cashSchema = `
  CREATE TABLE cashBooks (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, account TEXT NOT NULL, start TEXT NOT NULL, opening INTEGER NOT NULL DEFAULT 0 CHECK (opening >= 0),
    kind TEXT NOT NULL DEFAULT 'drawer' CHECK (kind IN ('drawer','till')), transfer TEXT NOT NULL DEFAULT 'day' CHECK (transfer IN ('day','month')), cardAccount TEXT, costCenter TEXT,
    mapping TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL, UNIQUE (clientId, account));
  CREATE TABLE cashClosings (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, bookId INTEGER NOT NULL REFERENCES cashBooks(id), date TEXT NOT NULL, opening INTEGER NOT NULL, income INTEGER NOT NULL, expense INTEGER NOT NULL, balance INTEGER NOT NULL,
    countId INTEGER, hash TEXT NOT NULL, closedAt TEXT NOT NULL, closedBy INTEGER, UNIQUE (bookId, date));
  CREATE TABLE cashEntries (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), bookId INTEGER NOT NULL REFERENCES cashBooks(id), date TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'entry' CHECK (kind IN ('entry','report','count','reversal')), amount INTEGER NOT NULL, text TEXT NOT NULL, receipt TEXT, splits TEXT NOT NULL, costCenter TEXT, documentId INTEGER,
    number INTEGER, closingId INTEGER REFERENCES cashClosings(id), reversalOf INTEGER REFERENCES cashEntries(id), reason TEXT, entryIds TEXT NOT NULL DEFAULT '[]', transferredAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX cashEntriesByDate ON cashEntries(bookId, date);
  CREATE UNIQUE INDEX cashEntriesByNumber ON cashEntries(bookId, number) WHERE number IS NOT NULL;
  CREATE UNIQUE INDEX cashEntriesByReversal ON cashEntries(reversalOf) WHERE reversalOf IS NOT NULL;
  CREATE TABLE cashCounts (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, bookId INTEGER NOT NULL REFERENCES cashBooks(id), date TEXT NOT NULL, pieces TEXT NOT NULL, total INTEGER NOT NULL, expected INTEGER NOT NULL,
    note TEXT, countedBy TEXT NOT NULL, entryId INTEGER REFERENCES cashEntries(id), createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE INDEX cashCountsByDate ON cashCounts(bookId, date);
  CREATE TABLE cashReports (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, bookId INTEGER NOT NULL REFERENCES cashBooks(id), register TEXT NOT NULL, number TEXT NOT NULL, date TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('typed','dsfinvk')),
    cases TEXT NOT NULL, payments TEXT NOT NULL, total INTEGER NOT NULL, documentId INTEGER, entryId INTEGER NOT NULL REFERENCES cashEntries(id), cancelled INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER);
  CREATE UNIQUE INDEX cashReportsByNumber ON cashReports(bookId, register, number) WHERE cancelled = 0;
  CREATE TABLE cashTemplates (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('in','out')), account TEXT, taxKey TEXT, costCenter TEXT, position INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX cashTemplatesByClient ON cashTemplates(clientId, position);
  CREATE TABLE cashTills (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL, serial TEXT NOT NULL, maker TEXT, software TEXT, tseKind TEXT, tseSerial TEXT, tseCertificate TEXT, place TEXT,
    acquired TEXT NOT NULL, retired TEXT, reportedAt TEXT, retiredReportedAt TEXT, createdAt TEXT NOT NULL);
  CREATE INDEX cashTillsByClient ON cashTills(clientId);

  CREATE TRIGGER cashEntriesClosed BEFORE INSERT ON cashEntries WHEN EXISTS (SELECT 1 FROM cashClosings WHERE bookId = NEW.bookId AND date >= NEW.date)
    BEGIN SELECT RAISE(ABORT, 'Dieser Tag ist abgeschlossen.'); END;
  CREATE TRIGGER cashEntriesLocked BEFORE UPDATE OF bookId, date, kind, amount, text, receipt, number, closingId, reversalOf, reason, createdAt, createdBy ON cashEntries WHEN OLD.closingId IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'Dieser Tag ist abgeschlossen. Korrigieren geht nur mit einem Storno.'); END;
  CREATE TRIGGER cashEntriesBooked BEFORE UPDATE OF splits, costCenter ON cashEntries WHEN OLD.transferredAt IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'Diese Zeile steht schon in der Buchführung.'); END;
  CREATE TRIGGER cashEntriesKept BEFORE DELETE ON cashEntries WHEN OLD.closingId IS NOT NULL
    BEGIN SELECT RAISE(ABORT, 'Dieser Tag ist abgeschlossen. Korrigieren geht nur mit einem Storno.'); END;
  CREATE TRIGGER cashCountsLocked BEFORE UPDATE OF bookId, date, pieces, total, expected, note, countedBy ON cashCounts BEGIN SELECT RAISE(ABORT, 'Ein Zählprotokoll lässt sich nicht ändern.'); END;
  CREATE TRIGGER cashCountsKept BEFORE DELETE ON cashCounts BEGIN SELECT RAISE(ABORT, 'Ein Zählprotokoll lässt sich nicht löschen.'); END;
  CREATE TRIGGER cashClosingsLocked BEFORE UPDATE ON cashClosings BEGIN SELECT RAISE(ABORT, 'Ein Tagesabschluss lässt sich nicht ändern.'); END;
  CREATE TRIGGER cashClosingsKept BEFORE DELETE ON cashClosings BEGIN SELECT RAISE(ABORT, 'Ein Tagesabschluss lässt sich nicht löschen.'); END;`

/** Second step: closings after the DFKA taxonomy, and the archive of single receipts. Nothing here is posted. */
export const archiveSchema = `
  CREATE TABLE cashReportsNew (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, bookId INTEGER NOT NULL REFERENCES cashBooks(id), register TEXT NOT NULL, number TEXT NOT NULL, date TEXT NOT NULL, source TEXT NOT NULL CHECK (source IN ('typed','dsfinvk','dfka')),
    cases TEXT NOT NULL, payments TEXT NOT NULL, total INTEGER NOT NULL, documentId INTEGER, entryId INTEGER NOT NULL REFERENCES cashEntries(id), cancelled INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER);
  INSERT INTO cashReportsNew SELECT id, clientId, bookId, register, number, date, source, cases, payments, total, documentId, entryId, cancelled, createdAt, createdBy FROM cashReports;
  DROP TABLE cashReports;
  ALTER TABLE cashReportsNew RENAME TO cashReports;
  CREATE UNIQUE INDEX cashReportsByNumber ON cashReports(bookId, register, number) WHERE cancelled = 0;

  CREATE TABLE tillRegisters (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, serial TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', software TEXT NOT NULL DEFAULT '', UNIQUE (clientId, name));
  CREATE TABLE tillUnits (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), serial TEXT NOT NULL, algorithm TEXT NOT NULL DEFAULT '', compared TEXT, UNIQUE (clientId, serial));
  CREATE TABLE tillFiles (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), documentId INTEGER NOT NULL, format TEXT NOT NULL CHECK (format IN ('dsfinvk','dfka','tse')), name TEXT NOT NULL,
    start TEXT, "end" TEXT, closings INTEGER NOT NULL DEFAULT 0, receipts INTEGER NOT NULL DEFAULT 0, problems TEXT NOT NULL DEFAULT '[]',
    unitId INTEGER REFERENCES tillUnits(id), fingerprint TEXT, device TEXT, signatures TEXT, pending INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (clientId, fingerprint));
  CREATE TABLE tillClosings (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, registerId INTEGER NOT NULL REFERENCES tillRegisters(id), fileId INTEGER NOT NULL REFERENCES tillFiles(id) ON DELETE CASCADE, number TEXT NOT NULL, createdAt TEXT NOT NULL, date TEXT NOT NULL,
    total INTEGER NOT NULL, cash INTEGER NOT NULL, cases TEXT NOT NULL, payments TEXT NOT NULL, problems TEXT NOT NULL DEFAULT '[]', receipts INTEGER NOT NULL DEFAULT 0, UNIQUE (registerId, number, createdAt));
  CREATE INDEX tillClosingsByDate ON tillClosings(clientId, date);
  CREATE INDEX tillClosingsByFile ON tillClosings(fileId);
  CREATE TABLE tillReceipts (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, closingId INTEGER NOT NULL REFERENCES tillClosings(id) ON DELETE CASCADE, uid TEXT NOT NULL, number TEXT NOT NULL, type TEXT NOT NULL, name TEXT NOT NULL, void INTEGER NOT NULL, voids TEXT,
    start TEXT NOT NULL, "end" TEXT NOT NULL, operator TEXT NOT NULL, gross INTEGER NOT NULL, cash INTEGER NOT NULL, discount INTEGER NOT NULL, taxes TEXT NOT NULL, payments TEXT NOT NULL, place TEXT NOT NULL, note TEXT NOT NULL,
    unitId INTEGER REFERENCES tillUnits(id), tseNumber INTEGER, tseCounter INTEGER, tseError TEXT NOT NULL, UNIQUE (closingId, uid));
  CREATE INDEX tillReceiptsByTime ON tillReceipts(clientId, start);
  CREATE INDEX tillReceiptsByTse ON tillReceipts(unitId, tseNumber) WHERE unitId IS NOT NULL;
  CREATE TABLE tillLines (
    receiptId INTEGER NOT NULL REFERENCES tillReceipts(id) ON DELETE CASCADE, position INTEGER NOT NULL, text TEXT NOT NULL, type TEXT NOT NULL, quantity REAL NOT NULL, price INTEGER NOT NULL, rate REAL, gross INTEGER NOT NULL, discount INTEGER NOT NULL, void INTEGER NOT NULL,
    PRIMARY KEY (receiptId, position)) WITHOUT ROWID;
  CREATE TABLE tillTransactions (
    unitId INTEGER NOT NULL REFERENCES tillUnits(id), number INTEGER NOT NULL, fileId INTEGER NOT NULL REFERENCES tillFiles(id) ON DELETE CASCADE, clientName TEXT NOT NULL, start TEXT, "end" TEXT, startCounter INTEGER, endCounter INTEGER, processType TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (unitId, number)) WITHOUT ROWID;`

/** Fourth step: root certificates the firm compared itself, and what the revocation lists said about a TSE. */
export const trustSchema = `
  CREATE TABLE tseRoots (id INTEGER PRIMARY KEY, operator TEXT NOT NULL, page TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE, certificate TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
  ALTER TABLE tillFiles ADD COLUMN revocation TEXT;`

/** Third step: the rest of the fields the notice to the tax office asks for (§ 146a Abs. 4 AO). */
export const noticeSchema = ['model TEXT', 'version TEXT', 'started TEXT', 'tseStarted TEXT', 'reason TEXT', 'note TEXT'].map((column) => `ALTER TABLE cashTills ADD COLUMN ${column};`).join('\n')

/** Fifth step: payments somebody looked at that do not fall under the cash limit or need nothing more. */
export const clearedSchema = `
  CREATE TABLE cashCleared (
    id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), cashEntryId INTEGER REFERENCES cashEntries(id) ON DELETE CASCADE, entryId INTEGER REFERENCES entries(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('apart','exempt','done')), reason TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER, CHECK ((cashEntryId IS NULL) <> (entryId IS NULL)));
  CREATE INDEX cashClearedByClient ON cashCleared(clientId);
  CREATE UNIQUE INDEX cashClearedByLine ON cashCleared(cashEntryId) WHERE cashEntryId IS NOT NULL;
  CREATE UNIQUE INDEX cashClearedByEntry ON cashCleared(entryId) WHERE entryId IS NOT NULL;`
