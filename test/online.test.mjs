import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { entscheiden, nachruesten, passt } from '../scripts/aktualisieren.mjs';

const H = 3600_000, e = (ereignis, stunden, mehr) => entscheiden({ ereignis, alter: stunden * H, brauchbar: true, erzwingen: false, ...mehr });
test('Geplante Läufe: Haupttermin lädt, Ersatztermin nur nach einem Ausfall', () => {
  assert.equal(e('schedule', 8), 'laden');
  assert.equal(e('schedule', 2), 'nichts');
  assert.equal(e('schedule', 10), 'laden');
});
test('Code-Änderung behält frische Daten, ohne passende Daten wird geladen', () => {
  assert.equal(e('push', 3), 'behalten');
  assert.equal(e('push', 3, { brauchbar: false }), 'laden');
  assert.equal(e('push', 3, { erzwingen: true }), 'laden');
  assert.equal(e('workflow_dispatch', 1), 'laden');
});
test('Online-Daten passen nur zu denselben Orten', () => {
  const orte = [{ id: 0, name: 'Arosa', land: 'CH', hoehe: 1775, lat: 46.8, lon: 9.7 }], raster = { punkte: [[0, 0]] };
  assert.equal(passt({ orte: [{ ...orte[0], w: {} }], raster }, orte, raster), true);
  assert.equal(passt({ orte: [{ ...orte[0], hoehe: 1800 }], raster }, orte, raster), false);
  assert.equal(passt(null, orte, raster), false);
});
test('Alle Dateien für den Offline-Betrieb und das Handy-Symbol sind da', async () => {
  const wurzel = new URL('../public/', import.meta.url), sw = await readFile(new URL('sw.js', wurzel), 'utf8');
  const teile = [...sw.match(/const TEILE = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]).filter(t => t !== './' && t !== 'data/wetter.json');
  const manifest = JSON.parse(await readFile(new URL('manifest.webmanifest', wurzel), 'utf8'));
  assert.ok(teile.length > 8);
  for (const t of [...teile, ...manifest.icons.map(i => i.src), 'icons/symbol-180.png']) await access(new URL(t, wurzel));
});
test('Alte Online-Daten lassen sich ohne neuen Abruf ergänzen', () => {
  const w = { schnee: [[0, 0], [0, 10]], regen: [[0, 0], [0, 0]], sonne: [[1, 1], [1, 1]], temp: [[0, 0], [0, 0]], decke: [[0, 60], [0, 40]] };
  const neu = nachruesten({ tage: ['2027-01-01', '2027-01-02'], orte: [{ id: 0, hoehe: 480, mess: null, w }, { id: 1, hoehe: 480, mess: { cm: 5 }, w }] }, [{ name: 'S', quelle: 'SLF', lat: 1, lon: 2, hoehe: 3, cm: 4, zeit: 'z', mehr: 1 }]);
  assert.deepEqual(neu.orte[0].w.decke, [[0, 0], [0, 8]]);
  assert.deepEqual(neu.orte[0].modell, { cm: 0, von: 0, bis: 0 });
  assert.equal(neu.orte[1].w, w);
  assert.deepEqual(neu.messungen, [{ name: 'S', quelle: 'SLF', lat: 1, lon: 2, hoehe: 3, cm: 4, zeit: 'z' }]);
});
