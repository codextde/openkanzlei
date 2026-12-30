export const oposSchema = [
  `CREATE TABLE opItems (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id),
     entryId INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE, account TEXT NOT NULL,
     type TEXT NOT NULL CHECK (type IN ('invoice','credit','payment','opening')),
     state TEXT NOT NULL DEFAULT 'live' CHECK (state IN ('live','carried','gone')),
     date TEXT NOT NULL, docDate TEXT NOT NULL, dueDate TEXT NOT NULL, deferredTo TEXT, docKey TEXT,
     amount INTEGER NOT NULL, rest INTEGER NOT NULL, discountUntil TEXT, discountPercent REAL, vatCode TEXT,
     noAuto INTEGER NOT NULL DEFAULT 0, dunningLevel INTEGER NOT NULL DEFAULT 0, dunningBlocked INTEGER NOT NULL DEFAULT 0, collectionAt TEXT, note TEXT,
     UNIQUE (entryId, account));
   CREATE INDEX opItemsByAccount ON opItems(clientId, account, date);
   CREATE INDEX opItemsOpen ON opItems(clientId, account) WHERE rest <> 0;
   CREATE INDEX opItemsOpening ON opItems(clientId, account) WHERE type = 'opening';
   CREATE TABLE opClearings (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), account TEXT NOT NULL, date TEXT NOT NULL, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE opMatches (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id),
     debitId INTEGER NOT NULL REFERENCES opItems(id) ON DELETE CASCADE, creditId INTEGER NOT NULL REFERENCES opItems(id) ON DELETE CASCADE,
     amount INTEGER NOT NULL CHECK (amount > 0), date TEXT NOT NULL, until TEXT, endedBy INTEGER REFERENCES opItems(id) ON DELETE SET NULL,
     clearingId INTEGER REFERENCES opClearings(id) ON DELETE SET NULL, createdAt TEXT NOT NULL);
   CREATE INDEX opMatchesByDebit ON opMatches(debitId);
   CREATE INDEX opMatchesByCredit ON opMatches(creditId);
   CREATE INDEX opMatchesByEnd ON opMatches(endedBy) WHERE endedBy IS NOT NULL;
   CREATE INDEX opMatchesByClearing ON opMatches(clearingId) WHERE clearingId IS NOT NULL;
   CREATE TABLE opVat (
     id INTEGER PRIMARY KEY, matchId INTEGER NOT NULL REFERENCES opMatches(id) ON DELETE CASCADE, itemId INTEGER NOT NULL, code TEXT NOT NULL,
     net INTEGER NOT NULL, tax INTEGER NOT NULL, entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL, back INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX opVatByMatch ON opVat(matchId);
   CREATE INDEX opVatByItem ON opVat(itemId);
   CREATE INDEX opVatByEntry ON opVat(entryId) WHERE entryId IS NOT NULL;
   CREATE TABLE opPartners (
     clientId INTEGER NOT NULL REFERENCES clients(id), account TEXT NOT NULL, creditLimit INTEGER, consumer INTEGER, PRIMARY KEY (clientId, account));

   CREATE TABLE opDunningRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER, cancelledAt TEXT, cancelledBy INTEGER);
   CREATE INDEX opDunningRunsByClient ON opDunningRuns(clientId, date);
   CREATE TABLE opDunningLetters (
     id INTEGER PRIMARY KEY, runId INTEGER NOT NULL REFERENCES opDunningRuns(id) ON DELETE CASCADE, account TEXT NOT NULL, partnerId INTEGER, name TEXT NOT NULL, email TEXT,
     level INTEGER NOT NULL, open INTEGER NOT NULL, interest INTEGER NOT NULL, fee INTEGER NOT NULL, flatFee INTEGER NOT NULL, payUntil TEXT NOT NULL,
     documentId INTEGER, sentAt TEXT, sentTo TEXT);
   CREATE INDEX opDunningLettersByRun ON opDunningLetters(runId);
   CREATE TABLE opDunningLines (
     id INTEGER PRIMARY KEY, letterId INTEGER NOT NULL REFERENCES opDunningLetters(id) ON DELETE CASCADE, itemId INTEGER REFERENCES opItems(id) ON DELETE SET NULL,
     doc1 TEXT, date TEXT NOT NULL, dueDate TEXT NOT NULL, open INTEGER NOT NULL, interest INTEGER NOT NULL, flatFee INTEGER NOT NULL, level INTEGER NOT NULL, levelBefore INTEGER NOT NULL);
   CREATE INDEX opDunningLinesByLetter ON opDunningLines(letterId);
   CREATE INDEX opDunningLinesByItem ON opDunningLines(itemId);

   CREATE TABLE opAllowances (
     clientId INTEGER NOT NULL REFERENCES clients(id), fiscalYearId INTEGER NOT NULL REFERENCES fiscalYears(id), itemId INTEGER NOT NULL REFERENCES opItems(id) ON DELETE CASCADE,
     percent REAL NOT NULL, reason TEXT, PRIMARY KEY (fiscalYearId, itemId));`,

  `CREATE TABLE opInterest (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), number TEXT NOT NULL, date TEXT NOT NULL, until TEXT NOT NULL, payUntil TEXT NOT NULL,
     account TEXT NOT NULL, name TEXT NOT NULL, interest INTEGER NOT NULL, flatFee INTEGER NOT NULL, documentId INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER,
     UNIQUE (clientId, number));
   CREATE TABLE opInterestLines (
     id INTEGER PRIMARY KEY, statementId INTEGER NOT NULL REFERENCES opInterest(id) ON DELETE CASCADE, itemId INTEGER REFERENCES opItems(id) ON DELETE SET NULL,
     doc1 TEXT, since TEXT NOT NULL, until TEXT NOT NULL, interest INTEGER NOT NULL, flatFee INTEGER NOT NULL);
   CREATE INDEX opInterestLinesByItem ON opInterestLines(itemId);
   CREATE INDEX opInterestLinesByStatement ON opInterestLines(statementId);

   CREATE TABLE opConfirmations (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), account TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('customer','supplier')), name TEXT NOT NULL,
     asOf TEXT NOT NULL, balance INTEGER NOT NULL, sentAt TEXT NOT NULL, replyBy TEXT NOT NULL, documentId INTEGER, reminders INTEGER NOT NULL DEFAULT 0, remindedAt TEXT,
     answeredAt TEXT, theirBalance INTEGER, note TEXT, resolved INTEGER NOT NULL DEFAULT 0, answerId INTEGER, createdBy INTEGER,
     UNIQUE (clientId, asOf, account));`,
  `CREATE INDEX opMatchesByDate ON opMatches(clientId, date);
   CREATE INDEX opMatchesEnded ON opMatches(clientId) WHERE until IS NOT NULL;`,
]
