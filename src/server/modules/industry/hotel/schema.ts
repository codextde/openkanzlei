export const hotelSchema: string[] = [
  `CREATE TABLE hotelSplits (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), date TEXT NOT NULL, kind TEXT NOT NULL, input TEXT NOT NULL, money TEXT NOT NULL,
     text TEXT NOT NULL, doc1 TEXT, gross INTEGER NOT NULL, entryIds TEXT NOT NULL DEFAULT '[]', cashEntryId INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX hotelSplitsByDate ON hotelSplits(clientId, date);
   CREATE TABLE hotelMonths (
     clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, rooms INTEGER NOT NULL, days INTEGER NOT NULL, sold INTEGER, guests INTEGER, covers INTEGER,
     taxedNights INTEGER, cityTax INTEGER, PRIMARY KEY (clientId, month));
   CREATE TABLE hotelMeals (
     clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, breakfast INTEGER NOT NULL, main INTEGER NOT NULL, paid INTEGER NOT NULL,
     adults INTEGER NOT NULL, children INTEGER NOT NULL, PRIMARY KEY (clientId, month));`,
]
