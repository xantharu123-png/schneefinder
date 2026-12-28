// Ermittelt für die Wintersperren (paesse-liste.txt) die genaue Lage auf der Strasse und schreibt daten/paesse.json.
// Nur nötig, wenn die Liste ändert. Quelle: OpenStreetMap (ODbL).
import { readFile, writeFile } from 'node:fs/promises';
import { entfernung } from '../public/auswertung.js';

const zwischenspeicher = process.argv[2]; // optional: bereits geladene Passpunkte
const frage = '[out:json][timeout:50];(node["mountain_pass"="yes"]["name"](43.4,5.4,47.9,14.6);node["mountain_pass"="yes"]["name"](42.3,-0.8,43.2,2.6););out;';
const punkte = zwischenspeicher ? JSON.parse(await readFile(zwischenspeicher, 'utf8'))
  : (await (await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: frage }), headers: { 'user-agent': 'Schneefinder/1.0' } })).json())
    .elements.map(x => ({ n: x.tags.name, de: x.tags['name:de'], alt: x.tags.alt_name, ele: x.tags.ele, lat: x.lat, lon: x.lon }));
const norm = s => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const paesse = [];
for (const zeile of (await readFile(new URL('paesse-liste.txt', import.meta.url), 'utf8')).split(/\r?\n/)) {
  if (!zeile.trim() || zeile.startsWith('#')) continue;
  const [name, hoehe, lage, suche = name] = zeile.split('|').map(s => s.trim()), [lat, lon] = lage.split(',').map(Number);
  const k = punkte.filter(p => suche.split(';').some(s => norm(`${p.n} ${p.de} ${p.alt}`).includes(norm(s)))).map(p => ({ p, d: entfernung(p, { lat, lon }), dh: Math.abs((parseInt(p.ele) || +hoehe) - hoehe) }))
    .filter(x => x.d < 9 && x.dh < 90).sort((a, b) => a.d + a.dh / 20 - b.d - b.dh / 20)[0];
  const ort = k ? { lat: k.p.lat, lon: k.p.lon } : { lat, lon };
  // Auf die nächste Strasse setzen
  const s = (await (await fetch(`https://router.project-osrm.org/nearest/v1/driving/${ort.lon},${ort.lat}`, { headers: { 'user-agent': 'Schneefinder/1.0' } })).json()).waypoints?.[0];
  await new Promise(r => setTimeout(r, 1000));
  console.log(`${k ? 'ok   ' : 'FEHLT'} ${name.padEnd(24)} ${k ? `${k.p.n} ${k.p.ele ?? '?'} m, ${k.d.toFixed(1)} km` : ''} | Strasse «${s?.name}» ${Math.round(s?.distance)} m entfernt`);
  if (s && s.distance < 400) paesse.push({ name, lat: +s.location[1].toFixed(5), lon: +s.location[0].toFixed(5) });
}
await writeFile(new URL('../daten/paesse.json', import.meta.url), '[\n' + paesse.map(p => JSON.stringify(p)).join(',\n') + '\n]\n');
console.log(`${paesse.length} Pässe gespeichert`);
