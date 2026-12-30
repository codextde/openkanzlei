export const assistantSchema = [
  `CREATE TABLE assistantChats (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), userId INTEGER NOT NULL, title TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
   CREATE INDEX assistantChatsByUser ON assistantChats(clientId, userId, updatedAt);
   CREATE TABLE assistantMessages (
     id INTEGER PRIMARY KEY, chatId INTEGER NOT NULL REFERENCES assistantChats(id) ON DELETE CASCADE, question TEXT NOT NULL, documentId INTEGER, answer TEXT, steps TEXT NOT NULL DEFAULT '[]', turns TEXT, model TEXT, error TEXT, at TEXT NOT NULL);
   CREATE INDEX assistantMessagesByChat ON assistantMessages(chatId);
   CREATE TABLE assistantCalls (
     id INTEGER PRIMARY KEY, at TEXT NOT NULL, clientId INTEGER, userId INTEGER, purpose TEXT NOT NULL CHECK (purpose IN ('read','chat','letter','test')), documentId INTEGER, host TEXT NOT NULL, model TEXT NOT NULL,
     input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, error TEXT);
   CREATE INDEX assistantCallsByDay ON assistantCalls(at);`,
  `CREATE TABLE assistantCallsNext (
     id INTEGER PRIMARY KEY, at TEXT NOT NULL, clientId INTEGER, userId INTEGER, purpose TEXT NOT NULL, documentId INTEGER, host TEXT NOT NULL, model TEXT NOT NULL,
     masked INTEGER NOT NULL DEFAULT 0, input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0, error TEXT);
   INSERT INTO assistantCallsNext (id, at, clientId, userId, purpose, documentId, host, model, input, output, error) SELECT id, at, clientId, userId, purpose, documentId, host, model, input, output, error FROM assistantCalls;
   DROP TABLE assistantCalls;
   ALTER TABLE assistantCallsNext RENAME TO assistantCalls;
   CREATE INDEX assistantCallsByDay ON assistantCalls(at);
   CREATE TABLE assistantRecipes (
     id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL, fields TEXT NOT NULL DEFAULT '[]', sources TEXT NOT NULL DEFAULT '[]', letter INTEGER NOT NULL DEFAULT 0, shared INTEGER NOT NULL DEFAULT 0,
     createdBy INTEGER NOT NULL REFERENCES users(id), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
   ALTER TABLE assistantChats ADD COLUMN recipeId INTEGER REFERENCES assistantRecipes(id) ON DELETE SET NULL;
   ALTER TABLE assistantChats ADD COLUMN sources TEXT;
   ALTER TABLE assistantChats ADD COLUMN replacements TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE assistantMessages ADD COLUMN prompt TEXT;
   CREATE TABLE assistantDrafts (
     id INTEGER PRIMARY KEY, clientId INTEGER NOT NULL REFERENCES clients(id), userId INTEGER NOT NULL, office INTEGER NOT NULL DEFAULT 0, address TEXT NOT NULL DEFAULT '{}', subject TEXT NOT NULL, body TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
   CREATE INDEX assistantDraftsByClient ON assistantDrafts(clientId, updatedAt);`,
]
