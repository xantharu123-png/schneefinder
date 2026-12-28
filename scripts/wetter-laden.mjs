// Holt die Prognosen von sieben Wetterdiensten (über Open-Meteo) und die gemessenen Schneehöhen,
// verbindet beides und schreibt public/data/wetter.json.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { pathToFileURL } from 'node:url';
import { messwerteLaden } from './messwerte-laden.mjs';
import { startwert, fortschreiben } from './schneehoehe.mjs';
import { freieStunden, anteilAm, sonneAngleichen, tempAngleichen } from './sonne.mjs';

export const DIENSTE = [
  { id: 'ecmwf_ifs', name: 'ECMWF', land: 'Europa' },
  { id: 'icon_seamless', name: 'DWD', land: 'Deutschland' },
  { id: 'meteoswiss_icon_seamless', name: 'MeteoSchweiz', land: 'Schweiz' },
  { id: 'meteofrance_seamless', name: 'Météo-France', land: 'Frankreich' },
  { id: 'ukmo_seamless', name: 'Met Office', land: 'Grossbritannien' },
  { id: 'gfs_seamless', name: 'NOAA', land: 'USA' },
  { id: 'gem_seamless', name: 'ECCC', land: 'Kanada' },
];
const RASTER_DIENSTE = ['ecmwf_ifs', 'icon_seamless'];
// Name in der App -> [Name bei Open-Meteo, Umrechnung]
const GROESSEN = {
  schnee: ['snowfall_sum', v => +v.toFixed(1)],            // cm Neuschnee
  regen: ['rain_sum', v => +v.toFixed(1)],                 // mm
  sonne: ['sunshine_duration', v => +(v / 3600).toFixed(1)], // Stunden
  temp: ['temperature_2m_max', v => +v.toFixed(1)],        // °C
  decke: ['snow_depth_mean', v => Math.round(v * 100)],    // cm Schnee am Boden laut Modell, nur Ersatz ohne Messwerte
};
const TAGE = 7;

// Gratis erlaubt sind 600 Abrufe pro Minute; ein Ort zählt je 10 Werte als ein Abruf.
const PRO_MINUTE = 560;
setDefaultAutoSelectFamilyAttemptTimeout(3000); // Node gibt Verbindungen sonst nach 0,25 s auf, von Übersee zu knapp
const VERSUCHE = 8; // Pausen dazwischen: 3, 6, 12, 24, 45, 45, 45 Sekunden
const GLEICHZEITIG = 3; // mehr lehnt der Dienst ab
const verbraucht = [];
let offen = 0, abbruch = null; // abbruch: Stunden- oder Tageslimit erreicht, der Rest braucht es nicht mehr zu versuchen
async function platzFuer(gewicht) {
  for (;;) {
    if (abbruch) throw abbruch;
    const jetzt = Date.now();
    while (verbraucht.length && jetzt - verbraucht[0].zeit > 61_000) verbraucht.shift();
    if (verbraucht.reduce((s, v) => s + v.gewicht, 0) + gewicht <= PRO_MINUTE) { verbraucht.push({ zeit: jetzt, gewicht }); return; }
    await new Promise(r => setTimeout(r, 500));
  }
}

async function abfrage(punkte, dienste) {
  const gewicht = punkte.length * Math.max(1, (dienste.length * Object.keys(GROESSEN).length) / 10);
  const url = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: punkte.map(p => p.lat.toFixed(4)).join(), longitude: punkte.map(p => p.lon.toFixed(4)).join(),
    elevation: punkte.map(p => p.hoehe ?? 'nan').join(),
    daily: Object.values(GROESSEN).map(g => g[0]).join(), models: dienste.join(),
    forecast_days: TAGE, timezone: 'Europe/Zurich',
  });
  for (let versuch = 1; ; versuch++) {
    await platzFuer(gewicht);
    while (offen >= GLEICHZEITIG && !abbruch) await new Promise(r => setTimeout(r, 100));
    offen++;
    let text = '';
    try {
      const antwort = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      text = await antwort.text();
      if (antwort.ok) return [JSON.parse(text)].flat();
      text = `HTTP ${antwort.status}: ${text.slice(0, 200)}`;
    } catch (e) { text = [e.message, e.cause?.code ?? e.cause?.message].filter(Boolean).join(', '); } finally { offen--; }
    if (versuch === VERSUCHE || /Hourly|Daily/i.test(text)) throw abbruch ??= new Error(`Wetterabruf fehlgeschlagen: ${text}`);
    console.log(`Versuch ${versuch} von ${VERSUCHE} gescheitert: ${text}`);
    await new Promise(r => setTimeout(r, /Minutely/i.test(text) ? 61_000 : Math.min(45, 1.5 * 2 ** versuch) * 1000));
  }
}

const stuecke = (liste, n) => Array.from({ length: Math.ceil(liste.length / n) }, (_, i) => liste.slice(i * n, (i + 1) * n));
const reihe = (tag, groesse, dienst) => {
  const [feld, um] = GROESSEN[groesse], werte = tag[`${feld}_${dienst}`];
  return werte?.some(v => v != null) ? werte.map(v => (v == null ? null : um(v))) : null;
};

export async function wetterLaden(melde = () => {}) {
  abbruch = null;
  const lies = async p => JSON.parse(await readFile(new URL(p, import.meta.url), 'utf8'));
  const orte = await lies('../daten/orte.json'), raster = await lies('../daten/raster.json'), schatten = await lies('../daten/schatten.json');
  const punkte = raster.punkte.map(([z, s]) => ({ lat: raster.rahmen.sued + z * raster.schritt.lat, lon: raster.rahmen.west + s * raster.schritt.lon }));
  const ortTeile = stuecke(orte, 40), rasterTeile = stuecke(punkte, 100);
  let fertig = 0; const gesamt = ortTeile.length + rasterTeile.length;
  const hole = async (teil, dienste) => { const r = await abfrage(teil, dienste); melde(++fertig, gesamt); return r; };
  const [{ stationen, uebersicht }, ortRoh, rasterRoh] = await Promise.all([
    messwerteLaden(orte),
    Promise.all(ortTeile.map(t => hole(t, DIENSTE.map(d => d.id)))),
    Promise.all(rasterTeile.map(t => hole(t, RASTER_DIENSTE))),
  ]);
  const ortTage = ortRoh.flat().map(r => r.daily), rasterTage = rasterRoh.flat().map(r => r.daily);
  if (ortTage.length !== orte.length || rasterTage.length !== punkte.length) throw new Error('Antwort unvollständig');

  const monat = new Date().getMonth() + 1;
  // Werte je Dienst; Schnee am Boden startet bei der Messung und wird mit jedem Dienst fortgeschrieben.
  // Sonne und Temperatur werden erst danach an Messwerte angeglichen: Das Tauen ist mit den rohen Temperaturen geeicht.
  const eins = (x, f) => (x == null ? null : +f(x).toFixed(1));
  const werte = (tag, dienste, mess, punkt, anteile) => {
    const w = Object.fromEntries(Object.keys(GROESSEN).map(g => [g, dienste.map(d => reihe(tag, g, d))]));
    if (mess) w.decke = dienste.map((_, i) => (w.schnee[i] && w.temp[i] ? fortschreiben(mess.cm, { schnee: w.schnee[i], regen: w.regen[i] ?? [], temp: w.temp[i] }, monat) : null));
    const frei = tag.time.map(t => freieStunden(t, punkt.lat, punkt.lon)), anteil = tag.time.map(t => anteilAm(t, anteile));
    w.sonne = w.sonne.map(r => r && r.map((v, t) => eins(v, x => sonneAngleichen(x, frei[t], anteil[t]))));
    w.temp = w.temp.map(r => r && r.map((v, t) => eins(v, x => tempAngleichen(x, punkt.hoehe, tag.time[t]))));
    return w;
  };
  const mittel = reihen => Array.from({ length: TAGE }, (_, t) => {
    const v = reihen.filter(Boolean).map(r => r[t]).filter(x => x != null);
    return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : null;
  });
  const rasterHoehe = rasterRoh.flat().map(r => r.elevation);
  const rasterWerte = rasterTage.map((tag, i) => { const p = { ...punkte[i], hoehe: rasterHoehe[i] }; return werte(tag, RASTER_DIENSTE, startwert(p, stationen), p, schatten.raster[i]); });
  // Höchstens mögliche Sonnenstunden, nur wo die Berge spürbar Schatten werfen
  const sonneMax = (o, tage) => { const a = tage.map(t => anteilAm(t, schatten.orte[o.id])); return Math.min(...a) < 0.9 ? tage.map((t, i) => +(freieStunden(t, o.lat, o.lon) * a[i]).toFixed(1)) : undefined; };
  const daten = {
    stand: new Date().toISOString(), tage: ortTage[0].time, dienste: DIENSTE, messnetze: uebersicht, stationen: stationen.length,
    orte: orte.map((o, i) => { const mess = startwert(o, stationen); return { ...o, mess, sonneMax: sonneMax(o, ortTage[i].time), w: werte(ortTage[i], DIENSTE.map(d => d.id), mess, o, schatten.orte[o.id]) }; }),
    raster: { ...raster, w: Object.fromEntries(Object.keys(GROESSEN).map(g => [g, rasterWerte.map(w => mittel(w[g]))])) },
  };
  const ziel = new URL('../public/data/wetter.json', import.meta.url), neu = new URL('../public/data/wetter.neu.json', import.meta.url);
  await writeFile(neu, JSON.stringify(daten));
  await rename(neu, ziel);
  return { stand: daten.stand, orte: orte.length, punkte: punkte.length, messnetze: uebersicht };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const start = Date.now();
  const r = await wetterLaden((n, von) => console.log(`${n}/${von} Pakete, ${Math.round((Date.now() - start) / 1000)} s`));
  console.log('Fertig:', r);
}
