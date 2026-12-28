// Macht aus den Prognosen der Wetterdienste (über Open-Meteo) die Werte der App.
// Gleich für die 329 Orte (scripts/wetter-laden.mjs) und für einen gesuchten Ort im Browser.
import { vorsichtig } from './auswertung.js';
import { startwert, fortschreiben } from './schneehoehe.js';
import { freieStunden, sonnenbahn, anteilFrei, sonneAngleichen, tempAngleichen } from './sonne.js';
import { GROB, horizont } from './gelaende.js';

export const DIENSTE = [
  { id: 'ecmwf_ifs', name: 'ECMWF', land: 'Europa' },
  { id: 'icon_seamless', name: 'DWD', land: 'Deutschland' },
  { id: 'meteoswiss_icon_seamless', name: 'MeteoSchweiz', land: 'Schweiz' },
  { id: 'meteofrance_seamless', name: 'Météo-France', land: 'Frankreich' },
  { id: 'ukmo_seamless', name: 'Met Office', land: 'Grossbritannien' },
  { id: 'gfs_seamless', name: 'NOAA', land: 'USA' },
  { id: 'gem_seamless', name: 'ECCC', land: 'Kanada' },
];
// Name in der App -> [Name bei Open-Meteo, Umrechnung]
export const GROESSEN = {
  schnee: ['snowfall_sum', v => +v.toFixed(1)],            // cm Neuschnee
  regen: ['rain_sum', v => +v.toFixed(1)],                 // mm
  sonne: ['sunshine_duration', v => +(v / 3600).toFixed(1)], // Stunden
  temp: ['temperature_2m_max', v => +v.toFixed(1)],        // °C
  decke: ['snow_depth_mean', v => Math.round(v * 100)],    // cm Schnee am Boden laut Modell, nur Ersatz ohne Messwerte
};

// zeitraum: { forecast_days } oder { start_date, end_date }
export const wetterUrl = (punkte, dienste, zeitraum) => 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
  latitude: punkte.map(p => p.lat.toFixed(4)).join(), longitude: punkte.map(p => p.lon.toFixed(4)).join(),
  elevation: punkte.map(p => p.hoehe ?? 'nan').join(),
  daily: Object.values(GROESSEN).map(g => g[0]).join(), models: dienste.join(), ...zeitraum, timezone: 'Europe/Zurich',
});

const reihe = (tag, groesse, dienst) => {
  const [feld, um] = GROESSEN[groesse], werte = tag[`${feld}_${dienst}`];
  return werte?.some(v => v != null) ? werte.map(v => (v == null ? null : um(v))) : null;
};
const gerundet = (x, f) => (x == null ? null : +f(x).toFixed(1));

// Werte je Dienst. Schnee am Boden beginnt bei start (cm heute) und wird mit jedem Dienst fortgeschrieben: Die Modelle selbst
// rechnen mit der mittleren Höhe eines Kartenfelds samt Bergen und melden im Tal nach Schneefall viel zu viel.
// anteil: je Tag der Teil der Sonnenbahn, den die Berge frei lassen.
export function werteJeDienst(tag, dienste, start, punkt, anteil) {
  const monat = Number(tag.time[0].slice(5, 7)), w = Object.fromEntries(Object.keys(GROESSEN).map(g => [g, dienste.map(d => reihe(tag, g, d))]));
  if (start != null) w.decke = dienste.map((_, i) => (w.schnee[i] && w.temp[i] ? fortschreiben(start, { schnee: w.schnee[i], regen: w.regen[i] ?? [], temp: w.temp[i] }, monat) : null));
  // Sonne und Temperatur werden erst danach an Messwerte angeglichen: Das Tauen ist mit den rohen Temperaturen geeicht.
  const frei = tag.time.map(t => freieStunden(t, punkt.lat, punkt.lon));
  w.sonne = w.sonne.map(r => r && r.map((v, t) => gerundet(v, x => sonneAngleichen(x, frei[t], anteil[t]))));
  w.temp = w.temp.map(r => r && r.map((v, t) => gerundet(v, x => tempAngleichen(x, punkt.hoehe, tag.time[t]))));
  return w;
}
// Höchstens mögliche Sonnenstunden je Tag, nur wo die Berge spürbar Schatten werfen
export const sonneMax = (punkt, tage, anteil) => (Math.min(...anteil) < 0.9 ? tage.map((t, i) => +(freieStunden(t, punkt.lat, punkt.lon) * anteil[i]).toFixed(1)) : undefined);

// Fertiger Eintrag für einen Ort. Ohne Messstation in der Gegend zählt für heute der vorsichtige Wert der Dienste.
export function ortFertig(ort, tag, stationen, anteil) {
  const dienste = DIENSTE.map(d => d.id), mess = startwert(ort, stationen), heute = dienste.map(d => reihe(tag, 'decke', d)?.[0]).filter(v => v != null);
  const modell = mess || !heute.length ? undefined : { cm: vorsichtig(heute), von: Math.min(...heute), bis: Math.max(...heute) };
  return { ...ort, mess, modell, sonneMax: sonneMax(ort, tag.time, anteil), w: werteJeDienst(tag, dienste, mess?.cm ?? modell?.cm, ort, anteil) };
}

// Holt und berechnet einen einzelnen Ort für dieselben Tage wie die übrigen Daten.
export async function ortLaden(ort, tage, messungen) {
  const zeitraum = { start_date: tage[0], end_date: tage.at(-1) };
  const [antwort, winkel] = await Promise.all([
    fetch(wetterUrl([ort], DIENSTE.map(d => d.id), zeitraum), { signal: AbortSignal.timeout(20_000) }),
    horizont([ort.lat, ort.lon], GROB).catch(() => null),
  ]);
  if (!antwort.ok) throw new Error(antwort.status === 429 ? 'zu viele Abfragen, versuche es in einer Minute nochmals' : `HTTP ${antwort.status}`);
  const r = await antwort.json(), o = { ...ort, hoehe: Math.round(ort.hoehe ?? r.elevation) };
  return { ...ortFertig(o, r.daily, messungen, tage.map(t => (winkel ? anteilFrei(sonnenbahn(t, o.lat, o.lon), winkel) : 1))), ohneSchatten: !winkel };
}
