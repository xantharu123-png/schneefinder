// Baut das Punktraster für die farbige Kartenfläche und die Länderumrisse.
// Nur nötig, wenn Länder oder Rasterweite ändern.
import { readFile, writeFile } from 'node:fs/promises';
import { feature } from 'topojson-client';

const LAENDER = { 756: 'CH', 438: 'LI', '040': 'AT', 276: 'DE', 380: 'IT', 250: 'FR' };
const RAHMEN = { west: -5.25, ost: 18.9, sued: 36.5, nord: 55.2 };
const SCHRITT = { lat: 0.3, lon: 0.42 }; // rund 33 km

const topo = JSON.parse(await readFile(new URL('../node_modules/world-atlas/countries-10m.json', import.meta.url), 'utf8'));
const inEuropa = ring => ring.some(([x, y]) => x > RAHMEN.west && x < RAHMEN.ost && y > 35 && y < 56);
const rund = p => [+p[0].toFixed(3), +p[1].toFixed(3)];
const features = feature(topo, topo.objects.countries).features.filter(f => LAENDER[f.id]).map(f => {
  const polygone = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).filter(p => inEuropa(p[0]));
  return { type: 'Feature', properties: { land: LAENDER[f.id] }, geometry: { type: 'MultiPolygon', coordinates: polygone.map(p => p.map(r => r.map(rund))) } };
});

const imRing = (x, y, r) => {
  let drin = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) drin = !drin;
  }
  return drin;
};
const imLand = (x, y) => features.some(f => f.geometry.coordinates.some(p => imRing(x, y, p[0]) && !p.slice(1).some(l => imRing(x, y, l))));

const zeilen = Math.floor((RAHMEN.nord - RAHMEN.sued) / SCHRITT.lat) + 1;
const spalten = Math.floor((RAHMEN.ost - RAHMEN.west) / SCHRITT.lon) + 1;
const punkte = []; // [Zeile, Spalte]
for (let z = 0; z < zeilen; z++) for (let s = 0; s < spalten; s++) {
  const y = RAHMEN.sued + z * SCHRITT.lat, x = RAHMEN.west + s * SCHRITT.lon;
  const dy = SCHRITT.lat * 0.35, dx = SCHRITT.lon * 0.35;
  if ([[0, 0], [dx, dy], [-dx, dy], [dx, -dy], [-dx, -dy]].some(([a, b]) => imLand(x + a, y + b))) punkte.push([z, s]);
}
await writeFile(new URL('../daten/raster.json', import.meta.url), JSON.stringify({ rahmen: RAHMEN, schritt: SCHRITT, zeilen, spalten, punkte }));
await writeFile(new URL('../public/data/laender.geojson', import.meta.url), JSON.stringify({ type: 'FeatureCollection', features }));
console.log(`Raster: ${zeilen} x ${spalten}, ${punkte.length} Punkte im Gebiet; Länder: ${features.map(f => f.properties.land).join(', ')}`);
