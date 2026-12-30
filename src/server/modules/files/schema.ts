export const documentsSchema = `
  CREATE TABLE documents (
    id INTEGER PRIMARY KEY, clientId INTEGER REFERENCES clients(id), sha TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'other', folder TEXT, status TEXT NOT NULL DEFAULT 'new',
    title TEXT, number TEXT, date TEXT, partnerId INTEGER, partnerName TEXT, amount INTEGER, currency TEXT,
    text TEXT, data TEXT NOT NULL DEFAULT '{}', source TEXT NOT NULL DEFAULT 'upload', keepUntil TEXT,
    createdAt TEXT NOT NULL, createdBy INTEGER, deletedAt TEXT);
  CREATE INDEX documentsByClient ON documents(clientId, kind, status);
  CREATE INDEX documentsBySha ON documents(clientId, sha);`
