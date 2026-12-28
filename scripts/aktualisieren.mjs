// Läuft bei GitHub: entscheidet, ob neue Wetterdaten nötig sind, und legt sie für die Veröffentlichung bereit.
// SEITE: Adresse der Online-App. EREIGNIS: schedule, push oder workflow_dispatch. NEU=true erzwingt neue Daten.
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { wetterLaden, fuerSuche } from './wetter-laden.mjs';
import { messwerteLaden } from './messwerte-laden.mjs';
import { vorsichtig } from '../public/auswertung.js';
import { fortschreiben } from '../public/schneehoehe.js';
import { tempAngleichen } from '../public/sonne.js';

const STUNDE = 3600_000;
// Zwischen zwei geplanten Abrufen liegen Ersatztermine. Sind die Daten jünger als 4,5 Stunden, war der letzte Abruf erfolgreich.
const FRISCH = { schedule: 4.5 * STUNDE, push: 12 * STUNDE, workflow_dispatch: 0 };
const WARNUNG_AB = 24 * STUNDE;

// Online-Daten passen nur, wenn dieselben Orte und Rasterpunkte darin stehen.
export function passt(online, orte, raster) {
  const kern = o => [o.id, o.name, o.land, o.hoehe, o.lat, o.lon].join('|');
  return online?.orte?.map(kern).join() === orte.map(kern).join() && online.raster?.punkte?.length === raster.punkte.length;
}
export function entscheiden({ ereignis, alter, brauchbar, erzwingen }) {
  if (erzwingen || !brauchbar || alter >= (FRISCH[ereignis] ?? 0)) return 'laden';
  return ereignis === 'schedule' ? 'nichts' : 'behalten';
}

// Daten aus der Zeit vor der Ortssuche (bis 28.12.2026) ergänzen, ohne die Prognosen neu zu laden: Messungen für die Suche,
// und an Orten ohne Messstation die Schneehöhe ab heute fortschreiben statt die Modellwerte der nächsten Tage übernehmen.
export function nachruesten(online, stationen) {
  const monat = Number(online.tage[0].slice(5, 7));
  const orte = online.orte.map(o => {
    const heute = o.w.decke.map(r => r?.[0]).filter(v => v != null);
    if (o.mess || o.modell || !heute.length) return o;
    const modell = { cm: vorsichtig(heute), von: Math.min(...heute), bis: Math.max(...heute) };
    const roh = r => r.map((v, t) => (v == null ? null : v - tempAngleichen(0, o.hoehe, online.tage[t]))); // Tauen rechnet mit den rohen Temperaturen
    const decke = o.w.schnee.map((s, i) => (s && o.w.temp[i] ? fortschreiben(modell.cm, { schnee: s, regen: o.w.regen[i] ?? [], temp: roh(o.w.temp[i]) }, monat) : null));
    return { ...o, modell, w: { ...o.w, decke } };
  });
  return { ...online, messungen: fuerSuche(stationen), orte };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const lies = async p => JSON.parse(await readFile(new URL(p, import.meta.url), 'utf8'));
  const [orte, raster] = await Promise.all([lies('../daten/orte.json'), lies('../daten/raster.json')]);
  const ziel = new URL('../public/data/wetter.json', import.meta.url), ereignis = process.env.EREIGNIS ?? 'schedule';
  const online = await fetch(`${process.env.SEITE.replace(/\/$/, '')}/data/wetter.json?${Date.now()}`, { signal: AbortSignal.timeout(30_000) }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  const brauchbar = passt(online, orte, raster), alter = brauchbar ? Date.now() - new Date(online.stand) : Infinity;
  let was = entscheiden({ ereignis, alter, brauchbar, erzwingen: process.env.NEU === 'true' });
  console.log(`Online-Daten: ${brauchbar ? `${(alter / STUNDE).toFixed(1)} Stunden alt` : 'keine passenden'} -> ${was}`);
  if (was === 'laden') {
    try { console.log(await wetterLaden((n, von) => console.log(`${n}/${von} Pakete`))); }
    catch (e) {
      if (!brauchbar) throw e;
      console.log(`::warning::${e.message}. Die bisherigen Daten bleiben online.`);
      if (alter > WARNUNG_AB) process.exitCode = 1; // roter Lauf: GitHub meldet sich per Mail
      was = ereignis === 'schedule' ? 'nichts' : 'behalten';
    }
  }
  if (was === 'behalten') await writeFile(ziel, JSON.stringify(online.messungen ? online : nachruesten(online, (await messwerteLaden(orte)).stationen)));
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `veroeffentlichen=${was !== 'nichts'}\n`);
}
