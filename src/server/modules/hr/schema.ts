export const hrSchema = [
  `CREATE TABLE hrModels (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, week TEXT NOT NULL,
     breakMinutes INTEGER NOT NULL DEFAULT 30, start TEXT, "end" TEXT, archived INTEGER NOT NULL DEFAULT 0, UNIQUE (clientId, name));
   CREATE TABLE hrProfiles (
     employeeId INTEGER PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id),
     modelId INTEGER REFERENCES hrModels(id), tracksTime INTEGER NOT NULL DEFAULT 1, balanceFrom TEXT, balanceStart INTEGER NOT NULL DEFAULT 0,
     permit TEXT, permitUntil TEXT, disabledFrom TEXT, expecting TEXT);
   CREATE TABLE hrYears (
     employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL, year INTEGER NOT NULL,
     opening REAL, adjustment REAL NOT NULL DEFAULT 0, note TEXT, informedAt TEXT, informedDays REAL, PRIMARY KEY (employeeId, year));

   CREATE TABLE hrAbsences (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT NOT NULL, halfStart INTEGER NOT NULL DEFAULT 0, halfEnd INTEGER NOT NULL DEFAULT 0, days REAL NOT NULL,
     status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','cancelled')),
     note TEXT, illness TEXT, certificate TEXT NOT NULL DEFAULT 'none' CHECK (certificate IN ('none','asked','received')), documentId INTEGER REFERENCES documents(id),
     data TEXT NOT NULL DEFAULT '{}', cancelAsked INTEGER NOT NULL DEFAULT 0, createdAt TEXT NOT NULL, createdBy INTEGER, decidedAt TEXT, decidedBy INTEGER, reason TEXT);
   CREATE INDEX hrAbsencesByClient ON hrAbsences(clientId, start);
   CREATE INDEX hrAbsencesByEmployee ON hrAbsences(employeeId, start);

   CREATE TABLE hrShifts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     day TEXT NOT NULL, start TEXT NOT NULL, "end" TEXT, breaks TEXT NOT NULL DEFAULT '[]', breakMinutes INTEGER NOT NULL DEFAULT 0, note TEXT, cost TEXT,
     source TEXT NOT NULL CHECK (source IN ('clock','manual')),
     status TEXT NOT NULL CHECK (status IN ('running','valid','proposed','rejected','replaced','removed')),
     replaces INTEGER REFERENCES hrShifts(id), removal INTEGER NOT NULL DEFAULT 0, reason TEXT, answer TEXT,
     createdAt TEXT NOT NULL, createdBy INTEGER, decidedAt TEXT, decidedBy INTEGER);
   CREATE INDEX hrShiftsByDay ON hrShifts(clientId, day);
   CREATE INDEX hrShiftsByEmployee ON hrShifts(employeeId, day);
   CREATE UNIQUE INDEX hrShiftsRunning ON hrShifts(employeeId) WHERE status = 'running';
   CREATE TABLE hrBalances (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     day TEXT NOT NULL, minutes INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('payout','correction')), reason TEXT NOT NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX hrBalancesByEmployee ON hrBalances(employeeId, day);
   CREATE TABLE hrSheets (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, month TEXT NOT NULL,
     data TEXT NOT NULL, hash TEXT NOT NULL, signedAt TEXT, signedName TEXT, approvedAt TEXT, approvedBy INTEGER, handedAt TEXT, documentId INTEGER REFERENCES documents(id), UNIQUE (employeeId, month));

   CREATE TABLE hrTrips (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     purpose TEXT NOT NULL, site TEXT, start TEXT NOT NULL, "end" TEXT NOT NULL, overnight INTEGER NOT NULL DEFAULT 1, days TEXT NOT NULL,
     km INTEGER NOT NULL DEFAULT 0, vehicle TEXT NOT NULL DEFAULT 'car' CHECK (vehicle IN ('car','other')), route TEXT, cost TEXT,
     status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected')),
     result TEXT, total INTEGER NOT NULL DEFAULT 0, payout TEXT CHECK (payout IN ('payroll','bank')), payMonth TEXT, documentId INTEGER REFERENCES documents(id),
     createdAt TEXT NOT NULL, createdBy INTEGER, submittedAt TEXT, decidedAt TEXT, decidedBy INTEGER, reason TEXT);
   CREATE INDEX hrTripsByClient ON hrTrips(clientId, status, start);
   CREATE INDEX hrTripsByEmployee ON hrTrips(employeeId, start);
   CREATE TABLE hrExpenses (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), tripId INTEGER NOT NULL REFERENCES hrTrips(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, day TEXT NOT NULL, text TEXT, amount INTEGER NOT NULL, rates TEXT NOT NULL DEFAULT '[]', currency TEXT NOT NULL DEFAULT 'EUR', fxAmount INTEGER, fxRate REAL,
     abroad INTEGER NOT NULL DEFAULT 0, paidBy TEXT NOT NULL DEFAULT 'employee' CHECK (paidBy IN ('employee','company')), documentId INTEGER REFERENCES documents(id),
     guests TEXT, occasion TEXT, place TEXT, tip INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX hrExpensesByTrip ON hrExpenses(tripId);

   CREATE TABLE hrVehicles (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER REFERENCES employees(id) ON DELETE SET NULL,
     plate TEXT NOT NULL, name TEXT, startKm INTEGER NOT NULL, startDate TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, UNIQUE (clientId, plate));
   CREATE TABLE hrDrives (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), vehicleId INTEGER NOT NULL REFERENCES hrVehicles(id),
     day TEXT NOT NULL, startKm INTEGER NOT NULL, endKm INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('business','commute','private')),
     origin TEXT, destination TEXT, purpose TEXT, partner TEXT, detour TEXT, corrects INTEGER UNIQUE REFERENCES hrDrives(id), reason TEXT, cancelled INTEGER NOT NULL DEFAULT 0,
     createdAt TEXT NOT NULL, createdBy INTEGER, createdName TEXT NOT NULL, hash TEXT NOT NULL);
   CREATE INDEX hrDrivesByVehicle ON hrDrives(vehicleId, id);
   CREATE TRIGGER hrDrivesNoUpdate BEFORE UPDATE ON hrDrives BEGIN SELECT RAISE(ABORT, 'Das Fahrtenbuch ist festgeschrieben. Bitte berichtigen.'); END;
   CREATE TRIGGER hrDrivesNoDelete BEFORE DELETE ON hrDrives BEGIN SELECT RAISE(ABORT, 'Das Fahrtenbuch ist festgeschrieben. Bitte berichtigen.'); END;

   CREATE TABLE hrFileAccess (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, employeeId INTEGER NOT NULL, documentId INTEGER, name TEXT NOT NULL, action TEXT NOT NULL, userId INTEGER, userName TEXT NOT NULL, at TEXT NOT NULL);
   CREATE INDEX hrFileAccessByEmployee ON hrFileAccess(employeeId, id);
   CREATE TRIGGER hrFileAccessNoUpdate BEFORE UPDATE ON hrFileAccess BEGIN SELECT RAISE(ABORT, 'Das Protokoll ist festgeschrieben.'); END;
   CREATE TRIGGER hrFileAccessNoDelete BEFORE DELETE ON hrFileAccess BEGIN SELECT RAISE(ABORT, 'Das Protokoll ist festgeschrieben.'); END;
   CREATE TABLE hrReminders (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER REFERENCES employees(id) ON DELETE CASCADE, title TEXT NOT NULL, due TEXT NOT NULL,
     ref TEXT, doneAt TEXT, doneBy INTEGER, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE UNIQUE INDEX hrRemindersByRef ON hrReminders(clientId, ref) WHERE ref IS NOT NULL;

   CREATE TABLE hrJoiners (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), tokenHash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, email TEXT, offer TEXT NOT NULL DEFAULT '{}',
     status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','submitted','accepted','revoked')), expiresAt TEXT NOT NULL, openedAt TEXT, submittedAt TEXT,
     data TEXT, signature TEXT, uploads TEXT NOT NULL DEFAULT '[]', employeeId INTEGER REFERENCES employees(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER, decidedAt TEXT, decidedBy INTEGER);
   CREATE INDEX hrJoinersByClient ON hrJoiners(clientId, status);
   CREATE TABLE hrChanges (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
     patch TEXT NOT NULL, validFrom TEXT NOT NULL, note TEXT, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
     createdAt TEXT NOT NULL, createdBy INTEGER, decidedAt TEXT, decidedBy INTEGER, reason TEXT);
   CREATE INDEX hrChangesByClient ON hrChanges(clientId, status);`,
  // Retention, applicants, training, talks and staff planning.
  `CREATE TABLE hrPaperStates (
     documentId INTEGER PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id),
     proposedAt TEXT, proposedBy INTEGER, proposedName TEXT, holdUntil TEXT, holdReason TEXT);
   CREATE TABLE hrDeletions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), at TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('paper','applicant')), folder TEXT NOT NULL,
     number INTEGER, date TEXT, until TEXT, basis TEXT NOT NULL, files INTEGER NOT NULL DEFAULT 0, proposedBy INTEGER, proposedName TEXT, approvedBy INTEGER, approvedName TEXT NOT NULL);
   CREATE INDEX hrDeletionsByClient ON hrDeletions(clientId, id);
   CREATE TRIGGER hrDeletionsNoUpdate BEFORE UPDATE ON hrDeletions BEGIN SELECT RAISE(ABORT, 'Das Löschprotokoll ist festgeschrieben.'); END;
   CREATE TRIGGER hrDeletionsNoDelete BEFORE DELETE ON hrDeletions BEGIN SELECT RAISE(ABORT, 'Das Löschprotokoll ist festgeschrieben.'); END;
   DROP TRIGGER hrFileAccessNoUpdate;
   CREATE TRIGGER hrFileAccessNoUpdate BEFORE UPDATE ON hrFileAccess
     WHEN NEW.name <> 'Gelöschtes Dokument' OR NEW.id <> OLD.id OR NEW.clientId <> OLD.clientId OR NEW.employeeId <> OLD.employeeId OR NEW.documentId IS NOT OLD.documentId OR NEW.action <> OLD.action OR NEW.userId IS NOT OLD.userId OR NEW.userName <> OLD.userName OR NEW.at <> OLD.at
     BEGIN SELECT RAISE(ABORT, 'Das Protokoll ist festgeschrieben.'); END;

   CREATE TABLE hrPositions (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), title TEXT NOT NULL, department TEXT, managerId INTEGER REFERENCES employees(id) ON DELETE SET NULL,
     fte REAL NOT NULL, salary INTEGER NOT NULL DEFAULT 0, salaries REAL NOT NULL DEFAULT 12, extra REAL NOT NULL DEFAULT 21, start TEXT, "end" TEXT, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX hrPositionsByClient ON hrPositions(clientId);
   ALTER TABLE hrProfiles ADD COLUMN positionId INTEGER REFERENCES hrPositions(id) ON DELETE SET NULL;
   ALTER TABLE hrProfiles ADD COLUMN managerId INTEGER REFERENCES employees(id) ON DELETE SET NULL;

   CREATE TABLE hrApplicants (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), positionId INTEGER REFERENCES hrPositions(id) ON DELETE SET NULL, job TEXT NOT NULL,
     name TEXT NOT NULL, email TEXT, phone TEXT, street TEXT, zip TEXT, city TEXT, source TEXT, received TEXT NOT NULL,
     stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','review','interview','offer','hired','rejected','withdrawn')), decided TEXT, consentUntil TEXT,
     joinerId INTEGER REFERENCES hrJoiners(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX hrApplicantsByClient ON hrApplicants(clientId, stage);
   CREATE TABLE hrApplicantEvents (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, applicantId INTEGER NOT NULL REFERENCES hrApplicants(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('note','stage','letter')),
     text TEXT NOT NULL, at TEXT NOT NULL, userId INTEGER, userName TEXT NOT NULL);
   CREATE INDEX hrApplicantEventsByApplicant ON hrApplicantEvents(applicantId, id);
   CREATE TABLE hrApplicantFiles (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL, applicantId INTEGER NOT NULL REFERENCES hrApplicants(id) ON DELETE CASCADE, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL);
   CREATE INDEX hrApplicantFilesByApplicant ON hrApplicantFiles(applicantId);

   CREATE TABLE hrCourses (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), name TEXT NOT NULL, months INTEGER, everyone INTEGER NOT NULL DEFAULT 0, basis TEXT, UNIQUE (clientId, name));
   CREATE TABLE hrTrainings (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, courseId INTEGER NOT NULL REFERENCES hrCourses(id),
     day TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('planned','done')), provider TEXT, cost INTEGER NOT NULL DEFAULT 0, validUntil TEXT, note TEXT,
     documentId INTEGER REFERENCES documents(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER, UNIQUE (employeeId, courseId, day));
   CREATE INDEX hrTrainingsByClient ON hrTrainings(clientId, courseId);

   CREATE TABLE hrTalks (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('year','probation','other')),
     day TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','done')), review TEXT, wishes TEXT, agreed TEXT, documentId INTEGER REFERENCES documents(id) ON DELETE SET NULL, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX hrTalksByEmployee ON hrTalks(clientId, employeeId, day);
   CREATE TABLE hrGoals (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, year INTEGER NOT NULL,
     title TEXT NOT NULL, measure TEXT, due TEXT, weight REAL NOT NULL DEFAULT 0, achieved REAL, position INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX hrGoalsByEmployee ON hrGoals(clientId, employeeId, year);
   CREATE TABLE hrBonuses (
     employeeId INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), year INTEGER NOT NULL, amount INTEGER NOT NULL DEFAULT 0,
     agreedAt TEXT, paid INTEGER, paidMonth TEXT, PRIMARY KEY (employeeId, year));`,
  // Registration papers of a car for the DLS-Fahrtenbuch.
  'ALTER TABLE hrVehicles ADD COLUMN papers TEXT',
  // The names of illnesses stay here; payroll learns which sick notes belong together.
  `UPDATE payAbsences SET sameRef = (SELECT 'leave:' || MIN(o.id) FROM hrAbsences h JOIN hrAbsences o ON o.employeeId = h.employeeId AND LOWER(TRIM(o.illness)) = LOWER(TRIM(h.illness))
     WHERE 'leave:' || h.id = payAbsences.ref AND h.kind = 'sick' AND TRIM(h.illness) <> '' AND o.kind = 'sick' AND o.status = 'approved' HAVING COUNT(*) > 1) WHERE kind = 'sick'`,
  // Openings with a public page. Without publishedAt a draft; the token is its address.
  `CREATE TABLE hrOpenings (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), positionId INTEGER REFERENCES hrPositions(id) ON DELETE SET NULL, title TEXT NOT NULL, text TEXT NOT NULL, employment TEXT NOT NULL,
     street TEXT, zip TEXT, city TEXT, remote INTEGER NOT NULL DEFAULT 0, salaryFrom INTEGER, salaryTo INTEGER, salaryUnit TEXT NOT NULL DEFAULT 'month', start TEXT, until TEXT, contact TEXT, phone TEXT, email TEXT,
     token TEXT, publishedAt TEXT, closedAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE INDEX hrOpeningsByClient ON hrOpenings(clientId);
   CREATE INDEX hrOpeningsByToken ON hrOpenings(token) WHERE token IS NOT NULL;
   CREATE TABLE hrJobFeeds (clientId INTEGER PRIMARY KEY REFERENCES clients(id), token TEXT NOT NULL UNIQUE);
   ALTER TABLE hrApplicants ADD COLUMN openingId INTEGER REFERENCES hrOpenings(id) ON DELETE SET NULL;
   CREATE INDEX hrApplicantsByOpening ON hrApplicants(openingId, createdAt) WHERE openingId IS NOT NULL;`,
  // An invitation that still waits keeps the number of the person, and the next person may get the same.
  `CREATE TRIGGER employeesGone AFTER DELETE ON employees BEGIN
     DELETE FROM waitingAccess WHERE kind = 'employee' AND refId = OLD.id;
   END`,
  // The last day of a link ended in UTC, one or two hours into the next one.
  "UPDATE hrJoiners SET expiresAt = substr(expiresAt, 1, 10) || 'T21:59:59.000Z' WHERE expiresAt LIKE '%T23:59:59.000Z'",
]
