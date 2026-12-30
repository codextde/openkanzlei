export const systemSchema = [
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE users (
     id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('staff','client','employee')), role TEXT NOT NULL,
     allClients INTEGER NOT NULL DEFAULT 0, perms TEXT NOT NULL DEFAULT '{}',
     passwordHash TEXT, totpSecret TEXT, totpStep INTEGER NOT NULL DEFAULT 0,
     inviteHash TEXT, inviteExpires TEXT, initials TEXT,
     active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL, lastLogin TEXT);
   CREATE TABLE sessions (id INTEGER PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, createdAt TEXT NOT NULL, expiresAt TEXT NOT NULL, agent TEXT);
   CREATE TABLE apiTokens (id INTEGER PRIMARY KEY, tokenHash TEXT NOT NULL UNIQUE, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, createdAt TEXT NOT NULL, lastUsed TEXT);
   CREATE TABLE auditLog (id INTEGER PRIMARY KEY, at TEXT NOT NULL, userId INTEGER, clientId INTEGER, action TEXT NOT NULL, entity TEXT NOT NULL, entityId TEXT, data TEXT);
   CREATE INDEX auditByClient ON auditLog(clientId, id);
   CREATE INDEX auditByEntity ON auditLog(entity, entityId);
   CREATE TRIGGER auditNoUpdate BEFORE UPDATE ON auditLog BEGIN SELECT RAISE(ABORT, 'Das Protokoll ist festgeschrieben.'); END;
   CREATE TRIGGER auditNoDelete BEFORE DELETE ON auditLog BEGIN SELECT RAISE(ABORT, 'Das Protokoll ist festgeschrieben.'); END;`,

  `ALTER TABLE sessions ADD COLUMN lastSeen TEXT;
   ALTER TABLE users ADD COLUMN recovery TEXT;
   ALTER TABLE users ADD COLUMN mailLanguage TEXT NOT NULL DEFAULT 'de';
   ALTER TABLE users ADD COLUMN mailNotices TEXT NOT NULL DEFAULT 'soon' CHECK (mailNotices IN ('soon','daily','never'));
   CREATE TABLE jobRuns (id INTEGER PRIMARY KEY, key TEXT NOT NULL, at TEXT NOT NULL, ms INTEGER NOT NULL, error TEXT);
   CREATE INDEX jobRunsByKey ON jobRuns(key, id);
   CREATE TABLE backups (
     id INTEGER PRIMARY KEY, file TEXT NOT NULL, at TEXT NOT NULL, ms INTEGER, size INTEGER, documents INTEGER, mac TEXT, error TEXT,
     testedAt TEXT, testResult TEXT, removedAt TEXT, userId INTEGER);
   CREATE TABLE webhooks (id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, events TEXT NOT NULL, secret TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE TABLE webhookDeliveries (
     id INTEGER PRIMARY KEY, webhookId INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE, clientId INTEGER, event TEXT NOT NULL, data TEXT NOT NULL, at TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','sent','failed')), attempts INTEGER NOT NULL DEFAULT 0, nextAt INTEGER NOT NULL DEFAULT 0, answer TEXT);
   CREATE INDEX webhookDeliveriesWaiting ON webhookDeliveries(status, nextAt);
   CREATE TABLE deletions (id INTEGER PRIMARY KEY, at TEXT NOT NULL, userId INTEGER, clientNumber INTEGER NOT NULL, kind TEXT NOT NULL, basis TEXT NOT NULL, counts TEXT NOT NULL, files INTEGER NOT NULL, hash TEXT NOT NULL);
   CREATE TRIGGER deletionsNoUpdate BEFORE UPDATE ON deletions BEGIN SELECT RAISE(ABORT, 'Der Löschnachweis ist festgeschrieben.'); END;
   CREATE TRIGGER deletionsNoDelete BEFORE DELETE ON deletions BEGIN SELECT RAISE(ABORT, 'Der Löschnachweis ist festgeschrieben.'); END;`,

  `CREATE TABLE substitutes (
     id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, substituteId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     start TEXT NOT NULL, "end" TEXT NOT NULL, note TEXT, createdAt TEXT NOT NULL, createdBy INTEGER, CHECK (userId <> substituteId AND start <= "end"));
   CREATE INDEX substitutesBySubstitute ON substitutes(substituteId, "end");
   CREATE TABLE passkeys (
     id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, credentialId TEXT NOT NULL UNIQUE, publicKey TEXT NOT NULL,
     counter INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, createdAt TEXT NOT NULL, lastUsed TEXT);
   CREATE TABLE passkeyChallenges (hash TEXT PRIMARY KEY, purpose TEXT NOT NULL CHECK (purpose IN ('register','login')), userId INTEGER REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
   CREATE TABLE pushSubscriptions (
     id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
     agent TEXT, createdAt TEXT NOT NULL, lastSent TEXT);
   CREATE TABLE sites (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, createdAt TEXT NOT NULL);
   ALTER TABLE users ADD COLUMN siteId INTEGER REFERENCES sites(id);
   CREATE TABLE viewLog (
     id INTEGER PRIMARY KEY, day TEXT NOT NULL, at TEXT NOT NULL, lastAt TEXT NOT NULL, userId INTEGER NOT NULL, clientId INTEGER, entity TEXT NOT NULL,
     entityId TEXT NOT NULL DEFAULT '', title TEXT, count INTEGER NOT NULL DEFAULT 1);
   CREATE UNIQUE INDEX viewLogOnce ON viewLog(day, userId, entity, entityId, COALESCE(clientId, 0));
   CREATE INDEX viewLogByClient ON viewLog(clientId, id);`,

  // Another address: it is not confirmed, a link mailed to the old one ends, and so does what waits for its owner.
  `ALTER TABLE users ADD COLUMN mailConfirmedAt TEXT;
   ALTER TABLE users ADD COLUMN inviteMailed INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE waitingAccess (
     id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, clientId INTEGER NOT NULL REFERENCES clients(id), kind TEXT NOT NULL CHECK (kind IN ('client','auditor','employee')),
     refId INTEGER NOT NULL DEFAULT 0, data TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);
   CREATE UNIQUE INDEX waitingAccessOnce ON waitingAccess(userId, clientId, kind, refId);
   CREATE TRIGGER usersOtherMail AFTER UPDATE OF email ON users WHEN NEW.email <> OLD.email BEGIN
     UPDATE users SET mailConfirmedAt = NULL, inviteHash = CASE WHEN inviteMailed THEN NULL ELSE inviteHash END, inviteExpires = CASE WHEN inviteMailed THEN NULL ELSE inviteExpires END WHERE id = NEW.id;
     DELETE FROM waitingAccess WHERE userId = NEW.id;
   END;`,

  // A device belongs to a session: signing out, by any way, ends its pushes. Devices from before subscribe again when the app opens.
  `DROP TABLE pushSubscriptions;
   CREATE TABLE pushSubscriptions (
     id INTEGER PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, sessionId INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
     endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, agent TEXT, createdAt TEXT NOT NULL, lastSent TEXT);`,
]
