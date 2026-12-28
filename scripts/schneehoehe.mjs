// Schätzt die heutige Schneehöhe eines Ortes aus den Messstationen ringsum und schreibt sie in die Zukunft fort.
// Geprüft am 28.12.2026: jede Station einmal weggelassen und aus den Nachbarn geschätzt (siehe README).
import { entfernung } from '../public/auswertung.js';

const REICHWEITE = 30, HOEHENFENSTER = 300; // km und m: so schnell verliert eine Station an Gewicht
const VOR_ORT = { km: 4, m: 150 };          // so nah gilt ein Ort als gemessen

// ausser: Stationen, die ignoriert werden sollen (für die Prüfung)
export function startwert(ort, stationen, ausser = () => false) {
  const nah = [];
  for (const s of stationen) {
    if (Math.abs(s.lat - ort.lat) > 0.7 || ausser(s)) continue;
    const km = entfernung(s, ort), h = s.hoehe - ort.hoehe;
    let g = Math.exp(-((km / REICHWEITE) ** 2) - (h / HOEHENFENSTER) ** 2);
    if (km < VOR_ORT.km && Math.abs(h) < VOR_ORT.m) g *= km < 1.5 ? 30 : 6; // Messung am Ort zählt am meisten
    if (g > 0.01) nah.push({ s, km, h, g });
  }
  const summe = f => nah.reduce((a, n) => a + n.g * f(n), 0);
  const gewicht = summe(() => 1);
  if (gewicht < 0.3) return null; // zu wenig Messwerte in der Gegend

  // Gewichtete Gerade: Schneehöhe je nach Höhenlage. Nie weniger Schnee, je höher.
  const mh = summe(n => n.h) / gewicht, mc = summe(n => n.s.cm) / gewicht;
  const steigung = Math.max(0, summe(n => (n.h - mh) * (n.s.cm - mc)) / (summe(n => (n.h - mh) ** 2) + 0.5 * 200 ** 2));
  const cm = Math.max(0, mc - steigung * mh);
  const streuung = Math.sqrt(summe(n => (n.s.cm - mc - steigung * (n.h - mh)) ** 2) / gewicht);

  const beste = nah.filter(n => n.km < VOR_ORT.km && Math.abs(n.h) < VOR_ORT.m).sort((a, b) => a.km + Math.abs(a.h) / 50 - b.km - Math.abs(b.h) / 50)[0]
    ?? nah.toSorted((a, b) => b.g - a.g)[0];
  const vorOrt = beste.km < VOR_ORT.km && Math.abs(beste.h) < VOR_ORT.m;
  return {
    cm: Math.round(cm), streuung: Math.round(streuung), vorOrt,
    station: { name: beste.s.name, quelle: beste.s.quelle, hoehe: beste.s.hoehe, cm: beste.s.cm, km: Math.round(beste.km), zeit: beste.s.zeit },
  };
}

// Schneehöhe je Tag für einen Wetterdienst: Neuschnee dazu, Tauen und Regen weg.
// Faktoren geprüft an 130 Stationen, 14. bis 28.12.2026. Im Frühling taut es schneller (Annahme, nicht geprüft).
export function fortschreiben(start, { schnee, regen, temp }, monat) {
  const tauen = monat >= 3 && monat <= 10 ? 0.5 : 0.1;
  const aus = []; let d = start;
  for (let t = 0; t < schnee.length; t++) {
    if (schnee[t] == null || temp[t] == null) { aus.push(null); continue; }
    // Der heutige Tag steckt grösstenteils schon in der Messung.
    if (t > 0) d = Math.max(0, d + 0.8 * schnee[t] - tauen * Math.max(0, temp[t] - 1) - 0.05 * (regen[t] ?? 0));
    aus.push(Math.round(d));
  }
  return aus;
}
