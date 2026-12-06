# CONTEXT – Mampf!

## Zweck
Familienrezepte-Web-App. Gehostet auf GitHub Pages (`hyper472.github.io/Mampf/`),
Backend Firebase (Firestore + Storage). Kein Login — Zugriff nur über Kenntnis
des Links, bewusst wie bei Tanklog: kein echter Schutz vor Fremdzugriff, aber
auch kein offenes Internet-Angebot.

---

## Zementstand
**v1.6.0, zementiert am 06.12.2026** (Leer-Commit „Zement: v1.6.0 …“). Enthält auch die nicht
einzeln zementierte v1.5.4 (neue Zutatenzeile bleibt leer, iOS) sowie Hinweis bei gleichzeitigem
Bearbeiten und Esc im Suchfeld. Getestet in der Testkopie (Desktop-Browser, iOS-Simulator) und
live von HB.
Davor zementiert: v1.5.3 (01.12.2026, 836dcf6: Pakete der Cloud Functions, Backup-Zeitlimit;
Nachkontrolle des ersten automatischen Backup-Laufs am 07.12.2026 offen; Versand der Alarm-Mail
nie live getestet), v1.5.1 (b0d5969, enthält v1.4.0 und v1.5.0), v1.3.0 (358c239).

---

## Technischer Aufbau
Vanilla HTML/CSS/JS, kein Build-Schritt, kein Node/npm im Frontend. Firebase-
Modular-SDK v12 wird direkt per CDN-Import eingebunden.

### Firebase-Projekt
| | |
|---|---|
| Projekt-ID | `mampf-298af` |
| Plan | Blaze |
| Firestore-Standort | `eur3` (Europa) |
| Firestore-Collection | `rezepte` |
| Storage-Ordner | `fotos/`, `backups/[Datum]/` |

### GitHub
| | |
|---|---|
| Repo | `hyper472/Mampf` (public) |
| Hosting | GitHub Pages, Branch `main`, Root |

---

## Datenmodell (Firestore-Dokument in `rezepte`)
| Feld | Typ | Pflicht |
|---|---|---|
| Titel | String | ja |
| Autor | String | nein |
| Kategorie | String (Vorspeise/Hauptgericht/Dessert/Backen/Getränk/Beilage/Sonstiges) | nein |
| Portionen | Number | nein |
| Zubereitungszeit | Number (Minuten) | nein |
| Schwierigkeit | String (einfach/mittel/anspruchsvoll) | nein |
| Zutaten | Array von {Menge, Einheit, Name} | ja |
| Zubereitung | String (mehrzeilig) | ja |
| Foto | String (Storage-Download-URL) | nein |
| Tags | Array of String | nein |
| Quelle | String | nein |
| Notizen | String | nein |
| ErstelltAm | Timestamp (serverseitig) | automatisch |

Kategorie/Schwierigkeit/Tags werden nur gesetzt, wenn die Quelle sie explizit
hergibt — nicht geraten (gilt auch für den KI-Import, siehe unten).

---

## Security Rules
Firestore und Storage sind **bewusst offen**:
```
allow read, write: if true;
```
Kein Auth, keine Validierungsschicht — identisches Vertrauensmodell wie Tanklog.
Die Firebase-Web-Config in `firebase-config.js` ist kein Geheimnis (liegt ohnehin
öffentlich im ausgelieferten Client-JS), Schutz besteht nur durch Kenntnis des
Links.

**HTML-Escaping (seit Sicherheitsfix):** Da Firestore-Schreibzugriff offen ist, könnte
jeder Betrachter beliebigen Inhalt in ein Rezeptfeld schreiben. `app.js` escaped daher
alle Firestore-Feldwerte (`escapeHtml()`) vor dem Einsetzen per `innerHTML` — Titel,
Kategorie, Schwierigkeit, Zutaten, Zubereitung, Tags, Quelle, Notizen, Foto-URL. Bei
neuen Stellen, die Rezeptdaten rendern, immer `escapeHtml()` verwenden statt direktem
Template-String-Einsatz.

---

## Funktionen (Überblick)

### Frontend
| Datei | Zweck |
|---|---|
| `index.html` | HTML-Grundgerüst, Formular, Kachelansicht |
| `style.css` | Layout |
| `portionen.js` | Zutatenmengen auf andere Portionenzahl umrechnen (reine Logik) |
| `firebase-config.js` | Firebase-Projektkonfiguration |
| `app.js` | Firebase-Init, CRUD, Foto-Upload, Import/Restore-Ausführung (Firestore-Schreibzugriff) |
| `filter.js` | Such-/Filterlogik |
| `export.js` | docx-Export (Kopf mit Foto als unsichtbare Tabelle, Verdana 14pt) |
| `backup-manual.js` | Manueller Backup-Button, erzeugt `.mampf`-Dateien |
| `import.js` | KI-gestützter PDF-Import (ruft Cloud Function auf) |
| `datenimport.js` | `.mampf`-Restore/Massenimport: Parsen, Validieren, Dubletten-/Konflikt-Planung (kein Firebase-Zugriff, reine Logik) |
| `bildwerkzeuge.js` | Gemeinsame Foto-Verkleinerung (Canvas, 640×480-Bounding-Box, JPEG q0.8) für Upload und `.mampf`-Export |

### Cloud Functions (`functions/`)
| Function | Typ | Zweck |
|---|---|---|
| `woechentlichesBackup` | Scheduled (Mo. 3 Uhr, Europe/Berlin) | Sichert Firestore-Daten + Fotos nach `backups/[Datum]/` |
| `backupJetztAusloesen` | HTTP (unauthentifiziert) | Manueller Trigger zum Testen des Backups |
| `importRezeptAusPdf` | HTTP (Token-geschützt) | Schickt PDF an Claude (Tool-Use), liefert strukturierte Rezeptdaten |

**Backup-Zeitlimit (seit v1.5.3, 01.12.2026):** Beide Backup-Functions haben 540 Sekunden
(`BACKUP_ZEITLIMIT_SEKUNDEN`). Mit dem Standard von 60 Sekunden brach die Anfrage bei 31
Fotos ab (30.11. rund 144 s, 01.12. rund 78 s). `rezepte.json` wird seitdem **vor** den
Fotos gespeichert. Die Fotos werden nacheinander geholt: Beim langsamsten gemessenen Tempo
reicht das Limit grob für 115 Fotos, danach parallelisieren. `firebase deploy` übernimmt
das Limit als Wartezeit des Zeitplan-Auftrags (180–1800 s). Nur die Backups
veröffentlichen: `firebase deploy --only functions:woechentlichesBackup,functions:backupJetztAusloesen`.

**Secrets** (Google Secret Manager, via `firebase functions:secrets:set`):
- `ANTHROPIC_API_KEY` — Anthropic-API-Key für den PDF-Import. Firebase-Secrets verschwinden
  nicht von selbst — wenn der Import mit 401 fehlschlägt, ist der Key bei Anthropic
  ungültig/gelöscht worden, nicht das Firebase-Secret kaputt. Keys bei der Erstellung
  IMMER sprechend benennen (z.B. "Mampf PDF-Import"), sonst werden sie bei
  Aufräumaktionen in der Anthropic-Console versehentlich als "alter, unbenutzter Key"
  gelöscht (ist schon einmal passiert).
- `MAMPF_IMPORT_TOKEN` — Token gegen automatisierten Bot-Missbrauch der Import-Function (kein Schutz gegen gezielte Zugriffe, das Token steht im Client-JS — siehe unten)
- `GMAIL_APP_PASSWORT` — Google-App-Passwort für `hyper472@gmail.com` (2FA-Konto),
  ausschließlich für den Alarm-Mail-Versand bei ungültigem Anthropic-Key (siehe unten)

### iPhone-Menü und Notizen (seit 28.11.2026, v1.3.0)
- **Aufklappmenü nur auf dem iPhone:** Sichtbar bleiben Titel, Suche und `☰ Menü`.
  Filter, Aktualisieren und alle Aktionen sind eingeklappt (CSS-Klasse `menue-inhalt`,
  geöffnet über `.kopfleiste.menue-offen`). Media-Query: `pointer: coarse` **und**
  (Breite bis 600px oder Höhe bis 500px). Mac und iPad (ab 744px Breite) bleiben
  unverändert. Ausnahme: sehr schmale Split-View auf dem iPad zeigt auch das Menü.
- `☰ Menü (n)` zählt die aktiven eingeklappten Filter (die Suche zählt nicht mit).
- Das Menü schließt nach Aktionen. PDF-Import, Word-Export und Backup schließen erst
  nach Abschluss, weil der Knopf selbst der Fortschrittsanzeiger ist.
- **Notizen** sind am Bildschirm und im Word-Export ein eigener Abschnitt mit
  Überschrift (wie Zutaten/Zubereitung), Zeilenumbrüche bleiben erhalten.
- **Detailansicht** bei Breite bis 600px: die vier Knöpfe stehen im 2×2-Raster.

**Formular auf schmalen Bildschirmen (bis 600px):** je Zutat zwei Zeilen (Menge,
Einheit, ✕ / Name). Auf Touch-Geräten haben Eingabefelder 16px Schrift, sonst zoomt
iOS beim Antippen.

**Versionsanzeige:** steht fest in `index.html` (`<span class="version">`) neben dem
Namen und ist **bei jeder neuen Version von Hand mitzuziehen**.

### Portionen umrechnen (v1.4.0)
`portionen.js` (reine Logik) für Detailansicht und Word-Einzelexport. **Nur Anzeige,
nie gespeichert** (Entscheidung HB): `skaliereRezept` liefert eine Kopie;
"Bearbeiten", Backup, Mehrfachexport und gespeicherte Daten bleiben beim Original.
- Steller nur, wenn Portionen **und** Zutaten vorhanden sind; ganze Schritte ab 1,
  "Original: n" setzt zurück, erneutes Öffnen beginnt immer beim Original.
- Der Word-Einzelexport folgt der Anzeige, mit "(umgerechnet von n)" und Hinweis.
- Umgerechnet werden Zahl, Komma, Tausenderpunkt, Bruch, Bereich und Vorsätze
  (ca., je, ...). Ab 10 ganze Zahlen, darunter Brüche (max. 3 % Abweichung), sonst
  Kommazahl; nie 0.
- Nicht verstandene Mengen mit Zahl oder Zahlwort bleiben stehen und werden mit
  "(nicht umgerechnet)" markiert, auch "eine Handvoll" im Einheitenfeld bei leerer
  Menge. Zahlen in Zutatennamen/Zubereitung bleiben (Hinweistext), Einheiten ebenso.

### docx-Export (Layout seit v1.5.0 nach HBs Vorlage aus TextMaker)
Library `docx` (dolanmiu/docx, v8) per CDN. Dokumentstandard: Verdana 14pt, A4,
20mm Rand.
- Kopf: Titel zentriert und fett (Heading 1), Leerzeile in Titelgröße, **jede Angabe
  in eigener Zeile** (kursiv, fehlende entfallen), Leerzeile, dann Zutaten.
- Mit Foto steckt der Kopf in einer **rahmenlosen Tabelle** (links Titel/Angaben,
  rechts oben das Foto, ≤ 265px). Grund (Entscheidung HB, 29.11.2026): Zutaten
  beginnen immer unterhalb des Fotos. Das frühere schwebende Bild leistete das bei
  wenigen Angaben nicht. Nachteil: Foto in TextMaker nicht mehr frei verschiebbar.
- Ohne Foto/ohne Bild: keine Tabelle, Titel über die ganze Seitenbreite zentriert.
- **Jedes Rezept ist ein eigener Abschnitt** (= neue Seite). `pageBreakBefore` wirkt
  in Word innerhalb von Tabellen nicht.
- **Mit/ohne Bild:** Abfrage in `app.js` (`frageBildWahl`), beim Mehrfachexport einmal
  für alle; entfällt, wenn kein Rezept der Auswahl ein Foto hat.
- Die **macOS-Vorschau (Quick Look) ignoriert Tabellenbreiten**: Bei kurzem Titel und
  wenigen Angaben rückt das Foto dort nach links. Maßstab ist TextMaker/Word.
- **Seit v1.5.1:** Zubereitung und Notizen werden zeilengenau übernommen, Leerzeilen
  inklusive (`bildeFreitextAbsaetze`); gekappt wird nur am Anfang und Ende. Vorher
  warf der Export alle Leerzeilen weg. Ohne Tags bekommt „Quelle:“ Abstand davor.

### PDF-Import (KI-gestützt) – seit v1.4.0 auch Foto-Import
Ein Button "Rezept importieren" (`accept="application/pdf,image/*"`; am iPhone bietet
das Auswahlfeld damit auch Fotomediathek und Kamera an) → `import.js` unterscheidet
PDF und Bild → die Function `importRezeptAusPdf` (Name aus der reinen PDF-Zeit,
URL bewusst unverändert) bekommt `pdfBase64` **oder** `bildBase64` → Claude
(Tool-Use, erzwungenes Schema) liefert strukturierte Felder → Formular wird damit
**vorbefüllt, nicht automatisch gespeichert** → manuelle Kontrolle vor dem Speichern.

- **Ein Foto pro Rezept** (Entscheidung HB, 28.11.2026). Es wird im Browser auf max.
  2000px lange Kante als JPEG neu kodiert (entfernt EXIF/GPS), nicht gespeichert und
  nicht als Rezeptfoto übernommen. Limit in der Function: 5 MB.
- Unsicher Lesbares markiert das Modell mit `[unleserlich]`. Auch ohne Markierung
  können Zahlen falsch gelesen sein, besonders bei Handschrift.
- Weil das Tool erzwungen ist, gilt: Ohne lesbaren Rezepttext bleiben die Felder leer;
  sind Zutaten **und** Zubereitung leer, antwortet die Function mit 422
  "Kein lesbares Rezept erkannt."
- Nur diese Function veröffentlichen: `firebase deploy --only functions:importRezeptAusPdf`
  (vorher `npm ci` in `functions/`). Ein Deploy wirkt sofort live.
- **Paketstand seit v1.5.2 (01.12.2026):** nur `package-lock.json` aktualisiert, mit
  `npm audit fix --package-lock-only --before=2026-11-17` (nur gut zwei Wochen alte
  Versionen). `@google-cloud/storage` jetzt 8, `@google-cloud/firestore` 9; beide nutzt
  das Backup. Offen bleibt die `qs`-Meldung (zählt auch bei `express`): `express` 4 gibt
  die ältere Version vor, nicht erzwingen. Alle drei Functions gemeinsam veröffentlichen:
  `firebase deploy --only functions`.

Absicherung der Function über ein einfaches Token (`X-Mampf-Token`-Header),
das im Client-Code steht und daher öffentlich sichtbar ist — bewusste
Entscheidung, schützt nur vor automatisiertem Bot-Scanning offener
Cloud-Function-URLs, nicht vor gezielten Zugriffen. Ergänzend sollte in der
Anthropic-Console ein monatliches Ausgaben-Limit gesetzt sein (Kostendeckel).

**Mail-Alarm bei ungültigem Key:** Schlägt der Anthropic-Aufruf mit HTTP 401 fehl
(`fehler.status === 401`, per Anthropic-SDK-Fehlerklasse `AuthenticationError`),
verschickt die Function automatisch eine Warn-Mail (nodemailer, Gmail-SMTP, Secret
`GMAIL_APP_PASSWORT`) von `hyper472@gmail.com` an `h.berg@mac.com`. Andere Fehler
(kaputtes PDF, Timeout etc.) lösen bewusst keine Mail aus, um Spam zu vermeiden. Kein
Throttling bei wiederholten 401 in kurzer Zeit (bewusst einfach gehalten, für
Familien-Traffic irrelevant) — bei Bedarf nachrüstbar.

**Einzelrezept-Export:** Neben dem Toolbar-Export (gefilterte Auswahl) gibt es im
Detail-Dialog einen eigenen Button "Als Word exportieren", der nur das gerade
angezeigte Rezept exportiert (mit den angezeigten Portionen). Der
Dateiname übernimmt bei Einzelexport den Rezepttitel (dateisystem-ungültige Zeichen
entfernt), beim Mehrfachexport bleibt es beim generischen "Mampf-Rezepte-<Datum>".

**Nach dem Speichern** (seit v1.5.0) öffnet sich die Rezeptansicht mit "✓ Gespeichert"
(zum direkten Export). Abbrechen/Esc beim Bearbeiten führt zurück zum Rezept. Schlägt
nur das Neuladen nach dem Speichern fehl, schließt das Formular trotzdem, damit nichts
doppelt angelegt wird.

**Testen ohne Live-Daten:** Kopie mit `<script type="importmap">`, das die drei
Firebase-URLs auf eine Attrappe im Arbeitsspeicher umlenkt; der App-Code bleibt
unverändert. **Vor jeder Umsetzung gehört ein Datenbank-Backup in den Plan.**

**Zutatenfelder brauchen eindeutige `name`-Attribute (seit v1.5.4):** Ohne `name` setzte
iOS-Safari (iOS 27 im Simulator) in eine neu angelegte Zutatenzeile sofort die Eingaben der
Zeile davor ein, obwohl der Code leere Werte setzt. `autocomplete="off"` allein half nicht,
eindeutige Namen (`zutat-menge-<Nr>` usw., Zähler in `addZutatZeile`) schon. Ausgelesen wird
weiter über die Klassen, die Namen haben sonst keine Funktion. Gilt für jede künftig
dynamisch erzeugte Eingabezeile.

**Hinweis bei gleichzeitigem Bearbeiten (seit v1.6.0):** Klick auf "Bearbeiten" fragt die
Sammlung `bearbeitung` ab (Dokument-id = Rezept-id; Felder `sitzung` = zufällige Kennung je
Browser-Tab aus `sessionStorage`, `seit` = Server-Zeitstempel). Ist dort eine Markierung eines
anderen Tabs, die jünger als 15 Minuten ist, erscheint das Fenster "Finger weg! Da wurstelt
gerade wer anders dran rum." mit "Abbrechen" und "Trotzdem bearbeiten". Sonst setzt die App
die eigene Markierung; Speichern, Abbrechen und Esc entfernen sie (nur die eigene). Bewusst
einfach: kein Auffrischen im Takt, keine Transaktion, kein Hinweis in der Rezeptansicht, keine
Prüfung beim Speichern; nach einem Absturz bleibt die Markierung bis zu 15 Minuten stehen.
Fehler oder mehr als 3 Sekunden Wartezeit bei der Abfrage: kein Hinweis, Bearbeiten geht
trotzdem. Neue und importierte Rezepte (ohne id) haben nie eine Markierung. Backups und Exporte
lesen nur `rezepte`, die Sammlung `bearbeitung` bleibt außen vor.

**Esc im Suchfeld (seit v1.6.0):** leert das Feld wie das ✕ (andere Filter bleiben bestehen).

**Zutaten umsortieren:** Ziehgriff (`.zutat-griff`) pro Zutatenzeile, Umsortieren per
Pointer Events (nicht natives HTML5-Drag-and-Drop, das funktioniert auf iOS/Mobile-
Safari nicht). Bewegungs-/Loslassen-Listener hängen an `document`, nicht am Griff
selbst — der Griff wandert während des Ziehens per `insertBefore` durchs DOM, das
bricht `setPointerCapture` an einem bewegten Element in manchen Browsern ab. Beim
Speichern wird die Reihenfolge automatisch aus der DOM-Reihenfolge übernommen
(`sammleZutatenAusFormular()` liest ohnehin `querySelectorAll` in DOM-Order).

### Backup, Restore und Massenimport — das `.mampf`-Format
Eigenes, an Dwights `.dwight`-Format angelehntes JSON-Format (Endung `.mampf`,
eine einzige Datei, Fotos als Base64 eingebettet statt ZIP+Bilddateien):
```json
{
  "format": "mampf",
  "schema_version": 1,
  "exported_at": "2026-09-09T21:00:00.000Z",
  "rezepte": [
    {
      "id": "firestoreDocId",
      "Titel": "...", "...": "... (alle Datenmodell-Felder oben)",
      "ErstelltAm": { "seconds": 123, "nanoseconds": 456 },
      "Foto": "https://... (Original-URL, informativ)",
      "FotoBase64": "data:image/jpeg;base64,...", "FotoDateiname": "abc123.jpg"
    }
  ]
}
```
`id`/`ErstelltAm`/`FotoBase64` sind optional. **Ihr Vorhandensein entscheidet pro
Rezept automatisch den Modus** — kein separater Umschalter, ein Button für Restore
und Massenimport (`btn-mampf-import`):
- **Hat der Eintrag eine `id`** (= eigenes Backup, Restore-Fall): `setDoc` auf genau
  diese id, `ErstelltAm` aus der Datei übernommen (Rundtrip-Kriterium: zweites
  Backup nach einem Restore ist inhaltlich identisch zum ersten, mit Ausnahme des
  Felds `Foto` — dessen URL/Token ändert sich bei jedem Storage-Upload zwangsläufig).
  Existiert die id schon in der Ziel-Collection, wird das Dokument **überschrieben**
  (Idempotenz bei mehrfachem Restore) — die Vorschau markiert das deutlich als
  "ÜBERSCHREIBEN" statt es leise zu tun.
- **Fehlt die `id`** (= fremdes/handgeschriebenes JSON, Massenimport-Fall): `addDoc`
  mit neuer id, `ErstelltAm` frisch per `serverTimestamp()`. Titel-Kollisionen werden
  nie übersprungen/ersetzt, sondern wie bei Dwights `.dwight`-Import durchnummeriert
  ("Titel (2)", "Titel (3)").

**Ablauf:** Datei wählen → `datenimport.js` liest und validiert jeden Datensatz
einzeln (Pflichtfelder, Typen, Kategorie/Schwierigkeit nur falls in der festen Liste
sonst leer statt Datensatz zu verwerfen) → Vorschau-Dialog mit einer Zeile pro
Rezept (angelegt/umbenannt/überschreiben/nicht importiert+Grund) → eine Bestätigung
→ `app.js` schreibt jeden gültigen Datensatz einzeln (kein `writeBatch`, ein
kaputter Datensatz blockiert die anderen nicht) → Sammelmeldung am Ende. Ein
JSON ohne `.mampf`-Umschlag (blankes Array) wird ebenfalls akzeptiert.

Fotos werden vor dem Embedding/Upload über `bildwerkzeuge.js` auf 640×480 verkleinert
(reicht für alle Anzeigegrößen in der App, max. 300px) — gilt seit diesem Umbau auch
für den normalen Foto-Upload (vorher 1600px). Ein beim Restore nicht ladbares Foto
(z.B. Backup aus einem alten Firebase-Projekt) blockiert das Rezept nicht — Foto-Feld
bleibt leer, wird in der Abschlussmeldung aufgelistet.

**Voraussetzung: CORS auf dem Storage-Bucket.** Der `.mampf`-Export lädt Fotos per
`fetch()` herunter, um sie einzubetten — das erfordert (anders als ein simples
`<img src="…">`) eine CORS-Freigabe auf dem Bucket, sonst schlägt der Download mit
einem Browser-Fehler fehl (Safari meldet nur `TypeError: Load failed`, wenig
aussagekräftig) und das Rezept landet mit `FotoFehler` statt `FotoBase64` in der
Datei. Einmalig gesetzt am 2026-09-10 via:
```
gsutil cors set cors.json gs://mampf-298af.firebasestorage.app
```
mit `cors.json` = `[{"origin": ["https://hyper472.github.io"], "method": ["GET"], "maxAgeSeconds": 3600}]`.
Muss bei einem neuen/anderen Bucket (z.B. Projekt-Umzug) erneut gesetzt werden.

---

## Bekannte Einschränkungen
- Kein Zugriffsschutz — wer den App-Link kennt, kann lesen und schreiben (siehe Security Rules oben)
- PDF-Import unterstützt aktuell nur PDF-Dateien (kein Foto/Text-Upload), bewusst als erster Wurf
- PDF-Import-Function ohne echten Zugriffsschutz, nur Bot-Bremse per Token + Anthropic-Ausgaben-Limit
- Kein Realtime-Listener — Änderungen anderer Nutzer erst nach "Aktualisieren"/Neuladen sichtbar (Abnahmekriterium erfüllt das explizit so)
- `robots.txt` + Meta-Tags schützen nur vor wohlerzogenen Crawlern, kein technischer Zugriffsschutz

---

## Dateien im Repository
| Datei | Zweck |
|---|---|
| `index.html`, `style.css` | Grundgerüst |
| `app.js`, `filter.js`, `export.js`, `backup-manual.js`, `import.js`, `datenimport.js`, `bildwerkzeuge.js` | Frontend-Logik |
| `firebase-config.js` | Firebase-Projektkonfiguration |
| `functions/` | Cloud Functions (Backup, PDF-Import) |
| `firestore.rules`, `storage.rules`, `firebase.json`, `.firebaserc` | Firebase-Konfiguration |
| `robots.txt` | Sperrt Suchmaschinen und KI-Crawler |
| `apple-touch-icon.png`, `favicon-*.png`, `icon-512.png`, `icon-source.png` | App-Icon (iPhone-Homescreen + Favicon) |
| `README.md` | Kurzanleitung |
| `CONTEXT.md` | Diese Datei – technische Dokumentation |


---

## Aufräumen 2026-10-15 (Nachtrag): `functions/node_modules` entfernt

Das lokale `functions/node_modules` (75 MB, git-ignoriert) liegt im Löschordner; die Live-App (GitHub Pages +
Firebase) ist davon unberührt. **Neu aufbauen:** `cd functions && npm install` (Node 22 laut `package.json`),
vor einem lokalen Test oder `firebase deploy`.
