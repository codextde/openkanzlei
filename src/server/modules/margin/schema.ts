/**
 * Goods bought to be sold with the tax in the margin (§ 25a UStG) and trips (§ 25 UStG). All bookings follow from these rows, see booking.ts.
 * `contra`: the other side of the booking (cash, bank, a supplier or customer); null when it is in the books already.
 */
export const marginSchema = [
  `CREATE TABLE marginItems (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), number TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('used','art','collector')),
     source TEXT NOT NULL CHECK (source IN ('private','exempt','small','dealer','import','taxed')), lot INTEGER NOT NULL DEFAULT 0, flat INTEGER NOT NULL DEFAULT 0,
     boughtOn TEXT NOT NULL, price INTEGER NOT NULL, inputTax INTEGER NOT NULL DEFAULT 0, inputRate REAL, seller TEXT, contra TEXT, doc1 TEXT,
     articleId INTEGER REFERENCES articles(id), documentId INTEGER, goneOn TEXT, goneWhy TEXT CHECK (goneWhy IN ('lost','private')), note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE UNIQUE INDEX marginItemsByNumber ON marginItems(clientId, number);
   CREATE TABLE marginSales (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), itemId INTEGER NOT NULL REFERENCES marginItems(id), kind TEXT NOT NULL CHECK (kind IN ('sale','credit','cancel')),
     saleId INTEGER REFERENCES marginSales(id), date TEXT NOT NULL, price INTEGER NOT NULL, rate REAL, buyer TEXT, contra TEXT, doc1 TEXT, docId INTEGER REFERENCES salesDocs(id), createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX marginSalesByItem ON marginSales(itemId);
   CREATE INDEX marginSalesByDoc ON marginSales(docId) WHERE docId IS NOT NULL;
   CREATE TABLE marginTrips (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), number TEXT NOT NULL, name TEXT NOT NULL, startsOn TEXT NOT NULL, endsOn TEXT NOT NULL,
     price INTEGER NOT NULL, ownBy TEXT NOT NULL DEFAULT 'none' CHECK (ownBy IN ('none','prices','costs')), own INTEGER NOT NULL DEFAULT 0, foreignPart INTEGER NOT NULL DEFAULT 0, ownRate REAL NOT NULL DEFAULT 19,
     note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE UNIQUE INDEX marginTripsByNumber ON marginTrips(clientId, number);
   CREATE TABLE marginTripCosts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), tripId INTEGER NOT NULL REFERENCES marginTrips(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('transport','lodging','meals','guide','other')),
     supplier TEXT NOT NULL, planned INTEGER NOT NULL, amount INTEGER, outside REAL NOT NULL DEFAULT 0, date TEXT, contra TEXT, doc1 TEXT, documentId INTEGER);
   CREATE INDEX marginTripCostsByTrip ON marginTripCosts(tripId);
   CREATE TABLE marginBookings (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), tripId INTEGER NOT NULL REFERENCES marginTrips(id), kind TEXT NOT NULL CHECK (kind IN ('sale','credit','cancel')),
     bookingId INTEGER REFERENCES marginBookings(id), date TEXT NOT NULL, price INTEGER NOT NULL, persons INTEGER, buyer TEXT, contra TEXT, doc1 TEXT, docId INTEGER REFERENCES salesDocs(id), createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX marginBookingsByTrip ON marginBookings(tripId);
   CREATE INDEX marginBookingsByDoc ON marginBookings(docId) WHERE docId IS NOT NULL;`,
  // A cost for one customer only, such as a single room; without it all travellers share it by heads.
  'ALTER TABLE marginTripCosts ADD COLUMN bookingId INTEGER REFERENCES marginBookings(id)',
]
