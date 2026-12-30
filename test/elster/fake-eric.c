/* Stands in for the ERiC library: same functions, same structs, no network. It writes every call to calls.txt in the log
   folder and behaves as the file "behaviour" beside the library says. Compiled by eric.test.ts. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { char *text; } Buffer;
typedef struct { uint32_t version, preview, duplex; const char *pdf, *footer; void *callback, *user; } Print;
typedef struct { uint32_t version, handle; const char *pin; } Crypto;
_Static_assert(sizeof(Print) == 48, "eric_druck_parameter_t");
_Static_assert(sizeof(Crypto) == 16, "eric_verschluesselungs_parameter_t");

static char log_file[1024], behaviour[64];
static int started, open_buffers;

static void note(const char *line) {
  FILE *f = fopen(log_file, "a");
  if (f) { fprintf(f, "%s\n", line); fclose(f); }
}
static void put(Buffer *b, const char *text) { free(b->text); b->text = strdup(text); }

int EricInitialisiere(const char *plugins, const char *log) {
  char path[1024];
  snprintf(log_file, sizeof log_file, "%s/calls.txt", log);
  snprintf(path, sizeof path, "%s/behaviour", plugins);
  FILE *f = fopen(path, "r");
  if (f) { if (!fgets(behaviour, sizeof behaviour, f)) behaviour[0] = 0; fclose(f); }
  note("init");
  if (started) return 610001082;
  started = 1;
  return 0;
}
int EricBeende(void) {
  char line[64];
  snprintf(line, sizeof line, "end buffers=%d", open_buffers);
  note(line);
  started = 0;
  return 0;
}
int EricEinstellungSetzen(const char *name, const char *value) {
  char line[200];
  snprintf(line, sizeof line, "set %s=%s", name, value);
  note(line);
  return 0;
}
Buffer *EricRueckgabepufferErzeugen(void) { open_buffers++; return calloc(1, sizeof(Buffer)); }
const char *EricRueckgabepufferInhalt(Buffer *b) { return b->text ? b->text : ""; }
uint32_t EricRueckgabepufferLaenge(Buffer *b) { return b->text ? (uint32_t)strlen(b->text) : 0; }
int EricRueckgabepufferFreigeben(Buffer *b) { open_buffers--; free(b->text); free(b); return 0; }

int EricVersion(Buffer *b) {
  put(b, strcmp(behaviour, "old") ? "<EricVersion><Bibliothek><Name>ericapi</Name><Produktversion>44, 1, 6, 0</Produktversion></Bibliothek></EricVersion>"
                                  : "<EricVersion><Bibliothek><Name>ericapi</Name><Produktversion>43, 4, 2, 0</Produktversion></Bibliothek></EricVersion>");
  return 0;
}
int EricHoleFehlerText(int code, Buffer *b) {
  char line[80];
  snprintf(line, sizeof line, "Fehlertext zu %d", code);
  put(b, line);
  return 0;
}
int EricCheckXML(const char *xml, const char *type, Buffer *b) {
  char line[80];
  (void)b;
  snprintf(line, sizeof line, "schema %s", type);
  note(line);
  return strstr(xml, "<Elster") ? 0 : 610301200;
}
int EricGetHandleToCertificate(uint32_t *handle, uint32_t *support, const char *path) {
  char head[4] = "";
  FILE *f = fopen(path, "r");
  (void)support;
  note("certificate");
  if (!f) return 610201105;
  size_t n = fread(head, 1, 3, f);
  fclose(f);
  if (n != 3 || strcmp(head, "PFX")) return 610201105;
  *handle = 7;
  return 0;
}
int EricCloseHandleToCertificate(uint32_t handle) { note(handle == 7 ? "certificate closed" : "wrong handle"); return 0; }
int EricHoleZertifikatEigenschaften(uint32_t handle, const char *pin, Buffer *b) {
  if (handle != 7 || strcmp(pin, "123456")) return 610201106;
  put(b, "<EricHoleZertifikatEigenschaften><Signaturzertifikateigenschaften><gueltigBis>31.12.2028 23:59:59</gueltigBis></Signaturzertifikateigenschaften></EricHoleZertifikatEigenschaften>");
  return 0;
}
int EricBearbeiteVorgang(const char *xml, const char *type, uint32_t flags, const Print *print, const Crypto *crypto, Buffer *result, Buffer *server) {
  char line[200];
  snprintf(line, sizeof line, "process %s flags=%u print=%d crypto=%d test=%d", type, flags, print ? (int)print->version : 0, crypto ? (int)crypto->version : 0, strstr(xml, "<Testmerker>700000004") != NULL);
  note(line);
  if (!(flags & 4) != !crypto) return 610001218;
  if (!(flags & 32) != !print) return 610001218;
  if ((crypto && crypto->version != 3) || (print && print->version != 4)) return 610001226;
  if (!strcmp(behaviour, "crash")) abort();
  if (!strcmp(behaviour, "rule")) {
    put(result, "<EricBearbeiteVorgang xmlns=\"http://www.elster.de/EricXML/1.2/EricBearbeiteVorgang\"><FehlerRegelpruefung><Feldidentifikator>Kz83</Feldidentifikator><Text>Die Summe stimmt nicht.</Text></FehlerRegelpruefung></EricBearbeiteVorgang>");
    return 610001002;
  }
  if (!strcmp(behaviour, "hint") && (flags & 128)) {
    put(result, "<EricBearbeiteVorgang xmlns=\"http://www.elster.de/EricXML/1.2/EricBearbeiteVorgang\"><Hinweis><Feldidentifikator>Kz66</Feldidentifikator><Text>Ungewöhnlich hohe Vorsteuer.</Text></Hinweis></EricBearbeiteVorgang>");
    return 610001003;
  }
  if (crypto) {
    if (strcmp(crypto->pin, "123456")) return 610201106;
    if (!strcmp(behaviour, "timeout")) return 610101283;
    if (!strcmp(behaviour, "offline")) return 610101278;
    put(server, "<Elster xmlns=\"http://www.elster.de/elsterxml/schema/v11\"><TransferHeader version=\"11\"><TransferTicket>et0712345678901234567</TransferTicket><RC><Rueckgabe><Code>0</Code><Text>OK</Text></Rueckgabe></RC></TransferHeader></Elster>");
  }
  if (print) {
    FILE *f = fopen(print->pdf, "w");
    if (!f) return 610501007;
    fputs("%PDF-1.4 Protokoll", f);
    fclose(f);
  }
  put(result, "<EricBearbeiteVorgang xmlns=\"http://www.elster.de/EricXML/1.2/EricBearbeiteVorgang\"><Erfolg/></EricBearbeiteVorgang>");
  return 0;
}
