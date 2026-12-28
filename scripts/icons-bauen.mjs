// Zeichnet das App-Symbol (wie public/icon.svg) als PNG für den Startbildschirm. Ohne Zusatzprogramme.
import { writeFile } from 'node:fs/promises';
import { deflateSync, crc32 } from 'node:zlib';

const FLAECHEN = [
  [[0x84, 0xb9, 0xf3], [[4, 25], [13, 9], [18, 17], [21, 13], [28, 25]]],
  [[255, 255, 255], [[13, 9], [17.4, 16], [14.8, 15], [12.8, 17], [10.2, 14.6]]],
];
const GRUND = [0x12, 0x30, 0x4f], GROESSE = 0.78, FEIN = 4; // Motiv verkleinert, weil Handys die Ecken abrunden
const drin = (x, y, p) => p.reduce((d, [x1, y1], i) => { const [x2, y2] = p[(i + 1) % p.length]; return (y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !d : d; }, false);
function png(n) {
  const roh = Buffer.alloc(n * (n * 3 + 1));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const summe = [0, 0, 0];
    for (let a = 0; a < FEIN * FEIN; a++) {
      const u = (((x + ((a % FEIN) + 0.5) / FEIN) / n) * 32 - 16) / GROESSE + 16, v = (((y + (Math.floor(a / FEIN) + 0.5) / FEIN) / n) * 32 - 16) / GROESSE + 17;
      const f = FLAECHEN.findLast(([, p]) => drin(u, v, p))?.[0] ?? GRUND;
      f.forEach((w, i) => { summe[i] += w; });
    }
    summe.forEach((w, i) => { roh[y * (n * 3 + 1) + 1 + x * 3 + i] = Math.round(w / (FEIN * FEIN)); });
  }
  const teil = (art, d) => { const k = Buffer.concat([Buffer.from(art), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc32(k)); return Buffer.concat([l, k, c]); };
  const kopf = Buffer.alloc(13); kopf.writeUInt32BE(n, 0); kopf.writeUInt32BE(n, 4); kopf[8] = 8; kopf[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), teil('IHDR', kopf), teil('IDAT', deflateSync(roh, { level: 9 })), teil('IEND', Buffer.alloc(0))]);
}
for (const n of [180, 192, 512]) await writeFile(new URL(`../public/icons/symbol-${n}.png`, import.meta.url), png(n));
