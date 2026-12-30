export const healthSchema: string[] = [
  `CREATE TABLE healthRules (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), account TEXT, text TEXT, kind TEXT NOT NULL, CHECK (account IS NOT NULL OR text IS NOT NULL));
   CREATE INDEX healthRulesByClient ON healthRules(clientId);
   CREATE TABLE healthDoctors (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), cost1 TEXT NOT NULL, name TEXT NOT NULL, percent REAL NOT NULL DEFAULT 0, UNIQUE (clientId, cost1));
   CREATE TABLE healthWork (
     clientId INTEGER NOT NULL REFERENCES clients(id), doctorId INTEGER NOT NULL REFERENCES healthDoctors(id) ON DELETE CASCADE, month TEXT NOT NULL,
     hours REAL NOT NULL DEFAULT 0, cases INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (doctorId, month));
   CREATE TABLE healthDays (
     clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, places INTEGER NOT NULL, days TEXT NOT NULL, PRIMARY KEY (clientId, month));
   CREATE TABLE healthPrescriptions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), month TEXT NOT NULL, packs INTEGER NOT NULL, rx INTEGER NOT NULL, other INTEGER NOT NULL,
     copay INTEGER NOT NULL, fee INTEGER NOT NULL, received INTEGER, entryIds TEXT NOT NULL DEFAULT '[]', UNIQUE (clientId, month));`,
]
