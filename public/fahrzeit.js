// Fahrzeiten mit dem Auto von einem Startort zu allen Orten, im Winter ohne gesperrte Pässe. Läuft direkt im Browser.
//
// 1. Eine Tabelle vom freien Dienst OSRM liefert alle Fahrzeiten auf einmal. OSRM kennt aber keine Wintersperren.
// 2. Ist der Weg Start -> Pass -> Ziel gleich lang wie der direkte Weg, führt die Route über diesen Pass.
// 3. Nur für diese Ziele berechnet Valhalla (FOSSGIS) eine Route, die alle gesperrten Pässe meidet.
import { entfernung } from './auswertung.js';

// Im Browser keine eigene Kennung setzen: Das würde Zusatzanfragen auslösen, und der Browser weist sich selbst aus.
const KOPF = typeof document === 'undefined' ? { 'user-agent': 'Schneefinder/1.0' } : {};
const OSRM = ['https://router.project-osrm.org/table/v1/driving/', 'https://routing.openstreetmap.de/routed-car/table/v1/driving/'];
const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const MAX_MINUTEN = 6 * 60; // weiter weg gibt es nur einen Hinweis auf den Pass, keine Winterroute
const HALTBAR = 90 * 86_400_000;

// Beide Dienste erlauben höchstens eine Anfrage pro Sekunde.
let naechste = 0;
async function takt() {
  const wann = Math.max(Date.now(), naechste);
  naechste = wann + 1050;
  await new Promise(r => setTimeout(r, wann - Date.now()));
}
async function tabelle(von, nach) {
  const koordinaten = [...von, ...nach].map(p => `${p.lon.toFixed(4)},${p.lat.toFixed(4)}`).join(';');
  const frage = `${koordinaten}?annotations=duration&sources=${von.map((_, i) => i).join(';')}&destinations=${nach.map((_, i) => i + von.length).join(';')}`;
  let fehler;
  for (const server of OSRM) {
    await takt();
    try {
      const r = await fetch(server + frage, { headers: KOPF, signal: AbortSignal.timeout(20_000) }), j = await r.json();
      if (j.code === 'Ok') return j.durations;
      fehler = j.message ?? `HTTP ${r.status}`;
    } catch (e) { fehler = e.message; }
  }
  throw new Error(`Routendienst nicht erreichbar: ${fehler}`);
}
// Ganze Tabelle in Stücken zu höchstens 100 Punkten
export async function grosseTabelle(von, nach) {
  const aus = von.map(() => []);
  for (let i = 0, n = 100 - von.length; i < nach.length; i += n) (await tabelle(von, nach.slice(i, i + n))).forEach((z, k) => aus[k].push(...z));
  return aus;
}

async function winterroute(start, ziel, paesse) {
  // Der Dienst erlaubt 50 gesperrte Punkte: die mit dem kleinsten Umweg sind die wichtigsten.
  const sperren = paesse.map(p => ({ p, u: entfernung(start, p) + entfernung(p, ziel) })).sort((a, b) => a.u - b.u).slice(0, 50).map(({ p }) => ({ lat: p.lat, lon: p.lon }));
  await takt();
  const r = await fetch(VALHALLA, {
    method: 'POST', headers: { ...KOPF, 'content-type': 'application/json' }, signal: AbortSignal.timeout(25_000),
    body: JSON.stringify({ locations: [start, ziel].map(({ lat, lon }) => ({ lat, lon })), costing: 'auto', costing_options: { auto: { use_rail_ferry: 1 } }, exclude_locations: sperren }),
  });
  const j = await r.json();
  if (!j.trip) { if (j.error_code === 442) return null; throw new Error(j.error ?? `HTTP ${r.status}`); } // 442: kein Weg ohne diese Pässe
  const verlad = j.trip.legs.flatMap(l => l.maneuvers).filter(m => m.type === 28).flatMap(m => m.street_names ?? []).map(n => n.match(/Autoverlad \S+|Autoverladung \S+/)?.[0]).filter(Boolean);
  return { minuten: Math.round(j.trip.summary.time / 60), verlad: [...new Set(verlad)] };
}

export const istWinter = (d = new Date()) => d.getMonth() >= 10 || d.getMonth() <= 4; // November bis Mai
// Über welchen Pass führt die Route? Alle Zeiten in Sekunden, je Pass eine; Rückgabe: Index oder -1.
export function passAufRoute(direkt, zumPass, abPass) {
  let beste = -1, umweg = Math.max(60, direkt * 0.01);
  zumPass.forEach((z, i) => { if (z != null && abPass[i] != null && z + abPass[i] - direkt < umweg) { umweg = z + abPass[i] - direkt; beste = i; } });
  return beste;
}

// Ergebnisse bleiben im Browser, damit ein Startort nur einmal berechnet wird.
const lesen = () => { try { return JSON.parse(localStorage.getItem('fahrzeiten')) ?? []; } catch { return []; } };
const sichern = s => { try { localStorage.setItem('fahrzeiten', JSON.stringify([s, ...lesen().filter(x => x.kennung !== s.kennung)].slice(0, 5))); } catch { /* privates Fenster */ } };

// Meldet Zwischenstände: melde({ minuten: {id: n}, hinweis: {id: {pass, verlad, parkort, weiter}} }, geprüft, insgesamt).
// Gibt melde() false zurück, bricht die Berechnung ab. Was fehlt, wird beim nächsten Aufruf nachgeholt.
export async function fahrzeiten(start, melde = () => true) {
  const { kennung: stand, paesse, ziele, hinweise, sekunden } = await (await fetch('data/fahrt.json')).json();
  const winter = istWinter(), kennung = `${start.lat.toFixed(3)},${start.lon.toFixed(3)},${winter ? 'winter' : 'sommer'},${stand}`;
  let s = lesen().find(x => x.kennung === kennung && Date.now() - x.zeit < HALTBAR);
  if (!s) {
    s = { kennung, zeit: Date.now(), erg: { minuten: {}, hinweis: hinweise }, rest: [], von: 0 };
    const direkt = (await grosseTabelle([start], [...ziele, ...paesse]))[0], zumPass = direkt.slice(ziele.length);
    ziele.forEach((_, i) => {
      if (direkt[i] == null) return;
      const minuten = Math.round(direkt[i] / 60), k = winter ? passAufRoute(direkt[i], zumPass, sekunden.map(z => z[i])) : -1;
      if (k >= 0 && minuten <= MAX_MINUTEN) { s.rest.push({ i, pass: paesse[k].name, minuten }); return; }
      if (k >= 0) s.erg.hinweis[i] = { ...s.erg.hinweis[i], pass: paesse[k].name, ohneUmweg: true };
      s.erg.minuten[i] = minuten;
    });
    s.von = s.rest.length;
    sichern(s);
  }
  let geprueft = s.von - s.rest.length;
  if (melde(s.erg, geprueft, s.von) === false) return;
  for (const ziel of [...s.rest]) {
    const { i, pass, minuten } = ziel;
    try {
      const r = await winterroute(start, ziele[i], paesse);
      // Ohne Pass kann es nicht schneller gehen als mit; kleine Unterschiede stammen von den zwei Diensten.
      if (r) s.erg.minuten[i] = Math.max(r.minuten, minuten);
      s.erg.hinweis[i] = { ...s.erg.hinweis[i], pass, ...(r?.verlad.length ? { verlad: r.verlad } : {}) };
      s.rest.splice(s.rest.indexOf(ziel), 1);
      sichern(s);
    } catch { /* bleibt in s.rest */ }
    if (melde(s.erg, ++geprueft, s.von) === false) return;
  }
}
