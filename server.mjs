// Startet die App auf http://localhost:5173 und hält die Wetterdaten aktuell.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wetterLaden } from './scripts/wetter-laden.mjs';

const PORT = Number(process.env.PORT) || 5173;
const WURZEL = fileURLToPath(new URL('./public', import.meta.url));
const MAX_ALTER = 8 * 3600_000; // alle 8 Stunden neu laden; häufiger würde das Tageslimit sprengen
const TYPEN = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.geojson': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const status = { laedt: false, fortschritt: 0, stand: null, fehler: null };

async function aktualisieren() {
  if (status.laedt) return;
  try { status.stand = JSON.parse(await readFile(join(WURZEL, 'data/wetter.json'), 'utf8')).stand; } catch { status.stand = null; }
  if (status.stand && Date.now() - new Date(status.stand) < MAX_ALTER) return;
  Object.assign(status, { laedt: true, fortschritt: 0, fehler: null });
  console.log('Lade Wetterdaten (dauert rund 5 Minuten) ...');
  try {
    status.stand = (await wetterLaden((n, von) => { status.fortschritt = Math.round((n / von) * 100); })).stand;
    console.log('Wetterdaten aktuell:', status.stand);
  } catch (e) { status.fehler = e.message; console.error(e.message); }
  status.laedt = false;
}

const server = http.createServer(async (anfrage, antwort) => {
  const pfad = decodeURIComponent(new URL(anfrage.url, 'http://x').pathname);
  if (pfad === '/api/status') {
    antwort.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return antwort.end(JSON.stringify(status));
  }
  const datei = normalize(join(WURZEL, pfad === '/' ? 'index.html' : pfad));
  try {
    if (!datei.startsWith(WURZEL + sep)) throw new Error('ausserhalb');
    const inhalt = await readFile(datei);
    antwort.writeHead(200, { 'content-type': `${TYPEN[extname(datei)] ?? 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-cache' });
    antwort.end(inhalt);
  } catch { antwort.writeHead(404).end('Nicht gefunden'); }
});
server.on('error', e => {
  console.log(e.code === 'EADDRINUSE' ? `Der Schneefinder läuft bereits: http://localhost:${PORT}` : e.message);
  process.exit(e.code === 'EADDRINUSE' ? 0 : 1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Schneefinder läuft: http://localhost:${PORT}`);
  aktualisieren();
  setInterval(aktualisieren, 15 * 60_000);
});
