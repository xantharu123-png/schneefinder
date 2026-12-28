// Berechnet einmalig, wie viel Sonne die Berge jedem Ort und jedem Kartenfeld wegnehmen, und schreibt daten/schatten.json.
// Höhendaten: Terrain Tiles auf AWS (Mapzen/Tilezen). Neu nötig, wenn sich Orte oder Raster ändern: npm run sonne
import { readFile, writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { VON, BIS, SCHRITT, STUETZEN, sonnenbahn, anteilFrei } from './sonne.mjs';

// Bis zu dieser Entfernung in m gilt diese Kachelstufe (11: Punkte alle 50 m, 9: alle 200 m)
export const FEIN = [[4000, 11], [15_000, 10], [60_000, 8]], GROB = [[15_000, 9], [60_000, 8]];
const ERDE = 6_371_000, rad = Math.PI / 180;

export function pngLesen(b) { // nur was die Kacheln brauchen: 8 Bit, RGB oder RGBA, nicht verschachtelt
  let p = 8, breite, hoehe, kanaele; const teile = [];
  while (p < b.length) {
    const n = b.readUInt32BE(p), typ = b.toString('latin1', p + 4, p + 8), d = b.subarray(p + 8, p + 8 + n); p += n + 12;
    if (typ === 'IHDR') {
      breite = d.readUInt32BE(0); hoehe = d.readUInt32BE(4); kanaele = { 2: 3, 6: 4 }[d[9]];
      if (d[8] !== 8 || !kanaele || d[12]) throw new Error('unbekanntes PNG-Format');
    } else if (typ === 'IDAT') teile.push(d);
  }
  const roh = inflateSync(Buffer.concat(teile)), z = breite * kanaele, aus = Buffer.alloc(z * hoehe);
  for (let y = 0; y < hoehe; y++) {
    const filter = roh[y * (z + 1)];
    for (let x = 0; x < z; x++) {
      const i = y * z + x, l = x >= kanaele ? aus[i - kanaele] : 0, o = y ? aus[i - z] : 0, lo = x >= kanaele && y ? aus[i - z - kanaele] : 0;
      let v = 0;
      if (filter === 1) v = l; else if (filter === 2) v = o; else if (filter === 3) v = (l + o) >> 1;
      else if (filter === 4) { const q = l + o - lo, a = Math.abs(q - l), c = Math.abs(q - o), e = Math.abs(q - lo); v = a <= c && a <= e ? l : c <= e ? o : lo; }
      aus[i] = roh[y * (z + 1) + 1 + x] + v;
    }
  }
  return { breite, kanaele, aus };
}

const kacheln = new Map();
async function kachelLaden(k) {
  for (let versuch = 1; ; versuch++) try {
    const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${k}.png`, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`Höhendaten: HTTP ${r.status}`);
    const { breite, kanaele, aus } = pngLesen(Buffer.from(await r.arrayBuffer())), h = new Int16Array(breite * breite);
    for (let i = 0; i < h.length; i++) h[i] = Math.max(0, Math.round(aus[i * kanaele] * 256 + aus[i * kanaele + 1] + aus[i * kanaele + 2] / 256 - 32768));
    kacheln.set(k, h); return;
  } catch (e) { if (versuch === 4) throw e; await new Promise(f => setTimeout(f, versuch * 2000)); }
}
function hoehe(lat, lon, z, fehlt) { // zwischen den vier Nachbarpunkten gemittelt; fehlende Kacheln werden gemeldet
  const n = 256 * 2 ** z, s = Math.sin(lat * rad);
  const px = ((lon + 180) / 360) * n - 0.5, py = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - 0.5, x = Math.floor(px), y = Math.floor(py), a = px - x, b = py - y;
  const w = (i, j) => {
    const k = `${z}/${i >> 8}/${j >> 8}`, h = kacheln.get(k);
    if (h instanceof Int16Array) return h[(j & 255) * 256 + (i & 255)];
    fehlt.add(k); return 0;
  };
  return (w(x, y) * (1 - a) + w(x + 1, y) * a) * (1 - b) + (w(x, y + 1) * (1 - a) + w(x + 1, y + 1) * a) * b;
}
const versetzt = (lat, lon, d, az) => [lat + (d / ERDE) * Math.cos(az * rad) / rad, lon + (d / ERDE) * Math.sin(az * rad) / rad / Math.cos(lat * rad)];

function winkelUm([lat, lon], stufen, fehlt) {
  const fein = stufen[0][1], start = fein === 11 ? 100 : 300, hier = hoehe(lat, lon, fein, fehlt) + 2, aus = [];
  for (let az = VON; az <= BIS; az += SCHRITT) {
    let max = 0;
    for (let d = start; d < 60_000; d += Math.max(start / 2, d * 0.025)) {
      const [la, lo] = versetzt(lat, lon, d, az), h = hoehe(la, lo, stufen.find(([bis]) => d <= bis)[1], fehlt);
      max = Math.max(max, (h - hier - 0.87 * d * d / 2 / ERDE) / d); // mit Erdkrümmung
    }
    aus.push(Math.atan(max) / rad);
  }
  return aus;
}
// Winkel in Grad, um die das Gelände je Himmelsrichtung über die Waagrechte ragt
export async function horizont(punkt, stufen = FEIN) {
  for (;;) {
    const fehlt = new Set(), w = winkelUm(punkt, stufen, fehlt);
    if (!fehlt.size) return w;
    await Promise.all([...fehlt].map(k => { if (!kacheln.has(k)) kacheln.set(k, kachelLaden(k)); return kacheln.get(k); }));
  }
}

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
  await Promise.all(Array.from({ length: 24 }, async () => { while (i < liste.length) { const k = i++; aus[k] = await f(liste[k]); if (++fertig % 200 === 0) melde(`${fertig}/${liste.length}, ${kacheln.size} Kacheln`); } }));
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
