import test from 'node:test';
import assert from 'node:assert/strict';
import { startwert, fortschreiben } from '../public/schneehoehe.js';
import { schneeUnsicher, kennzahlen } from '../public/auswertung.js';

const station = (km, hoehe, cm) => ({ name: `S${km}`, quelle: 'Test', lat: 46.5 + km / 111.2, lon: 8, hoehe, cm, zeit: '2026-12-28T07:00:00Z' });
const ort = { lat: 46.5, lon: 8, hoehe: 1500 };

test('Messung am Ort schlägt die Nachbarn', () => {
  const m = startwert(ort, [station(0.5, 1510, 5), station(12, 1500, 60), station(15, 1600, 70)]);
  assert.equal(m.vorOrt, true);
  assert.equal(m.station.cm, 5);
  assert.ok(m.cm < 12, `${m.cm} cm`);
});
test('Ohne Station am Ort zählt die Höhenlage', () => {
  const s = [station(10, 1300, 10), station(12, 1700, 50), station(14, 1500, 30)];
  const tief = startwert({ ...ort, hoehe: 1300 }, s), hoch = startwert({ ...ort, hoehe: 1700 }, s);
  assert.equal(tief.vorOrt, false);
  assert.ok(hoch.cm > tief.cm + 20);
});
test('Keine Station in Reichweite ergibt keine Schätzung', () => {
  assert.equal(startwert(ort, []), null);
  assert.equal(startwert(ort, [station(65, 1500, 40), station(5, 2900, 200)]), null);
});
test('Fortschreiben: Neuschnee dazu, Tauen weg, nie unter null, Lücken bleiben Lücken', () => {
  const kalt = fortschreiben(20, { schnee: [9, 10, 0], regen: [0, 0, 0], temp: [-3, -3, -3] }, 1);
  assert.deepEqual(kalt, [20, 28, 28]);
  assert.ok(fortschreiben(20, { schnee: [0, 0], regen: [0, 30], temp: [5, 9] }, 1)[1] < 20);
  assert.equal(fortschreiben(1, { schnee: [0, 0], regen: [0, 90], temp: [9, 9] }, 4)[1], 0);
  assert.deepEqual(fortschreiben(20, { schnee: [0, null], regen: [0, null], temp: [0, null] }, 1), [20, null]);
});
test('Unsicher nur, wenn Spielschnee möglich, aber nicht sicher ist', () => {
  const mess = (streuung, vorOrt = false) => ({ streuung, vorOrt });
  assert.equal(schneeUnsicher(12, mess(10)), true);
  assert.equal(schneeUnsicher(12, mess(10, true)), false);
  assert.equal(schneeUnsicher(60, mess(20)), false);
  assert.equal(schneeUnsicher(0, mess(1)), false);
  assert.equal(schneeUnsicher(5, null, { cm: 5, von: 0, bis: 30 }), true);
  assert.equal(schneeUnsicher(0, null, { cm: 0, von: 0, bis: 0 }), false);
  assert.equal(schneeUnsicher(10, null, { cm: 0, von: 0, bis: 0 }), true); // erst mit dem Neuschnee knapp genug
  assert.equal(schneeUnsicher(40, null, { cm: 0, von: 0, bis: 0 }), false);
});
test('Geschätzter Schnee gibt weniger Kinderpunkte als gemessener', () => {
  const o = mess => kennzahlen({ mess, w: { schnee: [[0]], regen: [[0]], sonne: [[6]], temp: [[-2]], decke: [[25]] } }, [0]).punkte;
  assert.ok(o({ streuung: 20, vorOrt: false }) < o({ streuung: 20, vorOrt: true }));
});
