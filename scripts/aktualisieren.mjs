// Läuft bei GitHub: entscheidet, ob neue Wetterdaten nötig sind, und legt sie für die Veröffentlichung bereit.
// SEITE: Adresse der Online-App. EREIGNIS: schedule, push oder workflow_dispatch. NEU=true erzwingt neue Daten.
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { wetterLaden } from './wetter-laden.mjs';

const STUNDE = 3600_000;
// Zwischen zwei geplanten Abrufen liegen Ersatztermine. Sind die Daten jünger als 4,5 Stunden, war der letzte Abruf erfolgreich.
const FRISCH = { schedule: 4.5 * STUNDE, push: 12 * STUNDE, workflow_dispatch: 0 };
const WARNUNG_AB = 24 * STUNDE;

// Online-Daten passen nur, wenn dieselben Orte und Rasterpunkte darin stehen, dazu die Messungen für die Ortssuche.
export function passt(online, orte, raster) {
  const kern = o => [o.id, o.name, o.land, o.hoehe, o.lat, o.lon].join('|');
  return online?.orte?.map(kern).join() === orte.map(kern).join() && online.raster?.punkte?.length === raster.punkte.length && Array.isArray(online.messungen);
}
export function entscheiden({ ereignis, alter, brauchbar, erzwingen }) {
  if (erzwingen || !brauchbar || alter >= (FRISCH[ereignis] ?? 0)) return 'laden';
  return ereignis === 'schedule' ? 'nichts' : 'behalten';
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
  if (was === 'behalten') await writeFile(ziel, JSON.stringify(online));
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `veroeffentlichen=${was !== 'nichts'}\n`);
}
