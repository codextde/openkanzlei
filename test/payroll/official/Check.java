import java.io.*;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import javax.xml.validation.*;
import org.w3c.dom.*;
import org.w3c.dom.ls.*;

/** Asks the official check programs, see docs/research/lohn.md 5.3. One line per record: file, line, record, return code, messages.
    java -cp [archive] Check.java [class of the program, euBP or xsd] [mark of the procedure, or the schemas] [file]... */
public class Check {
  public static void main(String[] a) throws Exception {
    for (int i = 2; i < a.length; i++) {
      Path p = Path.of(a[i]);
      String text = Files.readString(p, StandardCharsets.ISO_8859_1);
      if (a[0].equals("euBP")) eubp(p);
      else if (a[0].equals("xsd")) against(p, a[1].split(","));
      else if (text.startsWith("<")) xml(a[0], a[1], p);
      else {
        String[] lines = text.split("\r?\n");
        // The programs take record by record, each with the head of its file. The head and the tail they do not know.
        for (int n = 1; n < lines.length - 1; n++) if (a[1].isEmpty() || lines[n].startsWith(a[1])) say(p, n + 1, lines[n].substring(0, 4), ask(a[0], lines[n], lines[0]));
      }
    }
  }

  static void say(Path p, int line, String record, String answer) { System.out.println(p.getFileName() + "\t" + line + "\t" + record + "\t" + answer); }

  static String ask(String name, String record, String head) {
    try {
      Object program = Class.forName(name).getDeclaredConstructor().newInstance();
      Object r = Class.forName("kernpruefung.Kernpruefung").getMethod("pruefe", String.class, String.class).invoke(program, record, head);
      Class<?> k = Class.forName("kernpruefung.Rueckgabe");
      String[] m = (String[]) k.getMethod("getRueckgabeMeldungen").invoke(r);
      return k.getMethod("getReturnCode").invoke(r) + "\t" + (m == null ? "" : String.join(" | ", Arrays.stream(m).filter(Objects::nonNull).map(x -> x.replaceAll("\\s+", " ").trim()).toList()));
    } catch (Throwable e) {
      Throwable t = e;
      while (t.getCause() != null) t = t.getCause();
      return "failed\t" + t;
    }
  }

  /** The application alone, with its name spaces. On a breach of the schema the programs only say so, therefore it is read here too. */
  static void xml(String name, String mark, Path p) throws Exception {
    var f = javax.xml.parsers.DocumentBuilderFactory.newInstance();
    f.setNamespaceAware(true);
    f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
    Document d = f.newDocumentBuilder().parse(p.toFile());
    List<Element> found = new ArrayList<>();
    walk(d.getDocumentElement(), found);
    LSSerializer w = ((DOMImplementationLS) d.getImplementation().getFeature("LS", "3.0")).createLSSerializer();
    w.getDomConfig().setParameter("xml-declaration", false);
    for (Element e : found) {
      String text = w.writeToString(e), said = ask(name, text, mark);
      say(p, 0, e.getLocalName(), said.startsWith("6") ? said + schema(e, text) : said);
    }
  }
  static void walk(Element e, List<Element> found) {
    if (e.getLocalName().matches("A1_.*|DX[A-Z]{2}|Anforderung_eAU_AG")) { found.add(e); return; }
    for (Node n = e.getFirstChild(); n != null; n = n.getNextSibling()) if (n instanceof Element x) walk(x, found);
  }
  static String schema(Element e, String text) throws Exception {
    Class<?> program = Class.forName("kernpruefung.Kernpruefung");
    try (var archive = new java.util.jar.JarFile(new File(program.getProtectionDomain().getCodeSource().getLocation().toURI()))) {
      for (var entry : Collections.list(archive.entries())) {
        if (!entry.getName().matches(".*/schema/[^/]*\\.xsd") || !new String(archive.getInputStream(entry).readAllBytes(), StandardCharsets.UTF_8).contains("targetNamespace=\"" + e.getNamespaceURI() + "\"")) continue;
        List<String> breaches = new ArrayList<>();
        Validator v = SchemaFactory.newDefaultInstance().newSchema(program.getResource("/" + entry.getName())).newValidator();
        v.setErrorHandler(new org.xml.sax.helpers.DefaultHandler() { @Override public void error(org.xml.sax.SAXParseException x) { breaches.add(x.getMessage()); } });
        v.validate(new javax.xml.transform.stream.StreamSource(new StringReader(text)));
        return String.join(" | ", breaches);
      }
    }
    return "schema not found: " + e.getNamespaceURI();
  }

  /** Without a program there are the published schemas: for the whole file, and for each element the first one lets pass unread. */
  static void against(Path p, String[] schemas) throws Exception {
    var f = javax.xml.parsers.DocumentBuilderFactory.newInstance();
    f.setNamespaceAware(true);
    f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
    Document d = f.newDocumentBuilder().parse(p.toFile());
    for (String s : schemas) {
      Schema schema = SchemaFactory.newDefaultInstance().newSchema(new File(s));
      String space = javax.xml.parsers.DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(new File(s)).getDocumentElement().getAttribute("targetNamespace");
      Element root = d.getDocumentElement();
      NodeList inside = d.getElementsByTagNameNS(space, "Kug");
      for (int i = 0; i < (space.equals(root.getNamespaceURI()) ? 1 : inside.getLength()); i++) {
        Element e = space.equals(root.getNamespaceURI()) ? root : (Element) inside.item(i);
        List<String> breaches = new ArrayList<>();
        Validator v = schema.newValidator();
        v.setErrorHandler(new org.xml.sax.helpers.DefaultHandler() { @Override public void error(org.xml.sax.SAXParseException x) { breaches.add(x.getMessage()); } });
        v.validate(new javax.xml.transform.dom.DOMSource(e));
        say(p, i, e.getLocalName(), (breaches.isEmpty() ? "0" : "2") + "\t" + String.join(" | ", breaches));
      }
    }
  }

  /** The euBP-Datentool has windows, its check has not. */
  static void eubp(Path p) throws Exception {
    Class<?> k = Class.forName("de.deutscherv.gb0500.eubp.frapp.application.helper.ValidationHelper");
    Object helper = k.getDeclaredConstructor().newInstance();
    Method check = k.getMethod("validateInputFileAgainstSchema", File.class, InputStream.class, String.class, String.class);
    try (InputStream s = new FileInputStream(System.getProperty("eubp"))) {
      Object found = check.invoke(helper, p.toFile(), s, k.getMethod("getRegexForZeichenDatatype").invoke(helper), "V" + System.getProperty("eubp").replaceAll(".*_V|\\.xml", ""));
      int n = 0;
      for (Object line : (List<?>) found) if (n++ < 40) say(p, 0, "euBP", "2\t" + line.toString().replaceAll("\\s+", " "));
      if (n == 0) say(p, 0, "euBP", "0\t");
    }
  }
}
