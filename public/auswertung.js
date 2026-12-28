// Fasst die Werte der sieben Wetterdienste zusammen und bewertet Orte. Ohne Oberfläche, damit testbar.

const vorhanden = v => v.filter(x => x != null);
const sortiert = v => vorhanden(v).sort((a, b) => a - b);
const grenze = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));

export function median(v) {
  const s = sortiert(v), m = s.length >> 1;
  return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null;
}

// Ersatz ohne Messstation in der Gegend: Modelle überschätzen Schnee am Boden, vor allem im Tal,
// darum zählt der zweitniedrigste Wert (geprüft an 80 Schweizer Messfeldern, 28.12.2026).
export function vorsichtig(v) {
  const s = sortiert(v);
  return s.length ? s[Math.min(1, s.length - 1)] : null;
}

// Ist offen, ob Schnee zum Spielen liegt? mess kommt aus schneehoehe.js, null heisst: nur Modellwerte.
// Geprüft: ohne Kennzeichnung stimmt «Schnee ja oder nein» an 99 % der Stationen, mit nur an 55 %.
export const SPIELSCHNEE = 8; // cm
// modell: heutige Schneehöhe laut den Diensten (cm = Startwert, von, bis). Was seither dazukam, gilt für alle gleich.
export function schneeUnsicher(cm, mess, modell) {
  if (!mess) return Boolean(modell) && modell.bis + cm - modell.cm >= SPIELSCHNEE && modell.von + cm - modell.cm < 3 * SPIELSCHNEE;
  return !mess.vorOrt && cm - mess.streuung < SPIELSCHNEE && cm + mess.streuung > SPIELSCHNEE;
}

const SUMME = new Set(['schnee', 'regen']); // über mehrere Tage addieren, alles andere mitteln

// Ein Wert je Dienst für die gewählten Tage; null, wenn der Dienst nicht alle Tage abdeckt.
export function jeDienst(ort, groesse, tage) {
  return ort.w[groesse].map(reihe => {
    const v = reihe ? tage.map(t => reihe[t]) : [null];
    if (v.some(x => x == null)) return null;
    const summe = v.reduce((a, b) => a + b, 0);
    return SUMME.has(groesse) ? summe : summe / v.length;
  });
}

export function kennzahlen(ort, tage) {
  const k = { tage: tage.length };
  for (const g of ['schnee', 'regen', 'sonne', 'temp', 'decke']) {
    const je = jeDienst(ort, g, tage), v = vorhanden(je);
    k[g] = median(je);
    k.je = { ...k.je, [g]: je };
    k.spanne = { ...k.spanne, [g]: v.length ? [Math.min(...v), Math.max(...v)] : null };
  }
  k.unsicher = schneeUnsicher(k.decke ?? 0, ort.mess, ort.modell);
  // Für die Punkte zählt eine geschätzte Schneehöhe vorsichtig: halbe Streuung abgezogen.
  const sicher = Math.max(0, (k.decke ?? 0) - (ort.mess && !ort.mess.vorOrt ? ort.mess.streuung / 2 : 0));
  // Jeder Dienst bewertet den Ort einzeln, dann zählt der Durchschnitt: Uneinigkeit kostet so Punkte.
  const einzeln = k.je.regen.map((regen, i) => (regen == null || k.je.temp[i] == null ? null : kinderPunkte({
    tage: k.tage, decke: sicher, regen, temp: k.je.temp[i], schnee: k.je.schnee[i] ?? k.schnee, sonne: k.je.sonne[i] ?? k.sonne })));
  const p = vorhanden(einzeln);
  k.punkte = p.length ? Math.round(p.reduce((a, b) => a + b, 0) / p.length) : 0;
  k.vielSchnee = k.schnee / k.tage >= 20;
  return k;
}

// 0 bis 100: Wie gut eignet sich der Ort, um mit Kindern im Schnee zu spielen? Fünf Stunden Sonne geben die volle Punktzahl.
export function kinderPunkte({ schnee, regen, sonne, temp, decke, tage }) {
  const neu = (schnee ?? 0) / tage, nass = (regen ?? 0) / tage, d = decke ?? 0, t = temp ?? 0;
  const angenehm = t < -6 ? 1 - (-6 - t) / 8 : t > 2 ? 1 - (t - 2) / 7 : 1;
  let p = 45 * grenze((d - 3) / 37) + 20 * (1 - grenze(nass / 4)) + 15 * grenze((sonne ?? 0) / 5) + 10 * grenze(neu / 5) + 10 * grenze(angenehm);
  if (d < 5 && neu < 3) p *= 0.25;  // kein Schnee zum Spielen
  if (neu >= 20) p -= 15;           // Schneesturm: schlechte Sicht, heikle Strassen
  return grenze(p, 0, 100);
}

const FRAGEN = {
  kinder: ['decke', v => v >= 10, 'mind. 10 cm am Boden'],
  schnee: ['schnee', v => v >= 1, 'Schneefall'],
  decke: ['decke', v => v >= 10, 'mind. 10 cm am Boden'],
  sonne: ['sonne', v => v >= 3, 'mind. 3 h Sonne'],
  regen: ['regen', v => v < 1, 'trocken'],
  temp: ['temp', v => v > 0, 'über 0°'],
};
// Wie viele Dienste beantworten die Frage der Ansicht mit Ja?
export function einigkeit(k, ansicht) {
  const [g, test, text] = FRAGEN[ansicht];
  const v = vorhanden(k.je[g]);
  return { ja: v.filter(test).length, von: v.length, text };
}

const REIHENFOLGE = {
  kinder: k => k.punkte + (k.sonne ?? 0) / 100, // bei Gleichstand gewinnt die Sonne
  schnee: k => k.schnee,
  decke: k => k.decke,
  sonne: k => k.sonne - k.regen / 100,
  regen: k => -Math.round(k.regen) * 100 + k.sonne,
  temp: k => k.temp,
};
// fahrt: Minuten je Ort (id) ab dem Startort; maxFahrt: Obergrenze in Minuten oder null
export function rangliste(orte, ansicht, tage, { laender, art, fahrt = null, maxFahrt = null }) {
  return orte
    .filter(o => laender.has(o.land === 'LI' ? 'CH' : o.land) && (art === 'alle' || o.art === art) && (!maxFahrt || !fahrt || fahrt[o.id] <= maxFahrt))
    .map(ort => ({ ort, k: kennzahlen(ort, tage) }))
    .filter(({ k }) => k[ansicht === 'kinder' ? 'decke' : ansicht] != null)
    .sort((a, b) => REIHENFOLGE[ansicht](b.k) - REIHENFOLGE[ansicht](a.k));
}

// Positionen von Samstag und Sonntag; am Sonntag selbst zählt nur noch der heutige Tag.
export function wochenende(tage) {
  const wt = tage.map(t => new Date(`${t}T12:00:00Z`).getUTCDay());
  if (wt[0] === 0) return [0];
  const sa = wt.indexOf(6);
  return wt[sa + 1] === 0 ? [sa, sa + 1] : [sa];
}

export function entfernung(a, b) { // Kilometer
  const r = Math.PI / 180, dx = (a.lon - b.lon) * Math.cos(((a.lat + b.lat) / 2) * r), dy = a.lat - b.lat;
  return Math.hypot(dx, dy) * 111.2;
}
