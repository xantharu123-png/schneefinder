import test from 'node:test';
import assert from 'node:assert/strict';
import { median, vorsichtig, jeDienst, kennzahlen, kinderPunkte, einigkeit, rangliste, wochenende } from '../public/auswertung.js';

const ort = (name, w, mehr = {}) => ({ name, land: 'CH', art: 'berg', ...mehr, w: { schnee: [[0, 0]], regen: [[0, 0]], sonne: [[5, 5]], temp: [[-1, -1]], decke: [[40, 40]], ...w } });

test('Median und vorsichtiger Wert ignorieren fehlende Dienste', () => {
  assert.equal(median([null, 3, 1, 2]), 2);
  assert.equal(median([4, 2]), 3);
  assert.equal(median([null]), null);
  assert.equal(vorsichtig([50, null, 5, 20]), 20);
  assert.equal(vorsichtig([7]), 7);
  assert.equal(vorsichtig([]), null);
});
test('Schnee wird über Tage addiert, Sonne gemittelt, Lücken ergeben null', () => {
  const o = ort('A', { schnee: [[2, 3], [1, null], null], sonne: [[2, 6]] });
  assert.deepEqual(jeDienst(o, 'schnee', [0, 1]), [5, null, null]);
  assert.deepEqual(jeDienst(o, 'schnee', [0]), [2, 1, null]);
  assert.deepEqual(jeDienst(o, 'sonne', [0, 1]), [4]);
});
test('Einigkeit zählt Ja-Stimmen nur unter Diensten mit Daten', () => {
  const k = kennzahlen(ort('A', { schnee: [[5], [0], [2], null] }), [0]);
  assert.deepEqual(einigkeit(k, 'schnee'), { ja: 2, von: 3, text: 'Schneefall' });
});
test('Kinderpunkte: Schnee und Sonne schlagen Regen, grüne Wiese und Schneesturm', () => {
  const p = x => kinderPunkte({ schnee: 0, regen: 0, sonne: 7, temp: -1, decke: 40, tage: 1, ...x });
  assert.equal(p({}), 90);
  assert.ok(p({ regen: 8 }) < p({}));
  assert.ok(p({ decke: 0 }) < 25);
  assert.ok(p({ schnee: 30, sonne: 0 }) < p({ schnee: 5, sonne: 0 }));
  assert.ok(p({ temp: -14 }) < p({}));
});
test('Uneinige Dienste geben weniger Kinderpunkte als einige', () => {
  const w = regen => kennzahlen(ort('A', { schnee: [[0], [0], [0]], regen, sonne: [[5], [5], [5]], temp: [[0], [0], [0]] }), [0]).punkte;
  assert.ok(w([[0], [0], [10]]) < w([[0], [0], [0]]));
});
test('Rangliste filtert nach Land und Art, Liechtenstein zählt zur Schweiz', () => {
  const orte = [ort('Wenig', { decke: [[5, 5]] }), ort('Viel', {}), ort('Malbun', {}, { land: 'LI' }), ort('Wien', {}, { land: 'AT', art: 'stadt' })];
  const namen = f => rangliste(orte, 'decke', [0], f).map(e => e.ort.name);
  assert.deepEqual(namen({ laender: new Set(['CH']), art: 'alle' }), ['Viel', 'Malbun', 'Wenig']);
  assert.deepEqual(namen({ laender: new Set(['CH', 'AT']), art: 'stadt' }), ['Wien']);
});
test('Wochenende an jedem Wochentag', () => {
  const ab = d => Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 11, d + i)).toISOString().slice(0, 10));
  assert.deepEqual(wochenende(ab(28)), [5, 6]); // Montag
  assert.deepEqual(wochenende(ab(26)), [0, 1]); // Samstag
  assert.deepEqual(wochenende(ab(27)), [0]);    // Sonntag
});
test('Fahrzeitfilter: zu weit und unbekannt fallen weg, ohne Startort gilt er nicht', () => {
  const orte = ['Nah', 'Weit', 'Unbekannt'].map((n, id) => ort(n, {}, { id }));
  const namen = f => rangliste(orte, 'decke', [0], { laender: new Set(['CH']), art: 'alle', ...f }).map(e => e.ort.name);
  assert.deepEqual(namen({ fahrt: { 0: 60, 1: 200 }, maxFahrt: 120 }), ['Nah']);
  assert.equal(namen({ fahrt: { 0: 60, 1: 200 }, maxFahrt: null }).length, 3);
  assert.equal(namen({ fahrt: null, maxFahrt: 120 }).length, 3);
});
