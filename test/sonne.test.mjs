import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sonnenstand, sonnenbahn, freieStunden, anteilFrei, anteilAm, sonneAngleichen, tempAngleichen, VON, BIS, SCHRITT, STUETZEN } from '../scripts/sonne.mjs';

const N = (BIS - VON) / SCHRITT + 1, nah = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} statt ${b}`);

test('Sonnenstand über Zürich stimmt mittags im Winter und im Sommer', () => {
  const w = sonnenstand(Date.UTC(2026, 11, 21, 11, 24), 47.38, 8.54), s = sonnenstand(Date.UTC(2026, 5, 21, 11, 28), 47.38, 8.54);
  nah(w.hoehe, 19.2, 0.2); nah(w.richtung, 180, 1.5); nah(s.hoehe, 66.1, 0.2);
  assert.ok(sonnenstand(Date.UTC(2026, 11, 21, 8), 47.38, 8.54).richtung < 150);
  nah(freieStunden('2026-12-21', 47.38, 8.54), 7.6, 0.3); nah(freieStunden('2026-06-21', 47.38, 8.54), 15.2, 0.4);
});

test('Berge nehmen Sonne weg, je nach Richtung', () => {
  const bahn = sonnenbahn('2026-12-21', 47, 9), rundum = h => Array(N).fill(h);
  assert.equal(anteilFrei(bahn, rundum(0)), 1);
  assert.equal(anteilFrei(bahn, rundum(40)), 0);
  const nurOsten = rundum(0).map((_, i) => (VON + i * SCHRITT < 180 ? 40 : 0));
  nah(anteilFrei(bahn, nurOsten), 0.5, 0.05);
});

test('Schattenanteil: Dezember und Juni an den Enden, Frühling und Herbst gespiegelt', () => {
  const a = Array.from({ length: STUETZEN }, (_, i) => i);
  assert.equal(anteilAm('2026-12-21', a), 0); assert.equal(anteilAm('2027-01-05', a), 1.5); assert.equal(anteilAm('2026-12-11', a), 1);
  nah(anteilAm('2026-06-21', a), 18, 0.3); nah(anteilAm('2026-03-01', a), anteilAm('2026-10-12', a), 0.01);
});

test('Sonne wird nie mehr, als die Berge zulassen, und mehr Prognose heisst nie weniger Sonne', () => {
  const v = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(h => sonneAngleichen(h, 8, 0.5));
  v.forEach((x, i) => { assert.ok(x >= 0 && x <= 4); if (i) assert.ok(x >= v[i - 1]); });
  assert.equal(sonneAngleichen(null, 8, 1), null); assert.equal(sonneAngleichen(5, 8, 0), 0);
});

test('Temperatur: in der Höhe wärmer, im Wintertal kaum verändert', () => {
  nah(tempAngleichen(-5, 1800, '2027-01-02'), -3.5, 0.1); nah(tempAngleichen(2, 500, '2027-01-02'), 1.9, 0.1);
  nah(tempAngleichen(20, 500, '2027-07-02'), 20.9, 0.1); assert.equal(tempAngleichen(null, 500, '2027-07-02'), null);
});

test('Für jeden Ort und jedes Kartenfeld gibt es Schattenwerte', async () => {
  const [orte, raster, s] = await Promise.all(['orte', 'raster', 'schatten'].map(async n => JSON.parse(await readFile(new URL(`../daten/${n}.json`, import.meta.url), 'utf8'))));
  assert.equal(s.raster.length, raster.punkte.length); assert.equal(Object.keys(s.orte).length, orte.length);
  for (const a of [...orte.map(o => s.orte[o.id]), ...s.raster]) assert.ok(a?.length === STUETZEN && a.every(x => x >= 0 && x <= 1));
});
