export const chargeSchema = [
  `CREATE TABLE charges (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('lateFee','full','deferral','evasion','litigation','suspension','latePayment')), title TEXT NOT NULL,
     input TEXT NOT NULL, report TEXT NOT NULL, amount INTEGER, assessed INTEGER, assessedOn TEXT, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, updatedAt TEXT NOT NULL);
   CREATE INDEX chargesByClient ON charges(clientId, updatedAt);
   CREATE TABLE chargeLetters (id INTEGER PRIMARY KEY, chargeId INTEGER NOT NULL REFERENCES charges(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('objection','settlement','remission')), documentId INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE, date TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX chargeLettersByCharge ON chargeLetters(chargeId);`,
]
