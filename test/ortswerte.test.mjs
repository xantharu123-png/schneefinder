import test from 'node:test';
import assert from 'node:assert/strict';
import { DIENSTE, GROESSEN, ortFertig, ortLaden, werteJeDienst, sonneMax } from '../public/ortswerte.js';
import { kennzahlen } from '../public/auswertung.js';

const tage = ['2027-01-01', '2027-01-02'];
const roh = { snowfall_sum: [3, 10], rain_sum: [0, 0], sunshine_duration: [0, 28_800], temperature_2m_max: [-2, -2], snow_depth_mean: [0.9, 0.9] };
const tag = dienste => ({ time: tage, ...Object.fromEntries(dienste.flatMap(d => Object.values(GROESSEN).map(([f]) => [`${f}_${d}`, roh[f]]))) });

test('Schnee am Boden startet bei der Messung, fehlende Dienste bleiben leer', () => {
  const w = werteJeDienst(tag(['a']), ['a', 'fehlt'], 20, { lat: 47, lon: 9, hoehe: 1800 }, [1, 0.5]);
  assert.deepEqual(w.decke, [[20, 28], null]);
  assert.deepEqual([w.schnee[1], w.sonne[1]], [null, null]);
  assert.ok(w.temp[0][0] > -1 && w.sonne[0][1] > 2 && w.sonne[0][1] < 3.5); // Höhe und Bergschatten eingerechnet
  assert.deepEqual(werteJeDienst(tag(['a']), ['a'], null, { lat: 47, lon: 9, hoehe: 1800 }, [1, 1]).decke, [[90, 90]]);
});

test('Hinweis auf höchstens mögliche Sonne nur bei spürbarem Bergschatten', () => {
  assert.equal(sonneMax({ lat: 47, lon: 9 }, tage, [0.95, 0.95]), undefined);
  assert.ok(Math.abs(sonneMax({ lat: 47, lon: 9 }, tage, [0.5, 0.5])[0] - 3.9) < 0.2);
});

test('Ein gesuchter Ort wird für dieselben Tage geladen, auch wenn die Höhendaten fehlen', async t => {
  const gefragt = [];
  t.mock.method(globalThis, 'fetch', async u => {
    gefragt.push(String(u));
    if (!String(u).includes('open-meteo')) return new Response('', { status: 403 });
    return Response.json({ elevation: 522, daily: tag(DIENSTE.map(d => d.id)) });
  });
  t.mock.method(globalThis, 'setTimeout', f => { queueMicrotask(f); return 0; });
  const messung = { name: 'Nahe', quelle: 'SLF', lat: 46.17, lon: 7.19, hoehe: 530, cm: 4, zeit: '2027-01-01T07:00:00Z' };
  const o = await ortLaden({ id: 1, name: 'Saillon', lat: 46.17, lon: 7.188 }, tage, [messung]);
  const url = new URL(gefragt.find(u => u.includes('open-meteo')));
  assert.deepEqual([url.searchParams.get('start_date'), url.searchParams.get('end_date'), url.searchParams.get('models').split(',').length], [tage[0], tage[1], 7]);
  assert.deepEqual([o.hoehe, o.ohneSchatten, o.mess.cm, o.mess.vorOrt], [522, true, 4, true]);
  assert.equal(kennzahlen(o, [0, 1]).schnee, 13);
});

test('Talort ohne Messstation: Schnee aus der Höhe zählt nicht mit', () => {
  const d = tag(DIENSTE.map(x => x.id)); // wie Saillon am 28.12.2026: Zwei Modelle melden Schnee der Berge ringsum
  DIENSTE.forEach((x, i) => { d[`snow_depth_mean_${x.id}`] = i < 2 ? [0.4, 0.7] : [0, 0.5]; d[`snowfall_sum_${x.id}`] = [0, 0]; });
  const o = ortFertig({ lat: 46.17, lon: 7.19, hoehe: 466 }, d, [], [1, 1]), k = kennzahlen(o, [1]);
  assert.deepEqual([o.mess, o.modell, k.decke, k.unsicher], [null, { cm: 0, von: 0, bis: 40 }, 0, true]);
});
