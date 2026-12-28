// Holt die Prognosen von sieben Wetterdiensten (über Open-Meteo) und die gemessenen Schneehöhen,
// verbindet beides und schreibt public/data/wetter.json.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { pathToFileURL } from 'node:url';
import { messwerteLaden } from './messwerte-laden.mjs';
import { startwert } from '../public/schneehoehe.js';
import { anteilAm } from '../public/sonne.js';
import { DIENSTE, GROESSEN, wetterUrl, werteJeDienst, ortFertig } from '../public/ortswerte.js';

const RASTER_DIENSTE = ['ecmwf_ifs', 'icon_seamless'];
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
  const url = wetterUrl(punkte, dienste, { forecast_days: TAGE });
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

// Stationen, die die App für einen gesuchten Ort braucht
export const fuerSuche = stationen => stationen.map(({ name, quelle, lat, lon, hoehe, cm, zeit }) => ({ name, quelle, lat, lon, hoehe, cm, zeit }));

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

  const mittel = reihen => Array.from({ length: TAGE }, (_, t) => {
    const v = reihen.filter(Boolean).map(r => r[t]).filter(x => x != null);
    return v.length ? +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) : null;
  });
  const rasterHoehe = rasterRoh.flat().map(r => r.elevation);
  const anteile = (tage, a) => tage.map(t => anteilAm(t, a));
  const rasterWerte = rasterTage.map((tag, i) => { const p = { ...punkte[i], hoehe: rasterHoehe[i] }; return werteJeDienst(tag, RASTER_DIENSTE, startwert(p, stationen)?.cm, p, anteile(tag.time, schatten.raster[i])); });
  const daten = {
    stand: new Date().toISOString(), tage: ortTage[0].time, dienste: DIENSTE, messnetze: uebersicht, stationen: stationen.length,
    messungen: fuerSuche(stationen),
    orte: orte.map((o, i) => ortFertig(o, ortTage[i], stationen, anteile(ortTage[i].time, schatten.orte[o.id]))),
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
