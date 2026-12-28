// Sonne und Temperatur an Messwerte angleichen. Die Prognosen kennen den Schatten der Berge nicht, zählen
// halb bewölkte Stunden als volle Sonnenstunden und sind in der Höhe zu kalt.
// Abgeglichen an 123 Messstationen (CH, AT, FR) von 2 bis 3571 m, acht Zeiträume im Jahr 2026.
export const VON = 45, BIS = 315, SCHRITT = 3; // Himmelsrichtungen der Bergwinkel in Grad: Nord 0, Ost 90
export const STUETZEN = 19; // Schattenanteil alle zehn Tage von der Wintersonnenwende bis zur Sommersonnenwende
const MIN_HOEHE = 3; // Grad; tiefer stehende Sonne ist zu schwach, um als Sonnenschein zu zählen
const rad = Math.PI / 180, TAG = 86_400_000;

// Höhe und Richtung der Sonne in Grad (Näherung auf etwa 0,1° genau)
export function sonnenstand(zeit, lat, lon) {
  const t = zeit / TAG - 10_957.5, g = (357.529 + 0.98560028 * t) * rad, q = 280.459 + 0.98564736 * t;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = (23.439 - 0.00000036 * t) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dek = Math.asin(Math.sin(e) * Math.sin(l));
  const stunde = ((18.697374558 + 24.06570982441908 * t) * 15 + lon) * rad - ra, b = lat * rad;
  const hoehe = Math.asin(Math.sin(b) * Math.sin(dek) + Math.cos(b) * Math.cos(dek) * Math.cos(stunde));
  const az = Math.atan2(-Math.sin(stunde), Math.tan(dek) * Math.cos(b) - Math.sin(b) * Math.cos(stunde));
  return { hoehe: hoehe / rad, richtung: ((az / rad) % 360 + 360) % 360 };
}

// Alle Sonnenstände eines Tages in Schritten von fünf Minuten, soweit die Sonne hoch genug steht
export function sonnenbahn(tag, lat, lon) {
  const start = Date.parse(tag + 'T00:00:00Z'), aus = [];
  for (let m = 0; m < 1440; m += 5) { const s = sonnenstand(start + m * 60_000, lat, lon); if (s.hoehe > MIN_HOEHE) aus.push(s); }
  return aus;
}
export const freieStunden = (tag, lat, lon) => sonnenbahn(tag, lat, lon).length / 12; // ohne Berge und Wolken

// Welcher Teil der Sonnenbahn liegt über den Bergen?
export function anteilFrei(bahn, winkel) {
  const berg = r => { const p = (r - VON) / SCHRITT, i = Math.floor(p); return i < 0 || i >= winkel.length - 1 ? 0 : winkel[i] + (winkel[i + 1] - winkel[i]) * (p - i); };
  return bahn.length ? bahn.filter(s => s.hoehe > berg(s.richtung)).length / bahn.length : 0;
}

// anteile aus daten/schatten.json: Index 0 = 21. Dezember, danach alle zehn Tage. Im Herbst gelten dieselben Werte rückwärts.
export function anteilAm(tag, anteile) {
  const jahr = Number(tag.slice(0, 4)), t = Date.parse(tag + 'T00:00:00Z');
  const p = Math.min(STUETZEN - 1, Math.min(...[jahr - 1, jahr].map(j => Math.abs(t - Date.UTC(j, 11, 21)))) / TAG / 10), i = Math.min(STUETZEN - 2, Math.floor(p));
  return anteile[i] + (anteile[i + 1] - anteile[i]) * (p - i);
}

// Vorhergesagter Anteil der möglichen Sonne (0, 0.2 … 1) -> im Mittel gemessener Anteil
const KENNLINIE = [0.04, 0.11, 0.18, 0.3, 0.39, 0.77];
export function sonneAngleichen(stunden, frei, anteil) {
  if (stunden == null || !frei) return stunden == null ? null : 0;
  const x = Math.min(1, Math.max(0, stunden / frei)) * 5, i = Math.min(4, Math.floor(x));
  return (KENNLINIE[i] + (KENNLINIE[i + 1] - KENNLINIE[i]) * (x - i)) * frei * anteil;
}

const WINTER = [-0.78, 1.26], SONST = 0.89; // Grad: Zuschlag im Dezember bis Februar auf Meereshöhe und je 1000 m, sonst fest
export function tempAngleichen(grad, hoehe, tag) {
  if (grad == null) return null;
  return grad + ([12, 1, 2].includes(Number(tag.slice(5, 7))) ? WINTER[0] + WINTER[1] * Math.min(2500, Math.max(0, hoehe ?? 0)) / 1000 : SONST);
}
