export const retailSchema: string[] = [
  `CREATE TABLE retailSettlements (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), platform TEXT NOT NULL, payoutId TEXT NOT NULL, date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
     currency TEXT NOT NULL, total INTEGER NOT NULL, amount INTEGER NOT NULL, rows TEXT NOT NULL, payouts TEXT NOT NULL, documentId INTEGER REFERENCES documents(id) ON DELETE SET NULL,
     entryIds TEXT NOT NULL DEFAULT '[]', createdAt TEXT NOT NULL, createdBy INTEGER, bookedAt TEXT, bookedBy INTEGER, UNIQUE (clientId, platform, payoutId));
   CREATE TABLE retailStocks (
     clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, groupId TEXT NOT NULL, value INTEGER NOT NULL, PRIMARY KEY (clientId, month, groupId));`,
]
