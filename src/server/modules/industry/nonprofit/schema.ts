export const nonprofitSchema: string[] = [
  `CREATE TABLE npKeys (id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, shares TEXT NOT NULL);
   CREATE TABLE npAccounts (clientId INTEGER NOT NULL REFERENCES clients(id), account TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY (clientId, account));
   CREATE TABLE npCenters (clientId INTEGER NOT NULL REFERENCES clients(id), nr TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY (clientId, nr));
   CREATE TABLE npEntries (entryId INTEGER PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), target TEXT NOT NULL);
   CREATE INDEX npEntriesByClient ON npEntries(clientId);
   CREATE TABLE npUses (clientId INTEGER NOT NULL REFERENCES clients(id), account TEXT NOT NULL, use TEXT NOT NULL, PRIMARY KEY (clientId, account));
   CREATE TABLE npReserves (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL, name TEXT NOT NULL, reason TEXT, goal INTEGER, until TEXT);
   CREATE TABLE npMoves (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), reserveId INTEGER NOT NULL REFERENCES npReserves(id) ON DELETE CASCADE,
     date TEXT NOT NULL, amount INTEGER NOT NULL, note TEXT);
   CREATE INDEX npMovesByReserve ON npMoves(reserveId);
   CREATE TABLE npFees (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, amount INTEGER NOT NULL, interval TEXT NOT NULL,
     prorated INTEGER NOT NULL DEFAULT 1, account TEXT, active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE npMembers (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr INTEGER NOT NULL, name TEXT NOT NULL, born TEXT, street TEXT, zip TEXT, city TEXT,
     email TEXT, phone TEXT, joined TEXT NOT NULL, left TEXT, feeId INTEGER REFERENCES npFees(id), payerId INTEGER REFERENCES npMembers(id) ON DELETE SET NULL,
     partnerId INTEGER REFERENCES partners(id) ON DELETE SET NULL, groupName TEXT, note TEXT, UNIQUE (clientId, nr));
   CREATE TABLE npRuns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL, dueDate TEXT NOT NULL,
     createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE npDues (
     id INTEGER PRIMARY KEY, runId INTEGER NOT NULL REFERENCES npRuns(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, memberId INTEGER NOT NULL REFERENCES npMembers(id),
     feeId INTEGER NOT NULL, start TEXT NOT NULL, amount INTEGER NOT NULL, entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL);
   CREATE INDEX npDuesByMember ON npDues(memberId, start);
   CREATE TABLE npReceipts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), nr TEXT NOT NULL, date TEXT NOT NULL, donor TEXT NOT NULL, amount INTEGER NOT NULL,
     kind TEXT NOT NULL, documentId INTEGER REFERENCES documents(id) ON DELETE SET NULL, cancelledAt TEXT, reason TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (clientId, nr));
   CREATE TABLE npDonations (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL,
     donor TEXT NOT NULL, street TEXT, zip TEXT, city TEXT, partnerId INTEGER REFERENCES partners(id) ON DELETE SET NULL, toAssets INTEGER NOT NULL DEFAULT 0,
     goods TEXT, origin TEXT, proof INTEGER NOT NULL DEFAULT 0, basis TEXT, note TEXT, entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL,
     receiptId INTEGER REFERENCES npReceipts(id) ON DELETE SET NULL);
   CREATE INDEX npDonationsByClient ON npDonations(clientId, date);
   CREATE TABLE npHelpers (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, kind TEXT NOT NULL, activity TEXT NOT NULL, note TEXT);
   CREATE TABLE npHelperYears (
     helperId INTEGER NOT NULL REFERENCES npHelpers(id) ON DELETE CASCADE, year INTEGER NOT NULL, declaredOn TEXT, elsewhere INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (helperId, year));
   CREATE TABLE npAllowances (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), helperId INTEGER NOT NULL REFERENCES npHelpers(id) ON DELETE CASCADE,
     date TEXT NOT NULL, amount INTEGER NOT NULL, entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL);
   CREATE INDEX npAllowancesByHelper ON npAllowances(helperId, date);`,
]
