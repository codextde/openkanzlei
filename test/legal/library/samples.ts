import { strToU8, zipSync } from 'fflate'

/** Short pieces in the ministry's format (gii-norm.dtd): official texts, cut down. */
const norm = (key: string, title: string, content: string) => `<norm builddate="20261228215534" doknr="X"><metadaten><jurabk>UStG 1980</jurabk><jurabk>UStG</jurabk><enbez>${key}</enbez><titel format="XML">${title}</titel></metadaten><textdaten><text format="XML"><Content>${content}</Content></text><fussnoten/></textdaten></norm>`
const group = (no: string, name: string, title: string) => `<norm builddate="20261228215534" doknr="X"><metadaten><jurabk>UStG 1980</jurabk><gliederungseinheit><gliederungskennzahl>${no}</gliederungskennzahl><gliederungsbez>${name}</gliederungsbez><gliederungstitel>${title}</gliederungstitel></gliederungseinheit></metadaten><textdaten><text format="XML"><Content><P/></Content></text><fussnoten/></textdaten></norm>`
export const ustg = (stand = 'zuletzt geändert durch Art. 5 G v. 29.6.2026 I Nr. 197') => `<?xml version="1.0" encoding="UTF-8" ?><!DOCTYPE dokumente SYSTEM "https://www.gesetze-im-internet.de/dtd/1.01/gii-norm.dtd">
<dokumente builddate="20261228215534" doknr="BJNR119530979"><norm builddate="20261228215534" doknr="BJNR119530979"><metadaten><jurabk>UStG 1980</jurabk><amtabk>UStG</amtabk><ausfertigung-datum manuell="ja">1979-11-26</ausfertigung-datum><langue>Umsatzsteuergesetz</langue><standangabe checked="ja"><standtyp>Neuf</standtyp><standkommentar>Neugefasst durch Bek. v. 21.2.2005 I 386;</standkommentar></standangabe><standangabe checked="ja"><standtyp>Stand</standtyp><standkommentar>${stand}</standkommentar></standangabe><standangabe checked="ja"><standtyp>Hinweis</standtyp><standkommentar>Änderung durch Art. 14 G v. 21.12.2026 I Nr. 408 mWv 1.1.2027 noch nicht berücksichtigt</standkommentar></standangabe></metadaten><textdaten/></norm>
${norm('Inhaltsübersicht', '', '<P>§ 17 Änderung der Bemessungsgrundlage</P>')}${group('050', 'Fünfter Abschnitt', 'Besteuerung')}
${norm('§ 15a', 'Berichtigung des Vorsteuerabzugs', '<P>(1) Ändern sich bei einem Wirtschaftsgut die Verhältnisse, ist eine Berichtigung vorzunehmen.</P>')}
${norm('§ 17', 'Änderung der Bemessungsgrundlage', '<P>(1) Hat sich die Bemessungsgrundlage für einen steuerpflichtigen Umsatz geändert, hat der Unternehmer den Steuerbetrag zu berichtigen.</P><P>(2) Absatz 1 gilt sinngemäß, wenn <DL Font="normal" Type="arabic"><DT>1.</DT><DD Font="normal"><LA Size="normal">das vereinbarte Entgelt uneinbringlich geworden ist.</LA></DD><DT>2.</DT><DD Font="normal"><LA Size="normal"><DL Font="normal" Type="arabic"><DT>a)</DT><DD Font="normal"><LA Size="normal">eine Anzahlung &amp; mehr,</LA></DD></DL></LA><LA>weiter</LA></DD></DL></P>')}
${group('060', 'Sechster Abschnitt', 'Sonderregelungen')}
${norm('§ 19', 'Besteuerung der Kleinunternehmer', '<P>(1) Ein Umsatz ist steuerfrei, wenn der Gesamtumsatz im Vorjahr 25 000 Euro nicht überschritten hat.</P>')}
${norm('(XXXX) §§ 20 und 21', '(weggefallen)', '<P/>')}
${norm('Anlage 1', '(zu § 4 Nr. 4a)', '<P><table><tgroup cols="2"><tbody><row><entry>1</entry><entry>Kartoffeln,<BR/>frisch</entry></row><row><entry>2</entry><entry>Oliven m<SUP>2</SUP></entry></row></tbody></tgroup></table></P>')}
</dokumente>`

export const ruling = (docNo = 'STRE202610088', fileNumber = 'V R 7/24') => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE dokument SYSTEM "https://www.rechtsprechung-im-internet.de/dtd/v1/rii-dok.dtd">
<dokument><doknr>${docNo}</doknr><ecli>ECLI:DE:BFH:2026:U.120226.VR7.24.0</ecli><gertyp>BFH</gertyp><gerort/><spruchkoerper>5. Senat</spruchkoerper><entsch-datum>20260212</entsch-datum><aktenzeichen>${fileNumber}</aktenzeichen><doktyp>Urteil</doktyp><norm>§ 233a AO, § 17 UStG 2005</norm><vorinstanz>vorgehend FG Muster<br/></vorinstanz>
<titelzeile><dl class="RspDL"><dt/><dd><p>Vollverzinsung nach § 233a AO</p></dd></dl></titelzeile><leitsatz><div><dl class="RspDL"><dt/><dd><p>Zinsen nach § 233a AO sind keine Strafe.</p></dd></dl></div></leitsatz><sonstosatz/>
<tenor><div><dl class="RspDL"><dt/><dd><p>Die Revision wird zurückgewiesen.</p></dd></dl></div></tenor><tatbestand/><entscheidungsgruende/><gruende><div><dl class="RspDL"><dt><a name="rd_1">1</a></dt><dd><p>Die Klägerin berichtigte ihre Umsatzsteuer.</p></dd></dl></div></gruende><abwmeinung/><sonstlt/></dokument>`

/** A feed as www.bundesfinanzhof.de sends it. */
export const feed = `<?xml version="1.0" encoding="utf-8" ?><rss version="2.0"><channel><title>BFH-Entscheidungen</title><link>https://www.bundesfinanzhof.de/de/</link>
<item><title>V R 7/24</title><description>Vollverzinsung nach § 233a AO und Unionsrecht</description><link>https://www.bundesfinanzhof.de/de/entscheidung/entscheidungen-online/detail/STRE202610088/</link><guid isPermaLink="false">STRE202610088</guid><pubDate>Thu, 07 May 2026 10:00:02 +0200</pubDate></item>
<item><title>Falsch</title><description>x</description><link>https://example.org/</link><guid>STRE202610089</guid><pubDate>?</pubDate></item></channel></rss>`

export const zip = (name: string, text: string): Uint8Array => zipSync({ [name]: strToU8(text) })

/** www.bundesfinanzministerium.de/robots.txt on 29 December 2026, shortened. */
export const bmfRobots = `User-agent: *
Crawl-delay: 180
Disallow: */SiteGlobals
Disallow: */SharedDocs/ExterneLinks
Disallow: */Content/FR
Allow: */SiteGlobals/Frontend/StyleBundles`
/** One letter as the ministry's list shows it, and one with a link that leads elsewhere. */
export const bmfPage = `<ul><li  class="bmf-list-entry"><time datetime="2026-12-22T00:00">22.12.2026</time><h3><a href="/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Lohnsteuer/2026-12-22-reisekosten.html">Steuerliche Behandlung der Reise&shy;kosten von <span>Arbeitnehmern</span></a></h3><a href="/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Lohnsteuer/2026-12-22-reisekosten.pdf?__blob=publicationFile&amp;v=2">PDF</a></li>
<li  class="bmf-list-entry"><time datetime="2026-12-21T00:00">21.12.2026</time><h3><a href="https://example.org/BMF_Schreiben/x.html">Anderswo</a></h3></li></ul>`
