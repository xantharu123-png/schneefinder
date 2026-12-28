import * as maplibregl from './vendor/maplibre/maplibre-gl.mjs';
import { rangliste, kennzahlen, jeDienst, einigkeit, wochenende, entfernung } from './auswertung.js';
import { fahrzeiten } from './fahrzeit.js';
import { ortLaden } from './ortswerte.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------- Ansichten: Farbstufen je Grösse (eine Farbe, hell nach dunkel; Temperatur um 0° herum) ----------
const LEER = '#ffffff';
const ANSICHTEN = {
  kinder: { knopf: 'Schnee mit Kindern', titel: 'Beste Orte für Schnee mit Kindern', legende: 'Eignung für Schnee mit Kindern (0–100)', ab: [20, 40, 60, 75, 85], farben: ['#d3efd6', '#9bd9a2', '#55bd62', '#0a8f20', '#00610f'], text: ['ab 20', '40', '60', '75', '85'] },
  schnee: { knopf: 'Neuschnee', titel: 'Hier schneit es am meisten', legende: 'Neuschnee in cm', ab: [1, 3, 8, 15, 25, 40], farben: ['#cce3fd', '#9dc8f7', '#6aabf1', '#257de0', '#1757ac', '#0e3d7e'], text: ['ab 1', '3', '8', '15', '25', '40'] },
  decke: { knopf: 'Schnee am Boden', titel: 'Hier liegt am meisten Schnee', legende: 'Schnee am Boden in cm', ab: [2, 10, 25, 50, 80, 120], farben: ['#e4defb', '#c5b8f5', '#a08cee', '#6a4ce2', '#4c32b0', '#331f80'], text: ['ab 2', '10', '25', '50', '80', '120'] },
  sonne: { knopf: 'Sonne', titel: 'Hier scheint am meisten Sonne', legende: 'Sonnenstunden pro Tag', ab: [1, 2, 3, 5, 7], farben: ['#fdf0d2', '#fad07a', '#f2b033', '#d98a00', '#a66200'], text: ['ab 1', '2', '3', '5', '7'] },
  temp: { knopf: 'Wärme', titel: 'Hier wird es am wärmsten', legende: 'Höchsttemperatur in °C', ab: [-99, -10, -5, -1, 3, 8, 13], farben: ['#1757ac', '#519ced', '#b6d5f8', '#e8e8e8', '#f6b9b5', '#ec6a63', '#b3262b'], text: ['kälter', '−10', '−5', '−1', '3', '8', '13'] },
  regen: { knopf: 'Regen', titel: 'Hier bleibt es am trockensten', legende: 'Regen in mm', ab: [1, 3, 8, 15, 30], farben: ['#c8efe6', '#8fdcc9', '#4cc4a9', '#009c7e', '#00614e'], text: ['ab 1', '3', '8', '15', '30'] },
};
const farbe = (ansicht, wert) => {
  const { ab, farben } = ANSICHTEN[ansicht];
  let f = null;
  if (wert != null) for (let i = 0; i < ab.length; i++) if (wert >= ab[i]) f = farben[i];
  return f;
};
const dunkel = hex => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 < 140; };

// ---------- Zustand ----------
const zustand = { ansicht: 'kinder', tage: [], laender: new Set(['CH', 'AT', 'DE', 'IT', 'FR']), art: 'alle', ort: null, anzahl: 15, start: null, fahrt: null, hinweise: {}, maxFahrt: null, gesucht: null, wartet: null };
let daten, liste = [], karte, grenzen;
const GESUCHT = 100_000; // Nummer des gesuchten Orts, der nicht zu den Orten der App gehört
const ortVon = id => (id === GESUCHT ? zustand.gesucht : daten.orte[id]);

// ---------- Texte ----------
const datum = (t, o) => new Date(`${t}T12:00:00`).toLocaleDateString('de-CH', o);
const zahl = v => (v == null ? '–' : Math.round(v).toString().replace('-', '−'));
const menge = v => (v == null ? '–' : v > 0 && v < 1 ? '<1' : zahl(v));
const cm = v => `${menge(v)} cm`, mm = v => `${menge(v)} mm`, std = v => `${menge(v)} h`, grad = v => `${zahl(v)}°`;
const zeitraum = () => {
  const t = zustand.tage.map(i => daten.tage[i]);
  return t.length === 2 ? `${datum(t[0], { day: 'numeric' })}./${datum(t[1], { day: 'numeric', month: 'long' })}`.replace('../', './') : datum(t[0], { weekday: 'long', day: 'numeric', month: 'long' });
};
const proTag = () => (zustand.tage.length > 1 ? ' pro Tag' : '');
const hauptwert = (k, a) => ({ kinder: () => k.punkte, schnee: () => cm(k.schnee), decke: () => cm(k.decke), sonne: () => std(k.sonne), temp: () => grad(k.temp), regen: () => mm(k.regen) })[a]();
const rohwert = (k, a) => (a === 'kinder' ? k.punkte : k[a]);
const nebenwerte = (k, a) => [
  a !== 'decke' && `${cm(k.decke)} am Boden`, a !== 'schnee' && k.schnee >= 1 && `${cm(k.schnee)} neu`,
  a !== 'regen' && (k.regen >= 1 ? `${mm(k.regen)} Regen` : k.regen >= 0.2 ? 'kaum Regen' : 'kein Regen'), a !== 'sonne' && `${std(k.sonne)} Sonne${proTag()}`, a !== 'temp' && grad(k.temp),
].filter(Boolean).join(' · ');
const stimmen = (k, a) => {
  const { ja, von, text } = einigkeit(k, a);
  return `<span class="stimmen"><b aria-hidden="true">${'<i class="ja"></i>'.repeat(ja)}${'<i></i>'.repeat(von - ja)}</b>${ja} von ${von} Diensten: ${text}</span>`;
};
const warnung = (k, o) => (k.vielSchnee ? '<span class="hinweis">Starker Schneefall: Strassenlage prüfen</span>' : '')
  + (k.unsicher && ['kinder', 'decke', 'schnee'].includes(zustand.ansicht) ? `<span class="hinweis unsicher">Unsicher: ${o.mess ? 'heutige Schneehöhe nur geschätzt' : 'keine Messstation in der Gegend'}</span>` : '');
// Woher stammt die Schneehöhe? Ein Satz für die Ortsansicht.
const herkunft = (o, k) => {
  if (!o.mess) return `In dieser Gegend gibt es keine Messstation. Der Schnee am Boden ist nur gerechnet${k.unsicher ? ' und unsicher. Prüfe eine Webcam.' : '.'}`;
  const { station: s, vorOrt, streuung, cm } = o.mess, wann = new Date(s.zeit), heute = wann.toDateString() === new Date().toDateString();
  const zeit = heute ? 'heute' : `am ${wann.toLocaleDateString('de-CH', { day: 'numeric', month: 'long' })}`;
  return vorOrt ? `Gemessen: ${s.cm} cm ${zeit} an der Station ${esc(s.name)} (${s.hoehe} m, ${esc(s.quelle)}).${Math.abs(cm - s.cm) >= 5 ? ` Für den Ort auf ${o.hoehe} m rechnet die App heute mit rund ${cm} cm, weil auch die Nachbarstationen zählen.` : ''}`
    : `Geschätzt aus Messstationen der Gegend: heute rund ${cm} cm, ±${streuung} cm. Wichtigste Station: ${esc(s.name)}, ${s.hoehe} m, ${s.km} km entfernt, ${s.cm} cm.${k.unsicher ? ' Ob genug Schnee liegt, ist unsicher. Prüfe eine Webcam.' : ''}`;
};

// ---------- Startort und Fahrzeit ----------
const dauer = m => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`);
const fahrtKurz = o => (zustand.fahrt?.[o.id] != null ? ` · ${dauer(zustand.fahrt[o.id])} Fahrt` : '');
let startSuche = false, fahrtText = '', fahrtLaeuft = false;
const fahrtMelden = () => { if ($('#fahrtText')) $('#fahrtText').textContent = fahrtText; };
function startMerken() { try { localStorage.setItem('start', JSON.stringify({ start: zustand.start, maxFahrt: zustand.maxFahrt })); } catch { /* privates Fenster */ } }

function startZeichnen() {
  if (document.activeElement?.id === 'maxFahrt') return fahrtMelden(); // offene Auswahl nicht zuklappen
  if (startSuche) {
    $('#start').innerHTML = `<div class="zeile"><input id="startfeld" type="search" placeholder="Ort oder Postleitzahl" aria-label="Startort" autocomplete="off"><button data-start="zu">Abbrechen</button></div>
      <div id="treffer" class="treffer" role="status"></div><p class="leise">Der gewählte Ort geht zur Berechnung an freie Routendienste (OSRM, FOSSGIS).</p>`;
    $('#startfeld').addEventListener('input', startVorschlaege);
    $('#startfeld').focus();
  } else if (!zustand.start) $('#start').innerHTML = '<button data-start="suchen" class="breit">Startort festlegen und nach Fahrzeit filtern</button>';
  else {
    $('#start').innerHTML = `<div class="zeile"><span class="ab">Ab <strong>${esc(zustand.start.name)}</strong> <button data-start="suchen" class="link">ändern</button></span>
      <select id="maxFahrt" aria-label="Höchste Fahrzeit"><option value="">Fahrzeit egal</option>${[60, 90, 120, 150, 180, 240, 300, 360].map(m => `<option value="${m}">bis ${dauer(m)}</option>`).join('')}</select></div>
      <p id="fahrtText" class="leise" role="status">${esc(fahrtText)}</p>`;
    $('#maxFahrt').value = zustand.maxFahrt ?? '';
    $('#maxFahrt').addEventListener('change', e => { Object.assign(zustand, { maxFahrt: Number(e.target.value) || null, anzahl: 15, ort: null }); startMerken(); zeichnen(); });
  }
}

// Ortsverzeichnis von Open-Meteo; die Länder der App zuerst, Nachbarländer danach
const NACHBARN = ['LU', 'BE', 'NL', 'SI', 'CZ'];
async function verzeichnis(text, arten) {
  const r = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(text)}&count=20&language=de`)).json();
  return (r.results ?? []).filter(t => arten.test(t.feature_code) && ['CH', 'LI', 'AT', 'DE', 'IT', 'FR', ...NACHBARN].includes(t.country_code))
    .sort((a, b) => NACHBARN.includes(a.country_code) - NACHBARN.includes(b.country_code));
}

let vorschlaege = [], sucheNr = 0;
async function startVorschlaege(e) {
  const text = e.target.value.trim(), nr = ++sucheNr;
  await new Promise(r => setTimeout(r, 300)); // erst suchen, wenn das Tippen pausiert
  if (nr !== sucheNr || !$('#treffer')) return;
  if (text.length < 2) { $('#treffer').innerHTML = ''; return; }
  let meldung = 'Kein Ort gefunden.';
  try {
    vorschlaege = (await verzeichnis(text, /^PPL/)).slice(0, 5);
  } catch { vorschlaege = []; meldung = 'Die Ortssuche ist nicht erreichbar. Versuche es später nochmals.'; }
  if (nr !== sucheNr || !$('#treffer')) return;
  $('#treffer').innerHTML = vorschlaege.map((t, i) => `<button data-treffer="${i}">${esc(t.name)}<span>${esc([t.postcodes?.[0], t.admin1, t.country_code].filter(Boolean).join(', '))}</span></button>`).join('') || `<p class="leise">${meldung}</p>`;
}

async function fahrzeitLaden() {
  const start = zustand.start, aktuell = () => start === zustand.start;
  let gezeigt = false;
  fahrtLaeuft = true;
  try {
    await fahrzeiten(start, (erg, geprueft, von) => {
      if (!aktuell()) return false; // inzwischen anderer Startort
      Object.assign(zustand, { fahrt: erg.minuten, hinweise: erg.hinweis });
      fahrtText = geprueft < von ? `Winterrouten ohne gesperrte Pässe: ${geprueft} von ${von}` : '';
      if (gezeigt) fahrtMelden(); else { gezeigt = true; zeichnen(); }
      return true;
    });
    fahrtText = '';
  } catch (e) { fahrtText = `Die Fahrzeiten fehlen, der Filter wirkt darum nicht. Lade die Seite in einer Minute neu. (${e.message})`; }
  if (!aktuell()) return;
  fahrtLaeuft = false;
  zeichnen();
}
function startSetzen(start) {
  Object.assign(zustand, { start, fahrt: null, hinweise: {} });
  startSuche = false; fahrtLaeuft = true; fahrtText = 'Fahrzeiten werden berechnet …';
  startMerken(); fahrzeitLaden();
}
const fahrtSatz = o => {
  if (!zustand.start) return '';
  const h = zustand.hinweise[o.id] ?? {}, m = zustand.fahrt?.[o.id];
  if (m == null) return `<p class="herkunft">Fahrzeit ab ${esc(zustand.start.name)}: ${fahrtLaeuft ? 'wird noch berechnet' : 'nicht bekannt'}.</p>`;
  return `<p class="herkunft"><strong>Rund ${dauer(m)} Fahrt</strong> ab ${esc(zustand.start.name)}${h.parkort ? ` bis ${esc(h.parkort)}, dann ${esc(h.weiter)} (autofreier Ort)` : ''}, ohne Stau und Pausen.${h.pass ? (h.ohneUmweg ? ` Die Route führt über einen Pass, der um diese Jahreszeit üblicherweise gesperrt ist (${esc(h.pass)}). Rechne mit mehr Zeit.` : ` Der Umweg im Winter ist eingerechnet, weil dieser Pass üblicherweise gesperrt ist: ${esc(h.pass)}.`) : ''}${h.verlad ? ` Mit ${esc(h.verlad.join(' und '))}, Wartezeit kommt dazu.` : ''}</p>`;
};

// ---------- Ortssuche: Orte der App und jeder andere Ort ----------
let gefunden = [], ortsNr = 0, ladeNr = 0;
// ohne Akzente, Punkte und Bindestriche, damit «st moritz» auch «St. Moritz» findet
const schlicht = t => t.normalize('NFD').replace(/[\u0300-\u036f.]/g, '').toLowerCase().replaceAll('-', ' ').replace(/\bsankt\b/g, 'st').trim();
async function ortSuchen() {
  const text = $('#suchfeld').value.trim(), nr = ++ortsNr, zeigen = html => { if (nr === ortsNr) $('#gefunden').innerHTML = html; };
  if (text.length < 2) { gefunden = []; return zeigen(''); }
  await new Promise(r => setTimeout(r, 300)); // erst suchen, wenn das Tippen pausiert
  if (nr !== ortsNr) return;
  const q = schlicht(text), eigene = daten.orte.filter(o => schlicht(o.name).split(/\s+/).some((_, i, w) => w.slice(i).join(' ').startsWith(q)))
    .sort((a, b) => schlicht(b.name).startsWith(q) - schlicht(a.name).startsWith(q)).slice(0, 4);
  let andere = [], meldung = 'Kein Ort gefunden. Prüfe die Schreibweise.';
  try {
    andere = (await verzeichnis(text.replace(/^st\.?\s+/i, 'St. '), /^(PPL|MT|PK|PASS|LK|ISL)/)).map(t => ({ name: t.name, land: t.country_code, region: t.admin1 ?? t.country ?? '', lat: t.latitude, lon: t.longitude, hoehe: t.elevation }))
      .filter((t, i, l) => ![...eigene, ...l.slice(0, i)].some(o => schlicht(o.name) === schlicht(t.name) && entfernung(o, t) < 5));
  } catch { meldung = 'Die Ortssuche ist nicht erreichbar. Prüfe die Verbindung.'; }
  if (nr !== ortsNr) return;
  gefunden = [...eigene, ...andere].slice(0, 7);
  zeigen(gefunden.map((o, i) => `<button data-gefunden="${i}">${esc(o.name)} <span>${esc([o.region, o.land].filter(Boolean).join(', '))}${o.hoehe != null ? ` · ${Math.round(o.hoehe)} m` : ''}</span></button>`).join('') || `<p class="leise">${meldung}</p>`);
}
function sucheLeeren() { ortsNr++; gefunden = []; $('#suchfeld').value = ''; $('#gefunden').innerHTML = ''; }
function gefundenOeffnen(o) {
  sucheLeeren(); $('#suchfeld').blur();
  if (o.id != null && o.id !== GESUCHT) return ortOeffnen(o.id, true);
  gesuchtLaden(o);
}
async function gesuchtLaden(ort) {
  const nr = ++ladeNr;
  Object.assign(zustand, { ort: null, wartet: { ort } });
  zeichnen(); nachOben();
  try {
    const o = await ortLaden({ ...ort, id: GESUCHT, art: 'gesucht' }, daten.tage, daten.messungen ?? []);
    if (nr !== ladeNr) return;
    zustand.gesucht = o;
    ortOeffnen(GESUCHT, true);
  } catch (e) { if (nr === ladeNr) { zustand.wartet = { ort, fehler: ['TypeError', 'TimeoutError'].includes(e.name) ? 'keine Verbindung zum Wetterdienst' : e.message }; zeichnen(); } }
}
function wartenZeichnen() {
  const { ort, fehler } = zustand.wartet;
  $('#inhalt').innerHTML = `<button class="zurueck">← Zur Liste</button><h2>${esc(ort.name)}</h2>${fehler
    ? `<p>Das Wetter für diesen Ort konnte nicht geholt werden (${esc(fehler)}).</p><button class="mehr" data-nochmals="1">Nochmals versuchen</button>` : '<p class="leise" role="status">Das Wetter wird geholt …</p>'}`;
}

// ---------- Steuerung ----------
function steuerungZeichnen() {
  $('#ansichten').innerHTML = Object.entries(ANSICHTEN).map(([id, a]) => `<button data-ansicht="${id}" aria-pressed="${id === zustand.ansicht}">${a.knopf}</button>`).join('');
  const we = wochenende(daten.tage), gleich = t => t.join() === zustand.tage.join();
  const knopf = (t, oben, unten, lang = '') => `<button data-tage="${t}" ${lang && `aria-label="${lang}"`} aria-pressed="${gleich(t)}">${oben}<small>${unten}</small></button>`;
  const kurz = i => datum(daten.tage[i], { day: 'numeric', month: 'short' });
  $('#tage').innerHTML = (we.length > 1 ? knopf(we, 'Wochenende', `${datum(daten.tage[we[0]], { day: 'numeric' }).replace('.', '')}.–${kurz(we[1])}`) : '')
    + daten.tage.map((t, i) => knopf([i], datum(t, { weekday: 'short' }), `${Number(t.slice(8))}.`, datum(t, { weekday: 'long', day: 'numeric', month: 'long' }))).join('');
  $('#laender').innerHTML = ['CH', 'AT', 'DE', 'IT', 'FR'].map(l => `<button data-land="${l}" aria-pressed="${zustand.laender.has(l)}">${l}</button>`).join('');
  $('#art').value = zustand.art;
  if (!startSuche) startZeichnen();
}

document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || !daten) return;
  const d = b.dataset;
  if (d.gefunden) return gefundenOeffnen(gefunden[d.gefunden]);
  if (d.nochmals) return gesuchtLaden(zustand.wartet.ort);
  if (d.start) { startSuche = d.start === 'suchen'; return startZeichnen(); }
  if (d.treffer) { const t = vorschlaege[d.treffer]; startSetzen({ name: t.name, lat: t.latitude, lon: t.longitude }); return zeichnen(); }
  if (d.ansicht) Object.assign(zustand, { ansicht: d.ansicht, anzahl: 15 });
  else if (d.tage) zustand.tage = d.tage.split(',').map(Number);
  else if (d.land) {
    // Erster Klick auf ein Land zeigt nur dieses; weitere Klicks nehmen Länder dazu oder weg.
    if (zustand.laender.size === 5) zustand.laender = new Set([d.land]);
    else if (!zustand.laender.delete(d.land)) zustand.laender.add(d.land);
    if (!zustand.laender.size) zustand.laender = new Set(['CH', 'AT', 'DE', 'IT', 'FR']);
  } else if (d.ort) return ortOeffnen(Number(d.ort), true);
  else if (b.classList.contains('zurueck')) { ladeNr++; Object.assign(zustand, { ort: null, wartet: null }); return zeichnen(); }
  else if (b.classList.contains('mehr')) zustand.anzahl += 25;
  else return;
  zeichnen();
});
$('#suchfeld').addEventListener('input', ortSuchen);
$('#suchfeld').addEventListener('keydown', e => { if (e.key === 'Escape') sucheLeeren(); else if (e.key === 'Enter' && gefunden[0]) gefundenOeffnen(gefunden[0]); });
$('#art').addEventListener('change', e => { zustand.art = e.target.value; zeichnen(); });

// ---------- Liste und Ortsansicht ----------
const ausfaelle = () => {
  const weg = Object.entries(daten.messnetze ?? {}).filter(([, t]) => t.startsWith('ausgefallen')).map(([n]) => n);
  return weg.length ? `<p>Zurzeit ohne Messwerte: ${weg.join(', ')}.</p>` : '';
};
function listeZeichnen() {
  const a = zustand.ansicht;
  const zeilen = liste.slice(0, zustand.anzahl).map(({ ort, k }, i) => `<li><button data-ort="${ort.id}">
    <span class="rang">${i + 1}</span><span class="name">${esc(ort.name)}<span>${ort.land} · ${ort.hoehe} m${fahrtKurz(ort)}</span></span>
    <span class="haupt"><i style="background:${farbe(a, rohwert(k, a)) ?? LEER}"></i>${hauptwert(k, a)}</span>
    <span class="neben">${nebenwerte(k, a)}</span>${stimmen(k, a)}${warnung(k, ort)}</button></li>`).join('');
  $('#inhalt').innerHTML = `<h2>${ANSICHTEN[a].titel}</h2><p class="leise">${zeitraum()} · ${liste.length} Orte verglichen</p>
    ${liste.length ? `<ol class="liste">${zeilen}</ol>` : '<p>Für diese Auswahl gibt es keine Orte. Wähle ein weiteres Land, «Alle Orte» oder eine längere Fahrzeit.</p>'}
    ${liste.length > zustand.anzahl ? '<button class="mehr">Mehr Orte zeigen</button>' : ''}
    <details><summary>So entstehen die Werte</summary>
      <p>Verglichen werden sieben Wetterdienste: ${daten.dienste.map(d => `${d.name} (${d.land})`).join(', ')}. Angezeigt wird der mittlere Wert. Nicht jeder Dienst rechnet sieben Tage voraus, darum stimmen gegen Ende der Woche weniger ab.</p>
      <p>Die Eignung für Kinder zählt Schnee am Boden (45 Punkte), kein Regen (20), Sonne (15), Neuschnee (10) und angenehme Temperatur (10). Jeder Dienst bewertet einzeln, dann zählt der Durchschnitt. Sind sich die Dienste uneinig, sinkt die Punktzahl.</p>
      <p>Die farbige Fläche gilt für die mittlere Höhe einer Gegend, die Punkte gelten für den Ort selbst. Im Tal kann es darum regnen, obwohl die Fläche Schnee zeigt.</p>
      <p>Schnee am Boden startet bei der heutigen Messung: ${daten.stationen} Stationen aus neun Messnetzen. Liegt keine Station im Ort, wird aus den Stationen der Gegend und der Höhenlage geschätzt. Danach rechnet die App mit jedem Wetterdienst Neuschnee dazu und Tauen weg.</p>
      <p>Sonne und Temperatur sind an 123 Messstationen angeglichen: Die App zieht den Schatten der Berge ab. Und sie rechnet ein, dass die Dienste die Sonne meist überschätzen und in der Höhe zu kalt liegen. Enge Täler können an klaren Wintertagen trotzdem kälter sein.</p>
      <p>Einen gesuchten Ort, der nicht zu den ${daten.orte.length} Orten gehört, rechnet die App nach denselben Regeln. Suchtext und Koordinaten gehen dafür an Open-Meteo.</p>
      <p>«Unsicher» heisst: Je nach Nachbarstation könnte genug Schnee liegen oder auch nicht. Prüfe dann vor der Fahrt eine Webcam.</p>${ausfaelle()}
      <p>Messwerte: SLF, GeoSphere Austria, Lawinenwarndienst Tirol, Wetterdienst Südtirol, Meteotrentino, ARPA Lombardia, Météo-France, DWD. Abgleich von Sonne und Temperatur: MeteoSchweiz, GeoSphere Austria, Météo-France. Höhendaten: Terrain Tiles (Mapzen).</p>
      <p>Fahrzeiten: OSRM und Valhalla (FOSSGIS), Daten © OpenStreetMap (ODbL). Ob ein Pass gerade offen ist, weiss die App nicht: Von November bis Mai meidet sie 57 Pässe, die dann üblicherweise gesperrt sind.</p></details>`;
}

function sonnenSatz(o) {
  if (o.ohneSchatten) return '<p class="herkunft">Der Schatten der Berge konnte nicht berechnet werden. Die Sonnenstunden sind darum eher zu hoch.</p>';
  if (!o.sonneMax) return '';
  const h = Math.round(zustand.tage.reduce((s, t) => s + o.sonneMax[t], 0) / zustand.tage.length);
  return `<p class="herkunft">Schatten der Berge: Im Ort ${h <= 1 ? 'ist höchstens rund eine Stunde' : `sind höchstens rund ${h} Stunden`} Sonne am Tag möglich, weiter oben oft mehr.</p>`;
}

function ortZeichnen() {
  const o = ortVon(zustand.ort), k = kennzahlen(o, zustand.tage), alle = daten.tage.map((_, i) => kennzahlen(o, [i]));
  const spanne = (g, f) => (k.spanne[g] ? `<small>je nach Dienst ${f(k.spanne[g][0])} bis ${f(k.spanne[g][1])}</small>` : '');
  const fakt = (name, wert, zusatz) => `<div><dt>${name}</dt><dd>${wert}${zusatz}</dd></div>`;
  const zelle = v => `<td>${v}</td>`;
  const dienste = daten.dienste.map((d, i) => {
    const w = Object.fromEntries(['schnee', 'decke', 'regen', 'sonne', 'temp'].map(g => [g, k.je[g][i]]));
    if (Object.values(w).every(v => v == null)) return `<tr><td>${d.name}<small>${d.land}</small></td><td colspan="5" class="ohne">keine Prognose</td></tr>`;
    return `<tr><td>${d.name}<small>${d.land}</small></td>${zelle(menge(w.schnee))}${zelle(zahl(w.decke))}${zelle(menge(w.regen))}${zelle(menge(w.sonne))}${zelle(w.temp == null ? '–' : grad(w.temp))}</tr>`;
  }).join('');
  const kopf = '<th>Neu<br>cm</th><th>Boden<br>cm</th><th>Regen<br>mm</th><th>Sonne<br>h</th><th>max.<br>°C</th>';
  $('#inhalt').innerHTML = `<button class="zurueck">← Zur Liste</button>
    <h2>${esc(o.name)}</h2><p class="leise">${esc(o.region)}, ${o.land} · ${o.hoehe} m · ${zeitraum()}</p>
    <dl class="fakten">${fakt('Neuschnee', cm(k.schnee), spanne('schnee', menge))}${fakt('Schnee am Boden', cm(k.decke), spanne('decke', zahl))}${fakt('Regen', mm(k.regen), spanne('regen', menge))}
    ${fakt(`Sonne${proTag()}`, std(k.sonne), spanne('sonne', menge))}${fakt('Höchstwert', grad(k.temp), spanne('temp', zahl))}${fakt('Für Kinder', `${k.punkte}`, '<small>von 100 Punkten</small>')}</dl>
    ${stimmen(k, zustand.ansicht)}${k.vielSchnee ? `<p class="hinweis">Starker Schneefall: Strassenlage prüfen</p>` : ''}
    <p class="herkunft${k.unsicher ? ' hinweis' : ''}">${herkunft(o, k)}</p>
    ${sonnenSatz(o)}${o.id === GESUCHT ? '' : fahrtSatz(o)}
    <h3>Was sagt welcher Dienst?</h3><div class="tabelle"><table><thead><tr><th>Dienst</th>${kopf}</tr></thead><tbody>${dienste}
    <tr class="gesamt"><td>App-Wert</td>${zelle(menge(k.schnee))}${zelle(zahl(k.decke))}${zelle(menge(k.regen))}${zelle(menge(k.sonne))}${zelle(grad(k.temp))}</tr></tbody></table></div>
    <h3>Die ganze Woche</h3><div class="tabelle"><table><thead><tr><th>Tag</th>${kopf}</tr></thead><tbody>${alle.map((x, i) => `<tr class="${zustand.tage.includes(i) ? 'gewaehlt' : ''}"><td>${datum(daten.tage[i], { weekday: 'short', day: 'numeric', month: 'short' })}</td>${zelle(menge(x.schnee))}${zelle(zahl(x.decke))}${zelle(menge(x.regen))}${zelle(menge(x.sonne))}${zelle(grad(x.temp))}</tr>`).join('')}</tbody></table></div>
    <p><a href="https://www.google.com/maps/dir/?api=1&destination=${o.lat},${o.lon}" target="_blank" rel="noopener">Route in Google Maps öffnen</a></p>`;
}

function nachOben() {
  $('#inhalt').scrollTop = 0;
  if (matchMedia('(max-width: 820px)').matches) $('#inhalt').scrollIntoView();
}
function ortOeffnen(id, hinfliegen) {
  ladeNr++; // eine noch laufende Abfrage für einen gesuchten Ort verwerfen
  Object.assign(zustand, { ort: id, wartet: null });
  zeichnen(); nachOben();
  const o = ortVon(id);
  if (hinfliegen && karte) karte.easeTo({ center: [o.lon, o.lat], zoom: Math.max(karte.getZoom(), 7.5) });
}

// ---------- Karte ----------
function legendeZeichnen() {
  const a = ANSICHTEN[zustand.ansicht];
  $('#legende').innerHTML = `<strong>${a.legende}</strong><div class="stufen">${a.farben.map((f, i) => `<span style="--f:${f}">${a.text[i]}</span>`).join('')}</div>${['kinder', 'decke'].includes(zustand.ansicht) ? '<p class="leise">blasser Punkt: unsicher</p>' : ''}`;
}

const merc = lat => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
function flaecheMalen() {
  // Färbt die Länder nach dem Punktraster ein; fehlende Nachbarn werden beim Mitteln ausgelassen.
  const r = daten.raster, { west, sued } = r.rahmen, { lat: dLat, lon: dLon } = r.schritt;
  const ost = west + (r.spalten - 1) * dLon, nord = sued + (r.zeilen - 1) * dLat;
  const ecken = [[west, nord], [ost, nord], [ost, sued], [west, sued]];
  const g = zustand.ansicht, B = 900, yN = merc(nord), yS = merc(sued), H = Math.round((B * (yN - yS)) / (((ost - west) * Math.PI) / 180));
  const c = document.createElement('canvas'); c.width = B; c.height = H;
  if (g === 'kinder') return { url: c.toDataURL(), ecken };
  const feld = new Float32Array(r.zeilen * r.spalten).fill(NaN), summe = g === 'schnee' || g === 'regen';
  r.punkte.forEach(([z, s], i) => {
    const v = zustand.tage.map(t => r.w[g][i][t]);
    if (!v.some(x => x == null)) feld[z * r.spalten + s] = v.reduce((a, b) => a + b, 0) / (summe ? 1 : v.length);
  });
  const ctx = c.getContext('2d'), bild = ctx.createImageData(B, H), stufen = ANSICHTEN[g];
  const rgb = stufen.farben.map(f => [1, 3, 5].map(i => parseInt(f.slice(i, i + 2), 16)));
  for (let y = 0; y < H; y++) {
    const lat = (Math.atan(Math.exp(yN - (y / (H - 1)) * (yN - yS))) * 360) / Math.PI - 90;
    const fz = (lat - sued) / dLat, z0 = Math.min(r.zeilen - 2, Math.max(0, Math.floor(fz))), dz = fz - z0;
    for (let x = 0; x < B; x++) {
      const fs = (x / (B - 1)) * (r.spalten - 1), s0 = Math.min(r.spalten - 2, Math.floor(fs)), ds = fs - s0;
      let sum = 0, gew = 0;
      for (const [z, s, w] of [[z0, s0, (1 - dz) * (1 - ds)], [z0, s0 + 1, (1 - dz) * ds], [z0 + 1, s0, dz * (1 - ds)], [z0 + 1, s0 + 1, dz * ds]]) {
        const v = feld[z * r.spalten + s];
        if (v === v) { sum += v * w; gew += w; }
      }
      if (gew < 0.02) continue;
      const v = sum / gew; let k = -1;
      while (k + 1 < stufen.ab.length && v >= stufen.ab[k + 1]) k++;
      if (k >= 0) bild.data.set([...rgb[k], 255], (y * B + x) * 4);
    }
  }
  ctx.putImageData(bild, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.beginPath();
  for (const f of grenzen.features) for (const p of f.geometry.coordinates) for (const ring of p) ring.forEach(([lo, la], i) => {
    const px = ((lo - west) / (ost - west)) * B, py = ((yN - merc(la)) / (yN - yS)) * H;
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  });
  ctx.fill('evenodd');
  return { url: c.toDataURL(), ecken };
}

function punkteBauen() {
  const a = zustand.ansicht;
  const eintraege = zustand.ort === GESUCHT ? [...liste, { ort: zustand.gesucht, k: kennzahlen(zustand.gesucht, zustand.tage) }] : liste;
  return { type: 'FeatureCollection', features: eintraege.map(({ ort, k }, i) => {
    const f = farbe(a, rohwert(k, a)) ?? LEER;
    return { type: 'Feature', id: ort.id, geometry: { type: 'Point', coordinates: [ort.lon, ort.lat] },
      properties: { id: ort.id, farbe: f, rang: i < 10 && ort.id !== GESUCHT ? String(i + 1) : '', schrift: dunkel(f) ? '#ffffff' : '#14263a', gewaehlt: ort.id === zustand.ort, unsicher: k.unsicher && ['kinder', 'decke'].includes(a), ordnung: ort.id === zustand.ort ? 1 : -i } };
  }) };
}

function karteAktualisieren() {
  if (!karte?.getSource('orte')) return;
  const { url, ecken } = flaecheMalen();
  karte.getSource('flaeche').updateImage({ url, coordinates: ecken });
  karte.getSource('orte').setData(punkteBauen());
}

async function karteStarten() {
  grenzen = await (await fetch('data/laender.geojson')).json();
  karte = new maplibregl.Map({
    container: 'karte', style: 'https://tiles.openfreemap.org/styles/positron',
    bounds: [[4.6, 43.6], [15.2, 49.4]], minZoom: 3.5, maxZoom: 13, dragRotate: false, pitchWithRotate: false, attributionControl: false,
  });
  karte.touchZoomRotate.disableRotation();
  karte.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  karte.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Wetter: <a href="https://open-meteo.com/">Open-Meteo.com</a> (CC BY 4.0)' }), 'bottom-right');
  await new Promise((ok, fehler) => { karte.once('load', ok); karte.once('error', e => karte.isStyleLoaded() || fehler(e.error)); });

  const ebenen = karte.getStyle().layers;
  for (const l of ebenen) if (l.type === 'symbol' && JSON.stringify(l.layout?.['text-field'] ?? '').includes('name')) {
    karte.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:de'], ['get', 'name:latin'], ['get', 'name']]);
  }
  const { url, ecken } = flaecheMalen();
  karte.addSource('flaeche', { type: 'image', url, coordinates: ecken });
  karte.addLayer({ id: 'flaeche', type: 'raster', source: 'flaeche', paint: { 'raster-opacity': 0.62, 'raster-fade-duration': 0 } }, ebenen.find(l => l.id.startsWith('boundary') || l.type === 'symbol')?.id);
  karte.addSource('orte', { type: 'geojson', data: punkteBauen() });
  const gross = ['any', ['!=', ['get', 'rang'], ''], ['get', 'gewaehlt']];
  karte.addLayer({ id: 'orte', type: 'circle', source: 'orte', layout: { 'circle-sort-key': ['get', 'ordnung'] }, paint: {
    'circle-color': ['get', 'farbe'], 'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, ['case', gross, 9, 3.5], 8, ['case', gross, 12, 7]],
    'circle-opacity': ['case', ['get', 'unsicher'], 0.45, 1],
    'circle-stroke-width': ['case', ['get', 'gewaehlt'], 3, 1.2], 'circle-stroke-color': ['case', ['get', 'gewaehlt'], '#14263a', 'rgba(20,38,58,.55)'],
  } });
  karte.addLayer({ id: 'rang', type: 'symbol', source: 'orte', filter: ['!=', ['get', 'rang'], ''], layout: { 'text-field': ['get', 'rang'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': ['get', 'schrift'] } });

  const hinweis = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12 });
  const nahe = p => karte.queryRenderedFeatures([[p.x - 9, p.y - 9], [p.x + 9, p.y + 9]], { layers: ['orte'] }).sort((a, b) => Math.hypot(...['x', 'y'].map(q => karte.project(a.geometry.coordinates)[q] - p[q])) - Math.hypot(...['x', 'y'].map(q => karte.project(b.geometry.coordinates)[q] - p[q])))[0];
  karte.on('mousemove', e => {
    const f = nahe(e.point);
    karte.getCanvas().style.cursor = f ? 'pointer' : '';
    if (!f) return hinweis.remove();
    const o = ortVon(f.properties.id), k = kennzahlen(o, zustand.tage), a = zustand.ansicht;
    hinweis.setLngLat([o.lon, o.lat]).setHTML(`<strong>${esc(o.name)}, ${o.hoehe} m</strong>${ANSICHTEN[a].knopf}: ${hauptwert(k, a)}<br>${nebenwerte(k, a)}`).addTo(karte);
  });
  karte.getCanvas().addEventListener('mouseleave', () => hinweis.remove());
  karte.on('click', e => { const f = nahe(e.point); if (f) { hinweis.remove(); ortOeffnen(f.properties.id, false); } });
}

// ---------- Ablauf ----------
function zeichnen() {
  if (!daten) return;
  document.body.classList.remove('leer');
  liste = rangliste(daten.orte, zustand.ansicht, zustand.tage, zustand);
  steuerungZeichnen();
  legendeZeichnen();
  zustand.wartet ? wartenZeichnen() : zustand.ort == null ? listeZeichnen() : ortZeichnen();
  karteAktualisieren();
}

async function datenLaden() {
  const antwort = await fetch('data/wetter.json', { cache: 'no-cache' });
  if (!antwort.ok) return false;
  const neu = await antwort.json(), ersterTag = daten?.tage[0];
  daten = neu;
  if (ersterTag !== neu.tage[0]) zustand.tage = wochenende(neu.tage);
  return true;
}
const alterStunden = () => (Date.now() - new Date(daten.stand)) / 3600_000;
const standText = () => {
  const alt = alterStunden() > 24, zeit = new Date(daten.stand).toLocaleString('de-CH', { weekday: 'long', ...(alt ? { day: 'numeric', month: 'long' } : {}), hour: '2-digit', minute: '2-digit' });
  return alt ? `Achtung, veraltete Daten vom ${zeit} Uhr` : `Stand: ${zeit} Uhr`;
};
async function neueDatenZeigen() {
  const vorher = daten?.stand;
  if (!await datenLaden()) return false;
  if (daten.stand !== vorher) {
    if (zustand.ort === GESUCHT) gesuchtLaden(zustand.gesucht); else zeichnen();
    if (!karte) karteStarten().catch(kartenfehler);
  }
  $('#stand').textContent = standText();
  return true;
}

// Auf dem PC lädt der eigene Server die Daten und meldet seinen Stand.
async function statusPruefen() {
  let s;
  try { s = await (await fetch('api/status', { cache: 'no-store' })).json(); } catch { setTimeout(statusPruefen, 60_000); return; }
  if (s.laedt) {
    $('#stand').textContent = daten ? `${standText()} · neue Daten laden: ${s.fortschritt} %` : `Wetterdaten laden: ${s.fortschritt} %`;
    if (!daten) $('#inhalt').innerHTML = '<p>Beim ersten Start holt die App die Prognosen von sieben Wetterdiensten. Das dauert rund fünf Minuten, danach erscheint hier die Rangliste.</p>';
  } else if (s.stand && s.stand !== daten?.stand) await neueDatenZeigen();
  else if (s.fehler) $('#stand').textContent = `${daten ? standText() + ' · ' : ''}Neue Daten konnten nicht geladen werden. Nächster Versuch in 15 Minuten.`;
  else if (daten) $('#stand').textContent = standText();
  setTimeout(statusPruefen, s.laedt ? 3000 : 60_000);
}
// Online liegen die Daten fertig bereit: beim Öffnen und beim Zurückkehren in die App nachsehen, höchstens alle 10 Minuten.
let nachgesehen = 0;
async function onlinePruefen() {
  if (document.visibilityState !== 'visible' || (daten && Date.now() - nachgesehen < 600_000)) return;
  nachgesehen = Date.now();
  if (!await neueDatenZeigen().catch(() => false) && !daten) $('#stand').textContent = 'Keine Verbindung. Prüfe das Internet und öffne die App nochmals.';
}
const kartenfehler = e => { console.error(e); $('#karte').innerHTML = '<p style="padding:24px">Die Karte konnte nicht geladen werden. Die Liste funktioniert trotzdem.</p>'; };

try {
  const g = JSON.parse(localStorage.getItem('start'));
  if (g?.start) { Object.assign(zustand, g); fahrtText = 'Fahrzeiten werden geladen …'; }
} catch { /* nichts gespeichert */ }
if (['localhost', '127.0.0.1'].includes(location.hostname)) { await neueDatenZeigen().catch(() => false); statusPruefen(); }
else { await onlinePruefen(); document.addEventListener('visibilitychange', onlinePruefen); addEventListener('online', onlinePruefen); }
if (zustand.start) fahrzeitLaden();
if (location.protocol === 'https:') navigator.serviceWorker?.register('sw.js').catch(console.error);
