// Holt aktuell gemessene Schneehöhen aus den offenen Messnetzen der Länder.
// Jede Quelle liefert [{ name, quelle, lat, lon, hoehe, cm, zeit }]. Fällt eine aus, laufen die anderen weiter.
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { entfernung } from '../public/auswertung.js';

const MAX_ALTER = 60 * 3600_000; // Handmessungen gibt es höchstens einmal am Tag, am Wochenende seltener
const roh = async (u, versuch = 1) => {
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r;
  } catch (e) {
    if (versuch === 3 || /^HTTP 4/.test(e.message)) throw new Error([e.message, e.cause?.code ?? e.cause?.message].filter(Boolean).join(', '));
    await new Promise(r => setTimeout(r, versuch * 4000));
    return roh(u, versuch + 1);
  }
};
const json = async u => (await roh(u)).json();
const text = async u => (await roh(u)).text();
// Führt f für alle Einträge aus, höchstens n gleichzeitig; einzelne Fehler ergeben null.
async function parallel(liste, n, f) {
  const aus = new Array(liste.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < liste.length) { const k = i++; aus[k] = await f(liste[k]).catch(() => null); } }));
  return aus.filter(Boolean);
}
const neueste = (liste, schluessel, zeit) => {
  const m = new Map();
  for (const x of liste) { const k = schluessel(x), alt = m.get(k); if (!alt || zeit(x) > zeit(alt)) m.set(k, x); }
  return m;
};

async function slf(netz) { // Schweiz und Liechtenstein: Handmessungen (study-plot) und automatische Stationen (imis)
  const basis = `https://measurement-api.slf.ch/public/api/${netz}/`;
  const [stationen, werte] = await Promise.all([json(basis + 'stations'), json(basis + 'measurements')]);
  const m = neueste(werte.filter(w => w.HS != null), w => w.station_code, w => w.measure_date);
  return stationen.filter(s => m.has(s.code)).map(s => ({ name: s.label, lat: s.lat, lon: s.lon, hoehe: s.elevation, cm: m.get(s.code).HS, zeit: m.get(s.code).measure_date }));
}

async function geosphere() { // Österreich
  const basis = 'https://dataset.api.hub.geosphere.at/v1/station/current/tawes-v1-10min';
  const st = new Map((await json(basis + '/metadata')).stations.filter(s => s.is_active !== false).map(s => [String(s.id), s]));
  const d = await json(`${basis}?parameters=SCHNEE&station_ids=${[...st.keys()].join()}`);
  return d.features.map(f => {
    const w = f.properties.parameters.SCHNEE.data, i = w.findLastIndex(x => x != null), s = st.get(String(f.properties.station));
    return i < 0 || !s ? null : { name: s.name, lat: s.lat, lon: s.lon, hoehe: s.altitude, cm: w[i], zeit: d.timestamps[i] };
  });
}

async function euregio() { // Tirol
  const d = await json('https://static.avalanche.report/weather_stations/stations.geojson');
  return d.features.filter(f => f.properties.HS != null).map(f => ({ name: f.properties.name, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], hoehe: f.geometry.coordinates[2], cm: f.properties.HS, zeit: f.properties.date }));
}

async function suedtirol() {
  const d = await Promise.all([1, 3].map(k => json(`https://api-weather.services.siag.it/api/v2/station?categoryId=${k}&lang=de&format=json`)));
  const zahl = v => Number(String(v).replace(',', '.'));
  return d.flatMap(x => x.rows).filter(s => Number.isFinite(zahl(s.hs))).map(s => ({ name: s.name, lat: zahl(s.latitude), lon: zahl(s.longitude), hoehe: s.altitude, cm: zahl(s.hs), zeit: `${s.lastUpdated}+01:00` }));
}

async function trentino() { // Schneemessfelder, eine Abfrage je Messfeld
  const basis = 'http://dati.meteotrentino.it/service.asmx/';
  const felder = (await json(basis + 'listaCampiNeveJson')).listacampineve;
  return parallel(felder, 10, async f => {
    const xml = await text(`${basis}ultimiRilieviNeve?codice=${encodeURIComponent(f.codice)}`);
    for (const [, r] of xml.matchAll(/<rilievo_neve>([\s\S]*?)<\/rilievo_neve>/g)) {
      const feld = n => r.match(new RegExp(`<${n}>([^<]*)<`))?.[1].trim() ?? '', hs = feld('hs'), [t, m, j] = feld('dataMis').slice(0, 10).split('/');
      if (/^\d+$/.test(hs)) return { name: f.nome, lat: f.lat, lon: f.lon, hoehe: f.quota, cm: Number(hs), zeit: `${j}-${m}-${t}T08:00:00+01:00` };
    }
    return null;
  });
}

async function lombardei() {
  const basis = 'https://www.dati.lombardia.it/resource/', seit = new Date(Date.now() - 24 * 3600_000).toISOString().slice(0, 19);
  const sensoren = await json(`${basis}nf78-nj6b.json?$where=tipologia='Altezza Neve' and storico='N'&$limit=300`);
  const werte = await json(`${basis}647i-nhxk.json?$select=idsensore,data,valore&$where=idsensore in(${sensoren.map(s => `'${s.idsensore}'`)}) and data>'${seit}' and stato='VA' and date_extract_mm(data)=0&$limit=5000`);
  const m = neueste(werte, w => w.idsensore, w => w.data);
  return sensoren.filter(s => m.has(s.idsensore)).map(s => ({ name: s.nomestazione, lat: +s.lat, lon: +s.lng, hoehe: +s.quota, cm: +m.get(s.idsensore).valore, zeit: m.get(s.idsensore).data + '+01:00' }));
}

async function frankreich() { // Schnee-Messnetz von Météo-France in Alpen, Pyrenäen und Korsika
  const jahr = new Date().getFullYear(), basis = 'https://meteofrance.s3.sbg.io.cloud.ovh.net/data/OBS/NIVOSE/nivo_';
  const lade = async j => {
    const [kopf, ...z] = gunzipSync(Buffer.from(await (await roh(`${basis}${j}.csv.gz`)).arrayBuffer())).toString('utf8').trimEnd().split('\n');
    const k = kopf.trim().split(';');
    return z.map(l => { const c = l.split(';'); return Object.fromEntries(['lat', 'lon', 'Altitude', 'name', 'validity_time', 'ht_neige'].map(n => [n, c[k.indexOf(n)]])); });
  };
  const frueh = new Date().getMonth() === 0 && new Date().getDate() < 4; // Anfang Januar steht das Neueste noch im alten Jahr
  const zeilen = (await Promise.all([lade(jahr).catch(e => { if (frueh) return []; throw e; }), frueh ? lade(jahr - 1) : []])).flat().filter(z => z.ht_neige);
  return [...neueste(zeilen, z => z.name, z => z.validity_time).values()].map(z => ({ name: z.name, lat: +z.lat, lon: +z.lon, hoehe: +z.Altitude, cm: z.ht_neige * 100, zeit: z.validity_time }));
}

async function dwd(orte) { // Deutschland: nur Stationen in der Nähe von Bergorten
  const basis = 'https://opendata.dwd.de/weather/weather_reports/poi/';
  const [verzeichnis, katalog] = await Promise.all([text(basis), text('https://www.dwd.de/DE/leistungen/met_verfahren_mosmix/mosmix_stationskatalog.cfg?view=nasPublication')]);
  const datei = new Map([...verzeichnis.matchAll(/href="([^"]+)-BEOB\.csv"/g)].map(x => [x[1].replace(/_+$/, ''), x[1]]));
  const berge = orte.filter(o => o.land === 'DE' && o.art === 'berg');
  const stationen = katalog.split('\n').slice(2).map(l => ({ id: l.slice(0, 5).trim(), name: l.slice(11, 31).trim(), lat: +l.slice(32, 38), lon: +l.slice(39, 46), hoehe: +l.slice(47, 52) }))
    .map(s => ({ ...s, lat: Math.trunc(s.lat) + (s.lat % 1) / 0.6, lon: Math.trunc(s.lon) + (s.lon % 1) / 0.6 })) // Katalog nennt Grad.Minuten
    .filter(s => /^(10|[A-Z])/.test(s.id) && datei.has(s.id) && s.lat > 47.2 && berge.some(b => entfernung(b, s) < 45));
  return parallel(stationen, 10, async s => {
    const z = (await text(`${basis}${datei.get(s.id)}-BEOB.csv`)).trim().split('\n').map(l => l.split(';'));
    const i = z[0].indexOf('total_snow_depth'), w = z.slice(3).find(c => c[i] && c[i] !== '---');
    if (!w) return null;
    const [t, m, j] = w[0].split('.');
    return { name: s.name, lat: s.lat, lon: s.lon, hoehe: s.hoehe, cm: Number(w[i].replace(',', '.')), zeit: `20${j}-${m}-${t}T${w[1]}Z` };
  });
}


export async function messwerteLaden(orte) {
  const quellen = { SLF: () => slf('study-plot'), 'SLF automatisch': () => slf('imis'), 'GeoSphere Austria': geosphere, 'Lawinenwarndienst Tirol': euregio, 'Wetterdienst Südtirol': suedtirol, 'Meteotrentino': trentino, 'ARPA Lombardia': lombardei, 'Météo-France': frankreich, DWD: () => dwd(orte) };
  const uebersicht = {};
  const listen = await Promise.all(Object.entries(quellen).map(async ([quelle, f]) => {
    try {
      const alle = (await f()).filter(Boolean);
      const gut = alle.map(s => ({ ...s, quelle, lat: +s.lat.toFixed(4), lon: +s.lon.toFixed(4), hoehe: Math.round(s.hoehe), cm: Math.max(0, Math.round(s.cm)) }))
        .filter(s => Date.now() - new Date(s.zeit) < MAX_ALTER && s.cm < 700 && [s.lat, s.lon, s.hoehe, s.cm].every(Number.isFinite));
      uebersicht[quelle] = `${gut.length} aktuell von ${alle.length}`;
      return gut;
    } catch (e) { uebersicht[quelle] = `ausgefallen (${e.message})`; return []; }
  }));
  // Manche Stationen stehen in zwei Netzen: nur eine behalten.
  const stationen = [];
  for (const s of listen.flat()) if (!stationen.some(t => Math.abs(t.hoehe - s.hoehe) < 60 && entfernung(s, t) < 0.6)) stationen.push(s);
  return { stationen, uebersicht };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { readFile } = await import('node:fs/promises');
  const start = Date.now(), r = await messwerteLaden(JSON.parse(await readFile(new URL('../daten/orte.json', import.meta.url), 'utf8')));
  console.log(r.uebersicht, `${r.stationen.length} Stationen, ${Date.now() - start} ms`);
  for (const q of Object.keys(r.uebersicht)) console.log(q.padEnd(24), r.stationen.filter(s => s.quelle === q).sort((a, b) => a.hoehe - b.hoehe).filter((_, i, l) => i % Math.ceil(l.length / 6) === 0).map(s => `${s.name} ${s.hoehe}m ${s.cm}`).join(' | '));
}
