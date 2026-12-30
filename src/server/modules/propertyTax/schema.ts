export const propertySchema = [
  `CREATE TABLE landProperties (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, state TEXT NOT NULL,
     street TEXT NOT NULL DEFAULT '', zip TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', taxOffice TEXT NOT NULL DEFAULT '', fileNumber TEXT NOT NULL DEFAULT '',
     usage TEXT NOT NULL DEFAULT '', ownership INTEGER NOT NULL DEFAULT 0, parcels TEXT NOT NULL DEFAULT '[]', owners TEXT NOT NULL DEFAULT '[]',
     rhythm TEXT CHECK (rhythm IN ('quarter','half','single','yearly')), soldOn TEXT, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX landPropertiesByClient ON landProperties(clientId);
   CREATE TABLE landFacts (
     id INTEGER PRIMARY KEY, propertyId INTEGER NOT NULL REFERENCES landProperties(id) ON DELETE CASCADE, date TEXT NOT NULL,
     reason TEXT NOT NULL CHECK (reason IN ('main','new','value','kind','both','owner','end')), changedOn TEXT, facts TEXT NOT NULL, changes TEXT NOT NULL DEFAULT '[]', text TEXT NOT NULL DEFAULT '',
     due TEXT, filedOn TEXT, ticket TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (propertyId, date));
   CREATE TABLE landRates (propertyId INTEGER NOT NULL REFERENCES landProperties(id) ON DELETE CASCADE, fromYear INTEGER NOT NULL, rate INTEGER NOT NULL, PRIMARY KEY (propertyId, fromYear));
   CREATE TABLE landNotices (
     id INTEGER PRIMARY KEY, propertyId INTEGER NOT NULL REFERENCES landProperties(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('value','base','tax')), year INTEGER NOT NULL, date TEXT NOT NULL,
     amount INTEGER NOT NULL, rate INTEGER, objectionEnd TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','objection')), note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX landNoticesByProperty ON landNotices(propertyId, kind, year);
   CREATE TABLE landDues (id INTEGER PRIMARY KEY, propertyId INTEGER NOT NULL REFERENCES landProperties(id) ON DELETE CASCADE, year INTEGER NOT NULL, due TEXT NOT NULL, amount INTEGER NOT NULL, paidOn TEXT, UNIQUE (propertyId, year, due));
   CREATE TABLE landRemissions (
     id INTEGER PRIMARY KEY, propertyId INTEGER NOT NULL REFERENCES landProperties(id) ON DELETE CASCADE, year INTEGER NOT NULL, input TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
     tax INTEGER NOT NULL, amount INTEGER NOT NULL, due TEXT NOT NULL, filedOn TEXT, granted INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (propertyId, year));`,
  // Municipal rates of the whole firm, one list a year.
  `CREATE TABLE municipalRates (
     year INTEGER NOT NULL, ags TEXT NOT NULL, name TEXT NOT NULL, a INTEGER, b INTEGER, homes INTEGER, other INTEGER, c INTEGER, trade INTEGER, source TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER, PRIMARY KEY (year, ags)) WITHOUT ROWID;`,
]
