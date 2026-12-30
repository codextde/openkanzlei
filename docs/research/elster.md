# ELSTER: XML formats and the ERiC library

As of 28 December 2026. This document lets you write a Bun FFI adapter for a user-installed ERiC and build the XML without having the library at hand.

Related data: `src/data/ustva.json`, `ust-jahr.json`, `lsta.json`, `zm.json`, `finanzaemter.json`, `steuernummer.json`, `ust-codes-vat.json`. For E-Bilanz content see `docs/research/jahresabschluss.md`.

## 0. How reliable is this

| Mark | Meaning |
|---|---|
| **[O]** | Read in an official document: BMF form, statute, BZSt/ELSTER public page or the ERiC documentation 44.1.6.0 |
| **[2]** | Second hand: taken from the open source project [Speicherstadt/haben](https://github.com/Speicherstadt/haben) (AGPL-3.0), which tests against ERiC 45. Facts only, no code copied |
| **[T]** | Tested by us on 28 Dec 2026 |
| **[?]** | Not verified. Check against the installed ERiC before a real transmission |

We did not load or call the real ERiC library. The sample messages for UStVA, extension, special prepayment, LStA 2026, ZM, mailbox and ELStAM below were validated with `xmllint` against the official schemas of ERiC 44.1.6.0, including the envelope [T]; the UStVA sample as year 2026. The ERiC 44.1.6.0 documentation was read in a public GitHub repository of DigitalService GmbH des Bundes (`digitalservicebund/d-box-morphological-box-public`). It is normally behind the ELSTER developer login and is copyright of the Bayerisches Landesamt für Steuern. **Do not copy its XSDs, examples or PDFs into this repository.** The examples below are our own and contain only element names and test numbers.

## 1. The envelope (eXML, schema v11)

Namespace `http://www.elster.de/elsterxml/schema/v11`, encoding UTF-8 without BOM. TransferHeader version `11` and NutzdatenHeader version `11` are the only ones ERiC 44 accepts; there is no version 12. [O]

```
Elster
├─ TransferHeader version="11"
│   Verfahren, DatenArt, Vorgang, TransferTicket?, Testmerker?, SigUser?, Empfaenger id="L"?{Ziel},
│   HerstellerID, DatenLieferant, EingangsDatum?, Datei{Verschluesselung, Kompression, TransportSchluessel},
│   RC?, VersionClient?, Zusatz?
└─ DatenTeil
    └─ Nutzdatenblock (1..n)
        ├─ NutzdatenHeader version="11"
        │   NutzdatenTicket, Empfaenger id="F|L", Hersteller?{ProduktName, ProduktVersion}, DatenLieferant?, RC?, Zusatz?
        └─ Nutzdaten → payload of the tax type
```

| Field | Rule [O] |
|---|---|
| `Vorgang` | `send-Auth` (signed with a certificate). `send-NoSig` is not allowed for UStVA, LStA, USt and ZM |
| `TransferTicket`, `EingangsDatum`, `RC` | Never fill them. ERiC and the server do; you read them from the answer |
| `Testmerker` | Only for tests (`700000004`). Leave the element out for real filings |
| `HerstellerID` | Five digits, issued per product |
| `Verschluesselung` / `Kompression` | `CMSEncryptedData` / `GZIP`. ERiC encrypts and compresses itself |
| `NutzdatenTicket` | Your own id, unique in the message, at most 32 characters. It comes back in errors |
| `Empfaenger id="F"` | Four-digit tax office number: the first four digits of the 13-digit tax number |
| `Empfaenger id="L"` | State or central office: `BF` for ZM, `CS` for mailbox and ELStAM |
| `Ziel` in TransferHeader | Optional state code, e.g. `BY`, for the annual returns |

`EricCreateTH()` can build the TransferHeader. Building it yourself is just as valid.

Size limits: 60 MiB uncompressed and 15 MiB compressed (E-Bilanz 6.9: 100 MiB). [O]

## 2. Payloads

`datenartVersion` is the second argument of `EricBearbeiteVorgang`. It selects the plugin `check<name>`, for example `libcheckUStVA_2027.so`.

| Tax type | Verfahren / DatenArt | datenartVersion | Root and namespace | Status |
|---|---|---|---|---|
| UStVA, extension, special prepayment | ElsterAnmeldung / UStVA | `UStVA_<year>` | `Anmeldungssteuern version="<year>"`, `http://finkonsens.de/elster/elsteranmeldung/ustva/v<year>` | 2025, 2026 [O]; 2027 [2] |
| LStA | ElsterAnmeldung / LStA | `LStA_<year>` | `Anmeldungssteuern`, `…/elsteranmeldung/lsta/v<year>` | 2026 [O]; 2027 [2] |
| ZM | ElsterExtern / ZMDO | `ZMDO` | `zm version="000005"`, `http://www.elster.de/elsterxml/schema/v11` | [O] for ERiC 44 |
| Annual VAT return | ElsterErklaerung / USt | `USt_<year>` | `E50 version="<year>"`, `http://finkonsens.de/elster/elstererklaerung/ust/e50/v<year>` | 2025, 2026 [O] |
| EÜR | ElsterErklaerung / EUER | `EUER_<year>` | `E77`, `…/elstererklaerung/euer/e77/v<year>` | 2025 [O]; 2026 from ERiC 45 [2] |
| Trade tax | ElsterErklaerung / GewSt | `GewSt_<year>` | `E20`, `…/elstererklaerung/gewst/e20/v<year>` | 2025 [O] |
| Corporate tax | ElsterErklaerung / KSt | `KSt_30_<year>` | `E30`, `…/elstererklaerung/kst/e30/v<year>` | 2025 [O] |
| Income tax | ElsterErklaerung / ESt | `ESt_<year>` | `E10`, `…/elstererklaerung/est/e10/v<year>` | 2025 [O] |
| Partnerships (Feststellung) | ElsterErklaerung / FEIN | `FEIN_90_<year>`, `FEIN_95_<year>` | not read | [?] |
| E-Bilanz | ElsterBilanz / Bilanz | `Bilanz_6.9` | `EBilanz version="000002"`, `http://rzf.fin-nrw.de/RMS/EBilanz/2016/XMLSchema` | 6.9 [O]; `Bilanz_6.10` from ERiC 45, test cases only [2] |
| Mailbox query, confirmation, status | ElsterDatenabholung / PostfachAnfrage, PostfachBestaetigung, PostfachStatus | `<DatenArt>_32` | `Datenabholung version="32"`, `http://finkonsens.de/elster/elsterdatenabholung/v3` | [O] |
| Pre-filled return data (VaSt) | ElsterDatenabholung / ElsterVaStDaten | `ElsterVaStDaten_32` | same | [O] |
| ELStAM | ElsterLohn2 / DUeAnmelden, DUeAbmelden, DUeUmmelden | `<DatenArt>_3` | see 2.9 | [O] |

Years supported by ERiC 44.1.6.0: UStVA and LStA 2016–2026, USt 2015–2026, ESt, GewSt, KSt and EÜR 2015–2025. [O] UStVA 2027, LStA 2027 and EÜR 2026 need ERiC 45.2; version 45.1 accepts them only with a Testmerker. [2]

### 2.1 Number formats differ

| Format | UStVA, LStA | Annual returns (E10, E20, E30, E50, E77) | ZM |
|---|---|---|---|
| Base | integer, at most 13 digits | integer, at most 12 digits | integer, at most 11 digits |
| Tax | **dot**, exactly two decimals: `17050.00` | **comma**, exactly two decimals: `17050,00` | – |
| Date | `JJJJMMTT` (Kz70 of the form is TT.MM.JJJJ) | `TT.MM.JJJJ` | – |
| Negative | leading minus | leading minus where the field allows it | leading minus |

Element order is fixed (`xs:sequence`). It is not strictly numeric: in the UStVA `Kz93` comes before `Kz90`. The full order is in `ustva.json` and `lsta.json` (`elementOrder`).

### 2.2 UStVA 2026 and 2027: minimal message

Element names, order and rules for 2026 are official [O]. For 2027 only `2026` changes to `2027` in namespace, `version`, `Jahr` and `datenartVersion`; the form has no new or dropped Kennzahl [O], and the unchanged structure is confirmed second hand [2].

```xml
<?xml version="1.0" encoding="UTF-8"?>
<Elster xmlns="http://www.elster.de/elsterxml/schema/v11">
  <TransferHeader version="11">
    <Verfahren>ElsterAnmeldung</Verfahren>
    <DatenArt>UStVA</DatenArt>
    <Vorgang>send-Auth</Vorgang>
    <Testmerker>700000004</Testmerker>
    <HerstellerID>12345</HerstellerID>
    <DatenLieferant>Muster GmbH</DatenLieferant>
    <Datei>
      <Verschluesselung>CMSEncryptedData</Verschluesselung>
      <Kompression>GZIP</Kompression>
      <TransportSchluessel/>
    </Datei>
  </TransferHeader>
  <DatenTeil>
    <Nutzdatenblock>
      <NutzdatenHeader version="11">
        <NutzdatenTicket>1</NutzdatenTicket>
        <Empfaenger id="F">9198</Empfaenger>
        <Hersteller>
          <ProduktName>OpenKanzlei</ProduktName>
          <ProduktVersion>1.0.0</ProduktVersion>
        </Hersteller>
      </NutzdatenHeader>
      <Nutzdaten>
        <Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/ustva/v2027" version="2027">
          <Erstellungsdatum>20270208</Erstellungsdatum>
          <DatenLieferant>
            <Name>Muster GmbH</Name>
            <Strasse>Musterstr. 1</Strasse>
            <PLZ>80331</PLZ>
            <Ort>München</Ort>
          </DatenLieferant>
          <Steuerfall>
            <Umsatzsteuervoranmeldung>
              <Jahr>2027</Jahr>
              <Zeitraum>01</Zeitraum>
              <Steuernummer>9198011310010</Steuernummer>
              <Kz09>12345</Kz09>
              <Kz66>450.25</Kz66>
              <Kz81>10000</Kz81>
              <Kz83>1519.75</Kz83>
              <Kz86>1000</Kz86>
            </Umsatzsteuervoranmeldung>
          </Steuerfall>
        </Anmeldungssteuern>
      </Nutzdaten>
    </Nutzdatenblock>
  </DatenTeil>
</Elster>
```

Check: 10,000 × 19 % + 1,000 × 7 % − 450.25 = 1,519.75.

Notes:

- `12345` stands for your own manufacturer ID. The documentation's `74931` is an illustration; ERiC rejects it with `610301202`.
- `Kz09` carries the manufacturer ID again. It must be exactly five digits if `Berater`, `Mandant` or `Unternehmer` is present; use five digits always.
- For a tax firm, add before the return itself, in this order: `Berater`, `Mandant` (`Name`, `Vorname`, `MandantenNr`, `Bearbeiterkennzeichen`), `Unternehmer`. All optional.
- `WIdNr` (after `Steuernummer`) is `DE` plus nine digits, without the suffix. Leaving it out only gives a hint.
- `Zeitraum`: `01`–`12` months, `41`–`44` quarters.
- ERiC does **not** recalculate Kz 83. Our own calculation must be right.
- Corrected return: `Kz10` = `1`, always with all values.

### 2.3 Permanent extension and special prepayment

Same `DatenArt` and `datenartVersion`; only the child of `Steuerfall` changes. One case per message. [O]

```xml
<!-- monthly filers: application and prepayment, every year -->
<Umsatzsteuersondervorauszahlung>
  <Jahr>2027</Jahr><Steuernummer>9198011310010</Steuernummer><Kz09>12345</Kz09><Kz38>4000</Kz38>
</Umsatzsteuersondervorauszahlung>

<!-- quarterly filers: application only, once -->
<Dauerfristverlaengerung>
  <Jahr>2027</Jahr><Steuernummer>9198011310010</Steuernummer><Kz09>12345</Kz09>
</Dauerfristverlaengerung>
```

`Kz38` is in full euros and not negative. Official example of the 2027 instructions: (39,000 + 5,000) / 11 = 4,000.

### 2.4 LStA

**2026** [O]: same frame as the UStVA; the case is `Steuerfall/Lohnsteueranmeldung`. There is no `WIdNr`.

```xml
<Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/lsta/v2026" version="2026">
  <Erstellungsdatum>20261208</Erstellungsdatum>
  <DatenLieferant><Name>Muster GmbH</Name><Strasse>Musterstr. 1</Strasse><PLZ>80331</PLZ><Ort>München</Ort></DatenLieferant>
  <Steuerfall>
    <Lohnsteueranmeldung>
      <Jahr>2026</Jahr>
      <Zeitraum>11</Zeitraum>
      <Steuernummer>9198011310010</Steuernummer>
      <Kz09>12345</Kz09>
      <Kz42_lfdJahr>1289.33</Kz42_lfdJahr>
      <Kz42>1289.33</Kz42>
      <Kz48>1289.33</Kz48>
      <Kz49>0.00</Kz49>
      <Kz62_lfdJahr>103.14</Kz62_lfdJahr>
      <Kz62>103.14</Kz62>
      <Kz83>1392.47</Kz83>
      <Kz86>3</Kz86>
    </Lohnsteueranmeldung>
  </Steuerfall>
</Anmeldungssteuern>
```

**2027** [2]: the structure changed. There is no `Steuerfall`, and the amounts moved to their own block:

```xml
<Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/lsta/v2027" version="2027">
  <Erstellungsdatum>20270208</Erstellungsdatum>
  <Steuernummer>9198011310010</Steuernummer>
  <Allgemein><Jahr>2027</Jahr><Zeitraum>01</Zeitraum></Allgemein>
  <DatenLieferant><Name>Muster GmbH</Name><Strasse>Musterstr. 1</Strasse><PLZ>80331</PLZ><Ort>München</Ort></DatenLieferant>
  <Lohnsteueranmeldung><Kz09>12345</Kz09><Kz86>3</Kz86></Lohnsteueranmeldung>
  <LStSoliKi>
    <Kz42_lfdJahr>1289.33</Kz42_lfdJahr><Kz42>1289.33</Kz42>
    <Kz48>1289.33</Kz48>
    <Kz49>0.00</Kz49>
    <Kz62_lfdJahr>103.14</Kz62_lfdJahr><Kz62>103.14</Kz62>
    <Kz83>1392.47</Kz83>
  </LStSoliKi>
</Anmeldungssteuern>
```

[?] We do not know where the 2027 schema puts Kz 21, 26, 29, 33, 41, 44, 45, 47, 64–78, 90, 92 and 500. Read `LStA-2027.xsd` in the ERiC documentation before supporting them; do not guess.

`Kz42`, `Kz49` and each church tax need the split `_Vorjahr`, `_lfdJahr`, `_Folgejahr` whenever they are not zero.

### 2.5 ZM through ERiC

One entrepreneur per message, recipient `<Empfaenger id="L">BF</Empfaenger>`. [O]

```xml
<zm xmlns="http://www.elster.de/elsterxml/schema/v11" version="000005">
  <unternehmer>
    <knri>DE123456788</knri>
    <zulassNr><zulnr1>N</zulnr1><zulnr2>1111111</zulnr2></zulassNr>
    <anschrift><name>Muster GmbH</name><strasse>Musterstr.</strasse><hausnr>1</hausnr><plz>80331</plz><ort>München</ort><staat>DE</staat></anschrift>
    <zm-zeilen waehrung="1" meldeart="10">
      <anzeige>false</anzeige>
      <widerruf>false</widerruf>
      <mzr><quart>21</quart><jahr>2027</jahr></mzr>
      <zeile umsatzart="L"><knre>ATU12345678</knre><betrag>12500</betrag></zeile>
    </zm-zeilen>
  </unternehmer>
</zm>
```

`meldeart` 10 = first, 11 = corrected. Period codes, the CSV 3.0 import and the ELMA XML for bulk filing are in `zm.json`. ELMA uses other element names and does not go through ERiC. Call-off stock reports have no interface at all, only an online form.

### 2.6 Annual returns

```xml
<E50 xmlns="http://finkonsens.de/elster/elstererklaerung/ust/e50/v2026" version="2026">
  <USt2A>
    <Allg>…</Allg>
    <Umsaetze><Tabelle><Ums_allg><E3003303>10000</E3003303><E3003304>1900,00</E3003304></Ums_allg>…</Tabelle></Umsaetze>
    <Berech_USt>…</Berech_USt>
  </USt2A>
  <Vorsatz>
    <Unterfallart>50</Unterfallart>
    <Vorgang>01</Vorgang>
    <StNr>9198011310010</StNr>
    <Zeitraum>2026</Zeitraum>
    <AbsName>Muster GmbH</AbsName><AbsStr>Musterstr. 1</AbsStr><AbsPlz>80331</AbsPlz><AbsOrt>München</AbsOrt>
    <Copyright>(c) 2027 OpenKanzlei</Copyright>
    <OrdNrArt>S</OrdNrArt>
    <Rueckuebermittlung><Bescheid>2</Bescheid></Rueckuebermittlung>
  </Vorsatz>
</E50>
```

- Fields are nested by context; `ust-jahr.json` has `path` and `id` for every field. Totals and transfers must be sent as well, ERiC checks them.
- `Vorsatz` always comes last. `Unterfallart`: 10 ESt, 20 GewSt, 30 KSt, 50 USt, 77 EÜR.
- `Rueckuebermittlung/Bescheid`: 1 = yes, 2 = no.

First-level blocks of the other returns, from the 2025 examples [O]: 
E77 `EUER` (`Allg`, `BEin`, `BAus`, `Ermittlung_Gewinn`, …); E20 `GewSt1A` (`Allgemein`, `Rechtsform`, `Gewinn`, …); E30 `KSt1`, `GK`, `ZinsS`, `ZVE`, `ZwiG`, `OT`, `KSt1F`; E10 `ESt1A`, `SA`, `AgB`, `HA_35a`, `Kind`, `G`, `N`, `KAP`, `SO`, `VOR`. In E10, blocks that belong to a spouse carry `<Person>PersonA</Person>` or `PersonB`.

### 2.7 E-Bilanz wrapper

```xml
<EBilanz xmlns="http://rzf.fin-nrw.de/RMS/EBilanz/2016/XMLSchema" version="000002">
  <stichtag>20261231</stichtag>
  <xbrl xmlns="http://www.xbrl.org/2003/instance">…</xbrl>
</EBilanz>
```

`EricCheckXML` does not support this type; use `EricBearbeiteVorgang` with the validate flag. [O]

### 2.8 Getting assessments back

Two different things [O]:

1. **Assessment data (Bescheiddaten)**, type `ESB` and others. Must be requested with the annual return: `Bescheid` = 1. With `send-Auth` and an empty `SchluesselRueckuebermittlung` only the same certificate can fetch them. With the public key of a self-made certificate in that element, another person can.
2. **The official assessment (DIVA)**, types `DivaBescheidUSt`, `DivaBescheidESt`, `DivaBescheidKSt`, `DivaBescheidGewSt`, `DivaBescheidFEIN` and so on. Needs the consent of the taxpayer to electronic delivery.

Other useful types: `EBilanzRueckmeldung`, `AenderungslisteDUe` (ELStAM changes), `ELOProtokoll`, `WIdNrVA`, `EPMitteilung`.

```xml
<Datenabholung xmlns="http://finkonsens.de/elster/elsterdatenabholung/v3" version="32">
  <PostfachAnfrage einschraenkung="neue" max="1000">
    <DatenartBereitstellung name="ESB"/>
    <DatenartBereitstellung name="DivaBescheidUSt"/>
  </PostfachAnfrage>
</Datenabholung>
```

Flow: `PostfachAnfrage` (recipient `L`/`CS`, Testmerker `700000001`) → answer lists `Bereitstellung id=…` with `Datenpaket/ReferenzId` and `Anhaenge/Anhang/DateiReferenzId` → download each object with the **otto** library (`OttoInstanzErzeugen`, `OttoZertifikatOeffnen`, `OttoEmpfangBeginnen`, `OttoEmpfangFortsetzen` until no data, `OttoEmpfangBeenden`; signatures in `otto.h`) → confirm:

```xml
<PostfachBestaetigung><Bereitstellungen><Bereitstellung id="…"/></Bereitstellungen></PostfachBestaetigung>
```

**Confirm within 24 hours after the download; manufacturers who do not are blocked.** Data is deleted after 180 days, assessments after four years.

### 2.9 ELStAM

`Verfahren` ElsterLohn2, recipient `L`/`CS`, `send-Auth`, Testmerker `700000001` or `700000004`. `stnrAG` is the 13-digit tax number of the employer. [O]

```xml
<ArbeitnehmerAnmeldenRequest xmlns="http://finkonsens.de/lavendel/datenuebermittler/arbeitnehmeranmeldenrequest/v2" stnrAG="…">
  <ArbeitnehmerAn idnr="…" refDatumAG="20270101" beschaeftigungsbeginn="20270101" istHauptarbeitgeber="true" gebdat="19900131"/>
</ArbeitnehmerAnmeldenRequest>

<ArbeitnehmerAbmeldenRequest xmlns="http://finkonsens.de/lavendel/datenuebermittler/arbeitnehmerabmeldenrequest/v2" stnrAG="…">
  <ArbeitnehmerAb abmeldeDatum="20270331" refDatumAG="20270101" gebdat="19900131" idnr="…"/>
</ArbeitnehmerAbmeldenRequest>
```

`DUeUmmelden` (change of transmitter): `DatenuebermittlerWechselRequest`, same namespace pattern, attributes `stnrAG`, `refDatumAG`, child `ArbeitnehmerUm idnr gebdat`. The answer with the tax features arrives later in the mailbox as `AenderungslisteDUe`.

### 2.10 Where the official schemas are

- Inside the ERiC documentation package: `Dokumentation/Datenarten/<Verfahren>/<DatenArt>/{Schema,Beispiele,Jahresdokumentation}`, envelope in `Dokumentation/ElsterBasisSchema/Schema`, return format in `Dokumentation/API-Rueckgabe-Schemata`. `Datenartversionmatrix.ods` maps `datenartVersion` to plugins.
- ELSTER developer area, page "Schnittstellenbeschreibungen" (login). Some files are public, e.g. [tax number checks](https://download.elster.de/download/schnittstellen/Pruefung_der_Steuer_und_Steueridentifikatsnummer.pdf) and [tax office list](https://download.elster.de/download/schnittstellen/Finanzamtsdaten.xlsx).
- E-Bilanz taxonomy: [esteuer.de](https://www.esteuer.de).
- ZM bulk interface: [BZSt specification 1.0.2](https://www.bzst.de/SharedDocs/Downloads/DE/ZM/techn_doku_elma5_zm_ab20251201.pdf?__blob=publicationFile).

## 3. ERiC: access and licence

### 3.1 What the operator of an installation has to do

1. Register as manufacturer/developer: [elster.de developer page](https://www.elster.de/elsterweb/infoseite/entwickler). Credentials come by e-mail after a check of the purpose. Free of charge.
2. Apply for a **HerstellerID** under "Anträge und Formulare". It is issued per product and has five digits.
3. Accept the ERiC licence and download the package.
4. Create an ELSTER account of type "Zertifikatsdatei" in [Mein ELSTER](https://www.elster.de/eportal/registrierung) and keep the `.pfx` file and its PIN. Firms use an organisation certificate.
5. Read the privacy notices and confirm them in our software before the first use.
6. Update ERiC at least once a year (see 3.4).

A tax firm files for its clients with the **firm's own** certificate. [§ 87d AO](https://www.gesetze-im-internet.de/ao_1977/__87d.html) then applies: identify the client (person and address) before the first transmission, keep that record until five years after the year of the last one, and give the client the data for approval in an easily checkable form. The software should keep both records.

### 3.2 May we ship ERiC?

The licence (§ 4) lets the *registered manufacturer* distribute ERiC together with their own software as one product. It does not allow passing that right on or sublicensing further. Our reading, not legal advice: this does not fit the AGPL, under which every recipient may redistribute. So:

- No ERiC files in the repository, in releases or in container images.
- The user installs ERiC and enters path, HerstellerID and certificate.
- An automatic download may only start after the user has accepted the licence. The packages can be fetched without login (3.3), but the licence still applies.
- Who counts as manufacturer when someone runs OpenKanzlei for others is **not settled** [?]. Ask the Bayerisches Landesamt für Steuern before publishing a shared HerstellerID.

Other duties: use only for filing with the tax administration (§ 3); show the privacy information, keep to the minimum version, check for updates (§ 5); give support to your own users (§ 7); the ID can be blocked (§ 9); no "ELSTER" in the product name (§ 12); tell users that log files are written (§ 15).

### 3.3 Platforms and packages

| Package | System |
|---|---|
| `Linux-x86_64` | glibc 2.28 or newer |
| `Darwin-universal` | macOS 14, 15, 26 on Intel **and arm64** |
| `Windows-x86_64`, `Windows-x86` | Windows |
| Linux ppc64le, AIX | rarely relevant |

**There is no Linux arm64 build.** On an arm64 server run the worker as an x86_64 process (QEMU) or on another machine. [O], and the arm64 URL returns 404 [T].

The packages are JAR (ZIP) files. On 28 Dec 2026 these URLs answered without login [T, headers only, nothing downloaded]:

```
https://download.elster.de/download/eric/eric_45/ERiC-45.2.6.0-Linux-x86_64.jar      535 MB, 29 Nov 2026
https://download.elster.de/download/eric/eric_45/ERiC-45.2.6.0-Darwin-universal.jar  836 MB
https://download.elster.de/download/eric/eric_45/ERiC-45.2.6.0-Windows-x86_64.jar    532 MB
```

```
<package>/<platform>/
  lib/                libericapi, libotto, libericxerces, libeSigner, …   (Windows: dll\)
  lib/plugins/        libcommonData (always needed), libcheck<datenartVersion>
  include/            ericapi.h, eric_types.h, eric_fehlercodes.h, otto.h
  bin/ericSystemCheck
```

Only the base libraries, `commonData` and the needed `check…` plugins have to stay on disk. Plugins of versions 43 and 44 cannot be mixed.

### 3.4 Release cycle

- May: technical release. Mid-November: main release with the new year. April: the minimum version goes up; older versions are rejected with `610001851`.
- The first November build can be a BETA that only sends with a Testmerker (`610001020`). 45.1 was such a build, 45.2.6.0 is released for real filings. [2]
- Show the installed version and warn from February on if it is older than the November release.

## 4. C API

Single-thread API; every function takes no instance. The `EricMt…` functions are the same with an instance as first argument; never mix the two. All strings are NUL-terminated UTF-8, except **paths**: file system encoding on Linux, *decomposed* UTF-8 (NFD) on macOS (`path.normalize("NFD")`), ANSI code page on Windows. All functions return `int` (0 = OK) unless noted. [O]

```c
int   EricInitialisiere(const char* pluginPfad /* NULL = directory of ericapi */, const char* logPfad /* NULL = temp dir */);
int   EricBeende(void);

EricRueckgabepufferHandle EricRueckgabepufferErzeugen(void);         /* pointer, NULL on error */
const char* EricRueckgabepufferInhalt(EricRueckgabepufferHandle);    /* valid until the buffer is reused or freed */
uint32_t    EricRueckgabepufferLaenge(EricRueckgabepufferHandle);
int         EricRueckgabepufferFreigeben(EricRueckgabepufferHandle);

int EricBearbeiteVorgang(const char* datenpuffer, const char* datenartVersion, uint32_t bearbeitungsFlags,
        const eric_druck_parameter_t* druck, const eric_verschluesselungs_parameter_t* krypto,
        EricRueckgabepufferHandle rueckgabeXml, EricRueckgabepufferHandle serverantwortXml);
int EricCheckXML(const char* xml, const char* datenartVersion, EricRueckgabepufferHandle fehler);  /* schema only */
int EricHoleFehlerText(int code, EricRueckgabepufferHandle);
int EricGetErrormessagesFromXMLAnswer(const char* serverXml, EricRueckgabepufferHandle ticket,
        EricRueckgabepufferHandle rcTH, EricRueckgabepufferHandle textTH, EricRueckgabepufferHandle ndhXml);

int EricGetHandleToCertificate(uint32_t* hToken, uint32_t* pinSupport /* may be NULL */, const char* pfxPath);
int EricCloseHandleToCertificate(uint32_t hToken);
int EricHoleZertifikatEigenschaften(uint32_t hToken, const char* pin, EricRueckgabepufferHandle);

int EricEinstellungSetzen(const char* name, const char* wert);
int EricVersion(EricRueckgabepufferHandle);          /* XML with the version of every library */
int EricSystemCheck(void);
int EricCreateTH(const char* xml, const char* verfahren, const char* datenart, const char* vorgang, const char* testmerker,
        const char* herstellerId, const char* datenLieferant, const char* versionClient, const char* publicKey, EricRueckgabepufferHandle);
int EricMakeElsterStnr(const char* bescheidStnr, const char* landesnr, const char* bufa, EricRueckgabepufferHandle);
int EricPruefeSteuernummer(const char*);   int EricPruefeIdentifikationsMerkmal(const char*);   int EricPruefeWIdNr(const char*);
int EricHoleFinanzaemter(const char* landNr, EricRueckgabepufferHandle);   int EricHoleTestfinanzaemter(EricRueckgabepufferHandle);
int EricDekodiereDaten(uint32_t hToken, const char* pin, const char* base64, EricRueckgabepufferHandle);
```

**Version trap:** up to ERiC 43, `EricBearbeiteVorgang` had one more argument, `uint32_t* transferHandle`, between `krypto` and `rueckgabeXml`. From 44 on it is gone. [2, the seven-argument form is O] Read the major version with `EricVersion` and refuse anything below 44.

### 4.1 Structs (64-bit, natural alignment)

| `eric_druck_parameter_t`, 48 bytes | offset | value |
|---|---|---|
| `uint32_t version` | 0 | **4** |
| `uint32_t vorschau` | 4 | 1 = preview watermark, 0 = real protocol |
| `uint32_t duplexDruck` | 8 | 0 |
| `const char* pdfName` | 16 | target path |
| `const char* fussText` | 24 | NULL or at most 29 characters |
| `int (*pdfCallback)(const char* id, const uint8_t* pdf, uint32_t size, void* user)` | 32 | NULL |
| `void* pdfCallbackBenutzerdaten` | 40 | NULL |

| `eric_verschluesselungs_parameter_t`, 16 bytes | offset | value |
|---|---|---|
| `uint32_t version` | 0 | **3** |
| `uint32_t zertifikatHandle` | 4 | from `EricGetHandleToCertificate` |
| `const char* pin` | 8 | PIN of the certificate |

Offsets follow from the field order in the documentation; checked with a C compiler [T], not against the real header. A wrong `version` gives `610001226`.

### 4.2 Flags

| Flag | Value |
|---|---|
| `ERIC_VALIDIERE` | 2 |
| `ERIC_SENDE` | 4 |
| `ERIC_DRUCKE` | 32 |
| `ERIC_PRUEFE_HINWEISE` | 128 |
| `ERIC_VALIDIERE_OHNE_FREIGABEDATUM` | 256 (not together with 2 or 4) |

| Purpose | Flags | print struct | crypto struct |
|---|---|---|---|
| Check | 2, or 2+128 with hints | NULL | NULL |
| Check with preview PDF | 2+32 | `vorschau` = 1 | NULL |
| Send | 2+4 | NULL | required |
| Send with protocol PDF | 2+4+32 | `vorschau` = 0 | required |

A superfluous crypto struct is an error. Sending always validates first. With hints, code `610001003` means "valid, but there are hints".

### 4.3 Settings (`EricEinstellungSetzen`, after init)

`transfer.connect_timeout` (30 s), `transfer.response_timeout` (0 = endless; **set it**, e.g. 90), `validieren.fehler_max` (20), `log.detailed` (nein), `basis.test_id_erlaubt` (nein; `ja` for test IdNr), `http.proxy_host`, `http.proxy_port`, `http.proxy_username`, `http.proxy_password`, `http.proxy_auth`. Outgoing: `datenannahme.elster.de:443`, for downloads `objektspeicher.elster.de:443`.

### 4.4 Results

`rueckgabeXml`, namespace `http://www.elster.de/EricXML/1.2/EricBearbeiteVorgang`:

```
EricBearbeiteVorgang
├─ Erfolg { Telenummer*, Ordnungsbegriff* }
├─ FehlerRegelpruefung*  { Nutzdatenticket, Feldidentifikator?, Mehrfachzeilenindex?, VordruckZeilennummer?, …, RegelName?, FachlicheFehlerId?, Text? }
└─ Hinweis*              { same, with FachlicheHinweisId? }
```

`Feldidentifikator` is the field name (`Kz83`, `E3009801`): map it to the input field. `serverantwortXml` is the envelope with `TransferHeader/TransferTicket`, `TransferHeader/RC/Rueckgabe/{Code,Text}` and one `RC` per NutzdatenHeader. **Store both XMLs, the transfer ticket, the sent XML and the protocol PDF** as proof of filing.

| Code | Name | Reaction |
|---|---|---|
| 0 | `ERIC_OK` | filed (when sent) |
| 610001002 | `ERIC_GLOBAL_PRUEF_FEHLER` | show `FehlerRegelpruefung` |
| 610001003 | `ERIC_GLOBAL_HINWEISE` | show hints |
| 610001016 | `ERIC_GLOBAL_HERSTELLER_ID_NICHT_ERLAUBT` | check the ID |
| 610001020 | `ERIC_GLOBAL_NO_VERSAND_IN_BETA_VERSION` | BETA: Testmerker only |
| 610001028 | `ERIC_GLOBAL_NUR_PORTALZERTIFIKAT_ERLAUBT` | wrong certificate type |
| 610001034–036 | `ERIC_GLOBAL_STEUERNUMMER_…` | tax number |
| 610001042 / 610001228 | `…DATENARTVERSION_UNBEKANNT` / `…PLUGININITIALISIERUNG` | plugin missing, ERiC too old |
| 610001044 | `ERIC_GLOBAL_DATENARTVERSION_XML_INKONSISTENT` | argument does not match the XML |
| 610001045 | `ERIC_GLOBAL_COMMONDATA_NICHT_VERFUEGBAR` | wrong plugin path |
| 610001081–083 | `…NICHT_INITIALISIERT`, `…MEHRFACHE_INITIALISIERUNG`, `…FEHLER_INITIALISIERUNG` | life cycle error |
| 610001218 / 610001226 | `…UNGUELTIGE_FLAG_KOMBINATION` / `…UNGUELTIGE_PARAMETER_VERSION` | adapter bug |
| 610001851 | `ERIC_GLOBAL_UPDATE_NECESSARY` | update ERiC |
| 610101278 / 279 / 283 | `ERIC_TRANSFER_ERR_CONNECTSERVER` / `NORESPONSE` / `TIMEOUT` | network |
| 610101210 / 292 | `ERIC_TRANSFER_ERR_XML_THEADER` / `XML_NHEADER` | rejected by the server, read the server XML |
| 610201105 / 106 / 107 | `ERIC_CRYPT_E_PSE_PATH` / `PIN_WRONG` / `PIN_LOCKED` | certificate or PIN |
| 610301006 / 200 | `ERIC_IO_PARSE_FEHLER` / `ERIC_IO_READER_SCHEMA_VALIDIERUNGSFEHLER` | XML broken / does not match the schema |
| 610301202 | `ERIC_IO_TESTHERSTELLERID_GESPERRT` | own HerstellerID needed, even for tests |

After `NORESPONSE` or `TIMEOUT` **the filing may have arrived**. Do not retry automatically: mark it "unclear" and let the user check in Mein ELSTER.

## 5. Bun FFI adapter

1. **Run ERiC in a child process**, one per job. A crash in native code then never takes the server down, and slow calls do not block it. ERiC also cannot be unloaded cleanly on macOS.
2. **`RTLD_GLOBAL` is mandatory** (ERiC handbook 4.2.2, 4.2.3), otherwise ERiC can crash or fail to print. Bun 1.5.0 on Linux loads libraries *without* it; on macOS symbols are global by default. Loading the file once by hand with `dlopen(path, RTLD_NOW | RTLD_GLOBAL)` fixes it. [T: Bun 1.5.0, macOS arm64 and Linux container]
3. Use absolute paths. Do not set `LD_LIBRARY_PATH` or `DYLD_LIBRARY_PATH`.
4. Keep every `Buffer` whose pointer is inside a struct referenced until the call returns.
5. Never log the PIN; pass it to the child over stdin or IPC, not as an argument.

This sketch runs against a mock library with the same signatures [T]; it has **not** been run against the real ERiC.

```ts
import { CString, dlopen, FFIType as T, ptr } from "bun:ffi";
import { join } from "node:path";
const mac = process.platform === "darwin";
const ext = mac ? "dylib" : "so";
const cstr = (s: string) => Buffer.from(s + "\0", "utf8");

export function loadEric(libDir: string) {
  const file = join(libDir, `libericapi.${ext}`);
  // ERiC needs global symbols. On Linux Bun's own dlopen does not provide them, so load it once by hand first.
  const libc = dlopen(mac ? "libSystem.B.dylib" : "libc.so.6", {
    dlopen: { args: [T.cstring, T.i32], returns: T.ptr },
  });
  const RTLD_NOW_GLOBAL = mac ? 0x2 | 0x8 : 0x2 | 0x100;
  if (!libc.symbols.dlopen(cstr(file), RTLD_NOW_GLOBAL)) throw new Error(`Cannot load ${file}`);
  return dlopen(file, {
    EricInitialisiere: { args: [T.ptr, T.ptr], returns: T.i32 },
    EricBeende: { args: [], returns: T.i32 },
    EricRueckgabepufferErzeugen: { args: [], returns: T.ptr },
    EricRueckgabepufferInhalt: { args: [T.ptr], returns: T.ptr },
    EricRueckgabepufferLaenge: { args: [T.ptr], returns: T.u32 },
    EricRueckgabepufferFreigeben: { args: [T.ptr], returns: T.i32 },
    EricHoleFehlerText: { args: [T.i32, T.ptr], returns: T.i32 },
    EricGetHandleToCertificate: { args: [T.ptr, T.ptr, T.ptr], returns: T.i32 },
    EricCloseHandleToCertificate: { args: [T.u32], returns: T.i32 },
    EricBearbeiteVorgang: { args: [T.ptr, T.ptr, T.u32, T.ptr, T.ptr, T.ptr, T.ptr], returns: T.i32 },
  }).symbols;
}
type Eric = ReturnType<typeof loadEric>;

const VALIDATE = 2, SEND = 4, PRINT = 32;

function read(eric: Eric, buf: any): string {
  const len = eric.EricRueckgabepufferLaenge(buf);
  return len ? new CString(eric.EricRueckgabepufferInhalt(buf)!, 0, len).toString() : "";
}
function withBuffer<R>(eric: Eric, fn: (buf: any) => R): R {
  const buf = eric.EricRueckgabepufferErzeugen();
  try { return fn(buf); } finally { eric.EricRueckgabepufferFreigeben(buf); }
}
export const errorText = (eric: Eric, code: number) =>
  withBuffer(eric, (b) => (eric.EricHoleFehlerText(code, b), read(eric, b)));

export function runEric(eric: Eric, o: { xml: string; type: string; pfx?: string; pin?: string; pdf?: string }) {
  const keep: Buffer[] = []; // keeps memory alive while C holds pointers to it
  const c = (s: string) => { const b = cstr(s); keep.push(b); return b; };
  let flags = VALIDATE;
  let print: Buffer | null = null, crypt: Buffer | null = null;
  const handle = new Uint32Array(1);
  if (o.pfx) {
    const rc = eric.EricGetHandleToCertificate(ptr(handle), null, ptr(c(o.pfx)));
    if (rc) throw new Error(errorText(eric, rc));
    flags |= SEND;
    crypt = Buffer.alloc(16);
    crypt.writeUInt32LE(3, 0); // struct version
    crypt.writeUInt32LE(handle[0]!, 4);
    crypt.writeBigUInt64LE(BigInt(ptr(c(o.pin ?? ""))), 8);
  }
  if (o.pdf) {
    flags |= PRINT;
    print = Buffer.alloc(48);
    print.writeUInt32LE(4, 0); // struct version
    print.writeUInt32LE(o.pfx ? 0 : 1, 4); // preview watermark when not sending
    print.writeBigUInt64LE(BigInt(ptr(c(o.pdf))), 16);
  }
  try {
    return withBuffer(eric, (result) => withBuffer(eric, (server) => {
      const code = eric.EricBearbeiteVorgang(ptr(c(o.xml)), ptr(c(o.type)), flags,
        print && ptr(print), crypt && ptr(crypt), result, server);
      return { code, message: errorText(eric, code), resultXml: read(eric, result), serverXml: read(eric, server) };
    }));
  } finally {
    if (handle[0]) eric.EricCloseHandleToCertificate(handle[0]);
    keep.length = 0;
  }
}
```

Init with `EricInitialisiere(<lib directory>, <log directory>)`; plugins are searched recursively below the first path. Finish with `EricBeende()`.

## 6. Testing

- **Testmerker** `700000004`: deleted on arrival at the ELSTER server; for UStVA, LStA, USt, ZM, EÜR, ESt, KSt, GewSt, E-Bilanz. `700000001`: deleted in the state computing centre; used for the mailbox and ELStAM. Others: `230000001` account query, `220000000`/`220002000` LStB, `370000001` VaSt. A Testmerker in a real filing means it was **never filed**; keep tests and real filings visibly apart. PDF pages carry a test mark.
- **Tax office for tests** `9198` with the 23 published tax numbers in `steuernummer.json` (`tests`), e.g. `9198011310010`. Test offices of all states: `finanzaemter.json`, `testOffices`.
- Test IdNr start with `0` and need `basis.test_id_erlaubt` = `ja`.
- A test certificate can be created in the test mode of Mein ELSTER; a real one works with a Testmerker too.
- Acceptance run per tax type: check only → check with preview PDF → send with Testmerker → compare ticket and PDF → then release for real filings.

Without ERiC the user can still work: show the values in form order for typing into Mein ELSTER, and offer the ZM as CSV.

## 7. Open points

| Point | What to do |
|---|---|
| Schemas UStVA 2027 and LStA 2027 not read by us | Read them in the ERiC 45.2 documentation after registering; run `EricCheckXML` |
| LStA 2027: place of the less common Kennzahlen | same; until then support 42, 48, 49, 61–63, 83, 86 only |
| ZMDO in ERiC 45: still version 000005? | Check `Datenartversionmatrix.ods`; the BZSt bulk format is already at 000008 |
| FEIN (partnerships) not analysed | Separate research |
| Struct layout only from the documentation | Compare with `include/eric_types.h` |
| Licence for an open source product run by many operators | Ask the Landesamt für Steuern |

## 8. Projects looked at

| Project | Licence | Useful for |
|---|---|---|
| [Speicherstadt/haben](https://github.com/Speicherstadt/haben) | AGPL-3.0-only | TypeScript, ERiC 43–45 in a worker process (koffi), 2027 formats |
| [stesie/geierlein](https://github.com/stesie/geierlein) | AGPL-3.0-or-later | UStVA XML; predates ERiC-only transmission |
| [GalieJJ/accounti](https://github.com/GalieJJ/accounti) | MIT | Python ctypes binding |
| [unikinCK/OpenBuchhaltung](https://github.com/unikinCK/OpenBuchhaltung) | Apache-2.0 | ERiC in its own container |
| [digitalservicebund/erica](https://github.com/digitalservicebund/erica) | MIT | ERiC behind an HTTP service |
