// Sucht zu jedem Ort aus orte-liste.txt die Koordinaten und schreibt daten/orte.json.
// Bei mehreren Treffern gewinnt der, dessen Höhe am besten zur Angabe in der Liste passt.
// Bereits gefundene Orte werden übernommen; "npm run orte -- --neu" sucht alle neu.
import { readFile, writeFile } from 'node:fs/promises';

const ZIEL = new URL('../daten/orte.json', import.meta.url);
const GLEICHZEITIG = 8;
const zeilen = (await readFile(new URL('orte-liste.txt', import.meta.url), 'utf8'))
  .split(/\r?\n/).filter(z => z.trim() && !z.startsWith('#'));
const bekannt = new Map();
if (!process.argv.includes('--neu')) {
  try { for (const o of JSON.parse(await readFile(ZIEL, 'utf8'))) bekannt.set(`${o.name}|${o.land}`, o); } catch { /* erste Ausführung */ }
}
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Die Ortsdatenbank übersetzt "Nouvelle-Aquitaine" fälschlich mit "Neuguitanien".
const region = s => (s === 'Neuguitanien' ? 'Nouvelle-Aquitaine' : (s ?? '').replace(/^Kanton /, ''));
const probleme = [];

async function sucheOrt(zeile) {
  const [name, land, art, hoeheText, suchen = name, wunschRegion = ''] = zeile.split('|').map(s => s.trim());
  const alt = bekannt.get(`${name}|${land}`);
  if (alt && alt.region.includes(wunschRegion)) return { ...alt, art, region: region(alt.region) };
  const soll = Number(hoeheText), namen = suchen.split(';'), treffer = [];
  for (const n of namen) {
    const antwort = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(n)}&count=50&language=de&countryCode=${land}`);
    if (!antwort.ok) throw new Error(`Ortssuche: HTTP ${antwort.status} bei ${name}`);
    treffer.push(...((await antwort.json()).results ?? []).filter(t => t.country_code === land && t.elevation < 9000 && (t.admin1 ?? '').includes(wunschRegion)));
  }
  const gleich = [name, ...namen].map(norm);
  const wert = t => Math.abs(t.elevation - soll) + (gleich.includes(norm(t.name)) ? 0 : 150) - Math.min(100, (t.population ?? 0) / 1000);
  const t = treffer.sort((a, b) => wert(a) - wert(b))[0];
  if (!t) { probleme.push(`NICHT GEFUNDEN  ${name} (${land})`); return null; }
  if (Math.abs(t.elevation - soll) > 150) probleme.push(`HÖHE PASST NICHT  ${name}: Liste ${soll} m, gefunden ${t.elevation} m (${t.name}, ${t.admin1})`);
  if (suchen !== name) console.log(`${name} -> ${t.name}, ${t.admin1}, ${t.elevation} m`);
  return { name, land, art, region: region(t.admin1), hoehe: Math.round(t.elevation), lat: +t.latitude.toFixed(4), lon: +t.longitude.toFixed(4) };
}

const ergebnis = new Array(zeilen.length);
let naechste = 0;
await Promise.all(Array.from({ length: GLEICHZEITIG }, async () => {
  while (naechste < zeilen.length) { const i = naechste++; ergebnis[i] = await sucheOrt(zeilen[i]); }
}));
const orte = ergebnis.filter(Boolean).map((o, id) => ({ ...o, id }));
await writeFile(ZIEL, '[\n' + orte.map(o => JSON.stringify(o)).join(',\n') + '\n]\n');
console.log(`${orte.length} von ${zeilen.length} Orten gespeichert.`);
for (const p of probleme) console.log(p);
