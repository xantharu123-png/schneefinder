// Wie hoch stehen die Berge rings um einen Punkt? Läuft im Browser und in Node.
// Höhendaten: Terrain Tiles auf AWS (Mapzen/Tilezen)
import { VON, BIS, SCHRITT } from './sonne.js';

// Bis zu dieser Entfernung in m gilt diese Kachelstufe (11: Punkte alle 50 m, 9: alle 200 m)
export const FEIN = [[4000, 11], [15_000, 10], [60_000, 8]], GROB = [[15_000, 9], [60_000, 8]];
const ERDE = 6_371_000, rad = Math.PI / 180;

async function pngLesen(puffer) { // nur was die Kacheln brauchen: 8 Bit, RGB oder RGBA, nicht verschachtelt
  const b = new Uint8Array(puffer), sicht = new DataView(puffer), teile = []; let p = 8, breite, hoehe, kanaele;
  while (p < b.length) {
    const n = sicht.getUint32(p), typ = String.fromCharCode(...b.subarray(p + 4, p + 8)), d = p + 8; p += n + 12;
    if (typ === 'IHDR') {
      breite = sicht.getUint32(d); hoehe = sicht.getUint32(d + 4); kanaele = { 2: 3, 6: 4 }[b[d + 9]];
      if (b[d + 8] !== 8 || !kanaele || b[d + 12]) throw new Error('unbekanntes PNG-Format');
    } else if (typ === 'IDAT') teile.push(b.subarray(d, d + n));
  }
  const roh = new Uint8Array(await new Response(new Blob(teile).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const z = breite * kanaele, aus = new Uint8Array(z * hoehe);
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
    const { breite, kanaele, aus } = await pngLesen(await r.arrayBuffer()), h = new Int16Array(breite * breite);
    for (let i = 0; i < h.length; i++) h[i] = Math.max(0, Math.round(aus[i * kanaele] * 256 + aus[i * kanaele + 1] + aus[i * kanaele + 2] / 256 - 32768));
    kacheln.set(k, h); return;
  } catch (e) { if (versuch === 3) { kacheln.delete(k); throw e; } await new Promise(f => setTimeout(f, versuch * 1500)); }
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
export const versetzt = (lat, lon, d, az) => [lat + (d / ERDE) * Math.cos(az * rad) / rad, lon + (d / ERDE) * Math.sin(az * rad) / rad / Math.cos(lat * rad)];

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

export const kachelZahl = () => kacheln.size;
