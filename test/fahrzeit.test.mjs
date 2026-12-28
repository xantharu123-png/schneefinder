import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { passAufRoute, istWinter, fahrzeiten } from '../public/fahrzeit.js';
import { grundlage } from '../scripts/fahrt-bauen.mjs';

test('Pass auf der Route wird erkannt, ein Pass abseits nicht', () => {
  // Zürich–Oberwald: 127 min direkt, über den ersten Pass genauso lang, über den zweiten 40 min länger
  assert.equal(passAufRoute(7620, [6000, 6000], [1630, 4020]), 0);
  assert.equal(passAufRoute(7620, [6000, 6000], [2500, 4020]), -1);
});
test('Der Pass mit dem kleinsten Umweg gewinnt, unbekannte Zeiten zählen nicht', () => {
  assert.equal(passAufRoute(7200, [3600, 3000, null], [3650, 4210, 0]), 1);
});
test('Winter dauert von November bis Mai', () => {
  assert.deepEqual([0, 4, 5, 9, 10].map(m => istWinter(new Date(2026, m, 15))), [true, true, false, false, true]);
});
test('fahrt.json passt zu Orten, Parkorten und Pässen (sonst: npm run fahrt)', async () => {
  const f = JSON.parse(await readFile(new URL('../public/data/fahrt.json', import.meta.url))), g = await grundlage();
  assert.equal(f.kennung, g.kennung);
  assert.equal(f.sekunden.length, g.paesse.length);
  assert.ok(f.sekunden.every(z => z.length === g.ziele.length));
});

test('Winterroute: Ausfall wird beim nächsten Mal nachgeholt, Bekanntes nicht neu abgefragt', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-10T12:00:00Z') });
  const echt = globalThis.fetch, lager = new Map(); let ausfall = true; const rufe = { tabelle: 0, route: 0 };
  globalThis.localStorage = { getItem: k => lager.get(k) ?? null, setItem: (k, v) => lager.set(k, v) };
  const antwort = d => ({ ok: true, status: 200, json: async () => d });
  // Ziel 0 liegt frei (60 min), Ziel 1 hinter dem Pass (100 min = 50 bis zum Pass + 50 danach)
  globalThis.fetch = async u => {
    u = String(u);
    if (u === 'data/fahrt.json') return antwort({ kennung: 'x', paesse: [{ name: 'Testpass', lat: 46.5, lon: 8.4 }], ziele: [{ lat: 47, lon: 8 }, { lat: 46, lon: 8 }], hinweise: { 0: { parkort: 'Tal', weiter: 'Zug' } }, sekunden: [[9000, 3000]] });
    if (u.includes('/table/')) { rufe.tabelle++; return antwort({ code: 'Ok', durations: [[3600, 6000, 3000]] }); }
    rufe.route++;
    if (ausfall) throw new Error('kein Netz');
    return antwort({ trip: { summary: { time: 9000 }, legs: [{ maneuvers: [{ type: 28, street_names: ['Autoverlad Test'] }] }] } });
  };
  try {
    let letzter; const melde = e => { letzter = structuredClone(e); };
    await fahrzeiten({ lat: 47.4, lon: 8.5 }, melde);
    assert.deepEqual(letzter.minuten, { 0: 60 });
    ausfall = false;
    await fahrzeiten({ lat: 47.4, lon: 8.5 }, melde);
    assert.deepEqual(letzter.minuten, { 0: 60, 1: 150 });
    assert.deepEqual(letzter.hinweis[1], { pass: 'Testpass', verlad: ['Autoverlad Test'] });
    assert.equal(letzter.hinweis[0].parkort, 'Tal');
    await fahrzeiten({ lat: 47.4, lon: 8.5 }, melde);
    assert.deepEqual(rufe, { tabelle: 1, route: 2 });
  } finally { globalThis.fetch = echt; delete globalThis.localStorage; }
});
