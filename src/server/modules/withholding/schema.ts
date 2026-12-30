export const withholdingSchema = [
  `CREATE TABLE withholdingParties (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('foreign','builder')), partnerId INTEGER REFERENCES partners(id) ON DELETE SET NULL,
     form TEXT NOT NULL DEFAULT 'company' CHECK (form IN ('person','company','transparent')), salutation TEXT, first TEXT NOT NULL DEFAULT '', last TEXT NOT NULL DEFAULT '', organisation TEXT NOT NULL DEFAULT '', birthDate TEXT,
     street TEXT NOT NULL DEFAULT '', zip TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', country TEXT NOT NULL,
     eea INTEGER NOT NULL DEFAULT 0, foreignTin TEXT NOT NULL DEFAULT '', bzstNumber TEXT NOT NULL DEFAULT '', treatyRate INTEGER,
     taxNumber TEXT, taxOffice TEXT, state TEXT, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX withholdingPartiesByClient ON withholdingParties(clientId, kind);
   CREATE UNIQUE INDEX withholdingPartiesOnce ON withholdingParties(clientId, kind, partnerId) WHERE partnerId IS NOT NULL;
   CREATE TABLE withholdingCertificates (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), partyId INTEGER NOT NULL REFERENCES withholdingParties(id) ON DELETE CASCADE, number TEXT NOT NULL,
     validFrom TEXT NOT NULL, validTo TEXT NOT NULL, receivedOn TEXT NOT NULL, onlyFor TEXT, rate INTEGER NOT NULL DEFAULT 0, share INTEGER, earlier INTEGER NOT NULL DEFAULT 0,
     checkedOn TEXT, revokedOn TEXT, documentId INTEGER REFERENCES documents(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX withholdingCertificatesByParty ON withholdingCertificates(partyId);
   CREATE TABLE withholdingPayments (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), partyId INTEGER NOT NULL REFERENCES withholdingParties(id), kind TEXT NOT NULL CHECK (kind IN ('performance','exploitation','rights','board','building')),
     paidOn TEXT NOT NULL, amount INTEGER NOT NULL, costs INTEGER NOT NULL DEFAULT 0, expenses INTEGER NOT NULL DEFAULT 0, net INTEGER NOT NULL DEFAULT 0, shows TEXT NOT NULL DEFAULT '[]', members INTEGER NOT NULL DEFAULT 1,
     rightKind TEXT, rightText TEXT NOT NULL DEFAULT '', invoiceNo TEXT NOT NULL DEFAULT '', invoiceDate TEXT, description TEXT NOT NULL DEFAULT '', reverseVat INTEGER NOT NULL DEFAULT 0, flats INTEGER NOT NULL DEFAULT 0,
     expected INTEGER NOT NULL DEFAULT 0, certificateId INTEGER REFERENCES withholdingCertificates(id) ON DELETE SET NULL, kept INTEGER NOT NULL DEFAULT 1, entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL,
     createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX withholdingPaymentsByClient ON withholdingPayments(clientId, paidOn);
   CREATE INDEX withholdingPaymentsByParty ON withholdingPayments(partyId, paidOn);
   CREATE UNIQUE INDEX withholdingPaymentsByEntry ON withholdingPayments(entryId, partyId) WHERE entryId IS NOT NULL;
   CREATE TABLE withholdingReturns (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), key TEXT NOT NULL, version INTEGER NOT NULL, filedAt TEXT NOT NULL, ticket TEXT, paidOn TEXT, reopened INTEGER NOT NULL DEFAULT 0,
     tax INTEGER NOT NULL, soli INTEGER NOT NULL, lines TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (clientId, key, version));
   CREATE TABLE withholdingOptions (clientId INTEGER PRIMARY KEY REFERENCES clients(id), rentOnly INTEGER NOT NULL DEFAULT 0, bzstNumber TEXT NOT NULL DEFAULT '');
   CREATE TABLE withholdingIgnored (clientId INTEGER NOT NULL REFERENCES clients(id), partnerId INTEGER NOT NULL REFERENCES partners(id) ON DELETE CASCADE, PRIMARY KEY (clientId, partnerId));
   CREATE TABLE withholdingEmptied (clientId INTEGER NOT NULL REFERENCES clients(id), key TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (clientId, key));`,
  // Second step: orders of a tax office (§ 50a Abs. 7 EStG) and the second stage (Abs. 4).
  `CREATE TABLE withholdingOrders (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), partyId INTEGER NOT NULL REFERENCES withholdingParties(id) ON DELETE CASCADE, number TEXT NOT NULL DEFAULT '', orderedOn TEXT NOT NULL, validTo TEXT, income TEXT NOT NULL DEFAULT '',
     rate INTEGER NOT NULL, rhythm TEXT NOT NULL CHECK (rhythm IN ('quarter','month')), state TEXT NOT NULL, taxNumber TEXT, taxOffice TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX withholdingOrdersByParty ON withholdingOrders(partyId);
   CREATE TABLE withholdingPaymentsNew (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), partyId INTEGER NOT NULL REFERENCES withholdingParties(id), kind TEXT NOT NULL CHECK (kind IN ('performance','exploitation','rights','board','building','ordered')),
     paidOn TEXT NOT NULL, amount INTEGER NOT NULL, costs INTEGER NOT NULL DEFAULT 0, expenses INTEGER NOT NULL DEFAULT 0, net INTEGER NOT NULL DEFAULT 0, shows TEXT NOT NULL DEFAULT '[]', members INTEGER NOT NULL DEFAULT 1,
     rightKind TEXT, rightText TEXT NOT NULL DEFAULT '', invoiceNo TEXT NOT NULL DEFAULT '', invoiceDate TEXT, description TEXT NOT NULL DEFAULT '', reverseVat INTEGER NOT NULL DEFAULT 0, flats INTEGER NOT NULL DEFAULT 0,
     expected INTEGER NOT NULL DEFAULT 0, certificateId INTEGER REFERENCES withholdingCertificates(id) ON DELETE SET NULL, kept INTEGER NOT NULL DEFAULT 1, entryId INTEGER REFERENCES entries(id) ON DELETE SET NULL,
     createdAt TEXT NOT NULL, createdBy INTEGER, orderId INTEGER REFERENCES withholdingOrders(id), secondStage INTEGER NOT NULL DEFAULT 0, claimedOn TEXT);
   INSERT INTO withholdingPaymentsNew (id, clientId, partyId, kind, paidOn, amount, costs, expenses, net, shows, members, rightKind, rightText, invoiceNo, invoiceDate, description, reverseVat, flats, expected, certificateId, kept, entryId, createdAt, createdBy) SELECT id, clientId, partyId, kind, paidOn, amount, costs, expenses, net, shows, members, rightKind, rightText, invoiceNo, invoiceDate, description, reverseVat, flats, expected, certificateId, kept, entryId, createdAt, createdBy FROM withholdingPayments;
   DROP TABLE withholdingPayments;
   ALTER TABLE withholdingPaymentsNew RENAME TO withholdingPayments;
   CREATE INDEX withholdingPaymentsByClient ON withholdingPayments(clientId, paidOn);
   CREATE INDEX withholdingPaymentsByParty ON withholdingPayments(partyId, paidOn);
   CREATE UNIQUE INDEX withholdingPaymentsByEntry ON withholdingPayments(entryId, partyId) WHERE entryId IS NOT NULL;`,
  // Foreign orchestras paid from public funds (§ 50 Abs. 4 Nr. 2 EStG); this certificate comes from the tax office of the payer.
  'ALTER TABLE withholdingCertificates ADD COLUMN orchestra INTEGER NOT NULL DEFAULT 0',
]
