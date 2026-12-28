# Schneefinder

Zeigt auf einer Karte und als Rangliste, wo es in der Schweiz, Österreich, Deutschland, Italien und
Frankreich in den nächsten sieben Tagen schneit, regnet, sonnig oder warm ist. Ohne Ortseingabe.

## Online

https://xantharu123-png.github.io/schneefinder/

Aufs Handy: Adresse öffnen, dann beim iPhone «Teilen» und «Zum Home-Bildschirm», bei Android im Menü «App installieren»
oder «Zum Startbildschirm hinzufügen».

GitHub holt dreimal am Tag neue Wetterdaten (rund 5, 13 und 19 Uhr Winterzeit, oft mit Verspätung) und veröffentlicht
die App neu, siehe `.github/workflows/online.yml`. Scheitert ein Abruf, bleiben die alten Daten online und zwei Stunden
später folgt ein neuer Versuch. Sind die Daten über 24 Stunden alt, steht das oben in der App.

GitHub schaltet geplante Abläufe ab, wenn 60 Tage lang nichts am Projekt geändert wurde. Dann im Projekt unter «Actions»
den Ablauf «Schneefinder online» wieder einschalten.

## Auf dem PC starten

`Schneefinder-starten.bat` doppelklicken, oder `npm start` und http://localhost:5173 öffnen.
Beim ersten Start lädt die App rund fünf Minuten Daten, danach alle acht Stunden neu.

## Aufbau

| Datei | Aufgabe |
|---|---|
| `scripts/orte-liste.txt` | Liste der Orte. Zeile ergänzen, dann `npm run orte`, `npm run fahrt`, `npm run sonne` und `npm run wetter` |
| `scripts/wetter-laden.mjs` | holt die Prognosen der sieben Wetterdienste |
| `scripts/messwerte-laden.mjs` | holt gemessene Schneehöhen aus neun Messnetzen |
| `public/ortswerte.js` | macht aus den Prognosen die Werte der App, für alle Orte und für einen gesuchten Ort |
| `public/schneehoehe.js` | schätzt die Schneehöhe je Ort aus den Stationen und schreibt sie sieben Tage fort |
| `public/sonne.js`, `public/gelaende.js` | gleichen Sonne und Temperatur an Messwerte an, rechnen den Schatten der Berge |
| `scripts/sonne-bauen.mjs`, `daten/schatten.json` | Schatten der Berge je Ort und Kartenfeld; nach Änderungen an Orten oder Raster `npm run sonne` (rund 6 Minuten) |
| `public/fahrzeit.js` | Fahrzeiten ab dem Startort, im Winter ohne gesperrte Pässe, rechnet im Browser |
| `scripts/fahrt-bauen.mjs` | Grundlage dafür; nach Änderungen an Orten, Parkorten oder Pässen `npm run fahrt` |
| `scripts/aktualisieren.mjs` | entscheidet bei GitHub, ob neue Wetterdaten nötig sind |
| `public/sw.js`, `public/manifest.webmanifest` | App-Symbol und Betrieb bei schlechtem Empfang |
| `scripts/paesse-liste.txt`, `daten/paesse.json` | Pässe, die im Winter üblicherweise gesperrt sind (`scripts/paesse-bauen.mjs`) |
| `daten/autofrei.json` | Parkorte für autofreie Dörfer, zum Beispiel Täsch für Zermatt |
| `scripts/raster-bauen.mjs` | Punktraster und Länderumrisse (nur bei neuen Ländern nötig, vorher `npm install`) |
| `public/auswertung.js` | Mittelwert, Einigkeit der Dienste, Kinderpunkte, Rangliste (Tests: `npm test`) |
| `public/app.js` | Karte und Bedienung |
| `server.mjs` | lokaler Server, hält die Daten aktuell |

## Grenzen

- **Schnee am Boden** startet bei der heutigen Messung. Steht keine Station im Ort, wird aus den Stationen
  der Gegend und der Höhenlage geschätzt. Test vom 28.12.2026: 472 Stationen einzeln weggelassen und aus den
  Nachbarn geschätzt. Fehler typischerweise 9 cm, bei jeder zehnten Station über 27 cm. Ein einzelner Tag.
- **Unsicher** heisst: Nach der Streuung der Nachbarstationen können 8 cm Schnee liegen oder auch nicht. Im
  selben Test stimmte «mindestens 8 cm: ja oder nein» ohne Kennzeichnung bei 99 %, mit Kennzeichnung bei 55 %.
- **Ohne Station in der Gegend** (unteres Wallis, Jura, Vogesen, Teile Italiens) zählt für heute der zweitniedrigste Wert der
  Dienste, danach Neuschnee dazu und Tauen weg wie überall. Test vom 28.12.2026: «mindestens 8 cm: ja oder nein» stimmte unter
  1000 m bei 94 von 96 Stationen, von 1000 bis 2000 m nur bei 62 von 84 (Fehler dort im Mittel 30 cm). Diese Orte sind meist als unsicher gekennzeichnet.
- **Die nächsten Tage:** Neuschnee und Tauen sind mit 130 Stationen vom 14. bis 28.12.2026 geeicht (Fehler nach
  fünf bis sieben Tagen im Mittel 7 cm). Das schnellere Tauen von März bis Oktober ist eine Annahme.
- **Sonne:** Die Prognosen kennen den Schatten der Berge nicht und zählen halb bewölkte Stunden voll. Beides ist
  abgeglichen. Gelernt an Schweizer Stationen (Januar bis Oktober 2026), geprüft an Stationen in Österreich und
  Frankreich ab 28.11.2026: Fehler drei Tage voraus 1,4 statt 2,9 Stunden. Der Schatten gilt im Umkreis von 400 m.
- **Temperatur:** Die Prognosen sind in der Höhe zu kalt, in engen Tälern im Winter eher zu warm. Die Korrektur nach Höhe
  senkt den Fehler nur leicht (Winter, drei Tage voraus: 1,6 bis 2,0 statt 1,9 bis 2,4 Grad). Kaltluft in Tälern bleibt
  schwierig. Ausserhalb von Schweiz, Österreich und französischen Alpen ist beides nicht geprüft.
- **Fahrzeiten** gelten ohne Stau, Pausen und Wartezeit am Autoverlad. Ob ein Pass gerade offen ist, weiss die App
  nicht: Von November bis Mai meidet sie 57 Pässe. Über sechs Stunden Fahrt gibt es nur einen Hinweis.
- **Nicht jeder Dienst reicht sieben Tage:** Météo-France rund vier, MeteoSchweiz fünf Tage und nur im Alpenraum.
- **Open-Meteo** ist nur für private Nutzung gratis: höchstens 600 Abrufe pro Minute und 10'000 pro Tag.
  Ein Durchlauf braucht nach unserer Rechnung rund 2'600.

Schneemessungen: SLF, GeoSphere Austria, Lawinenwarndienst Tirol, Wetterdienst Südtirol, Meteotrentino,
ARPA Lombardia, Météo-France, DWD. Fahrzeiten: OSRM und Valhalla (FOSSGIS), Daten © OpenStreetMap (ODbL).
Bei der Ortssuche gehen Suchtext und Koordinaten an Open-Meteo.
Der gewählte Startort geht zur Berechnung an diese Routendienste und wird sonst nur auf dem eigenen Gerät gespeichert.
Abgleich von Sonne und Temperatur: MeteoSchweiz, GeoSphere Austria, Météo-France. Höhendaten: Terrain Tiles auf AWS (Mapzen/Tilezen,
unter anderem SRTM und EU-DEM, mit Daten von Copernicus).
Wetterdaten: Open-Meteo.com (CC BY 4.0), nur für private Nutzung. Ortskoordinaten: GeoNames (CC BY 4.0). Karte: OpenFreeMap, OpenMapTiles, OpenStreetMap.
