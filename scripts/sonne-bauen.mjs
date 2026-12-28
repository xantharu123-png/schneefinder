// Berechnet einmalig, wie viel Sonne die Berge jedem Ort und jedem Kartenfeld wegnehmen, und schreibt daten/schatten.json.
// Neu nötig, wenn sich Orte oder Raster ändern: npm run sonne
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { STUETZEN, sonnenbahn, anteilFrei } from '../public/sonne.js';
import { FEIN, GROB, horizont, versetzt, kachelZahl } from '../public/gelaende.js';

// Schattenanteile im Mittel über mehrere Punkte: Ein Dorfkern kann im Schatten liegen, die Piste daneben nicht.
export async function schatten({ lat, lon }, punkte, stufen) {
  const bahnen = Array.from({ length: STUETZEN }, (_, i) => sonnenbahn(new Date(Date.UTC(2026, 11, 21 + i * 10)).toISOString().slice(0, 10), lat, lon));
  const winkel = []; for (const p of punkte) winkel.push(await horizont(p, stufen));
  return bahnen.map(b => +(winkel.reduce((s, w) => s + anteilFrei(b, w), 0) / winkel.length).toFixed(2));
}
// Geprüft an 60 Schweizer Stationen: 400 m Umkreis trifft die mögliche Sonnenzeit in Bergtälern im Mittel, 800 m zählt zu viele Schattenhänge mit.
export const umkreis = ({ lat, lon }) => [[lat, lon], ...[0, 90, 180, 270].map(a => versetzt(lat, lon, 400, a))];

export async function alle(liste, f, melde = () => {}) {
  const aus = new Array(liste.length); let i = 0, fertig = 0;
  await Promise.all(Array.from({ length: 24 }, async () => { while (i < liste.length) { const k = i++; aus[k] = await f(liste[k]); if (++fertig % 200 === 0) melde(`${fertig}/${liste.length}, ${kachelZahl()} Kacheln`); } }));
  return aus;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const lies = async p => JSON.parse(await readFile(new URL(p, import.meta.url), 'utf8'));
  const orte = await lies('../daten/orte.json'), raster = await lies('../daten/raster.json'), { lat: dLat, lon: dLon } = raster.schritt;
  const felder = raster.punkte.map(([z, s]) => ({ lat: raster.rahmen.sued + z * dLat, lon: raster.rahmen.west + s * dLon }));
  const [o, r] = await Promise.all([
    alle(orte, x => schatten(x, umkreis(x), FEIN), t => console.log('Orte', t)),
    alle(felder, x => schatten(x, [[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => [x.lat + a * dLat / 4, x.lon + b * dLon / 4]), GROB), t => console.log('Kartenfelder', t)),
  ]);
  await writeFile(new URL('../daten/schatten.json', import.meta.url), `{"orte":{\n${o.map((x, i) => `"${orte[i].id}":${JSON.stringify(x)}`).join(',\n')}\n},"raster":[\n${r.map(x => JSON.stringify(x)).join(',\n')}\n]}\n`);
}
