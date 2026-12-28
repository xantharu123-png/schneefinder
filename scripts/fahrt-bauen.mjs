// Schreibt public/data/fahrt.json: Ziele (bei autofreien Orten der Parkort), Winterpässe und die Fahrzeiten vom Pass zum Ziel.
// Nötig, wenn sich orte.json, paesse.json oder autofrei.json ändert: npm run fahrt
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { grosseTabelle } from '../public/fahrzeit.js';

const lies = async n => JSON.parse(await readFile(new URL(`../daten/${n}`, import.meta.url), 'utf8'));
export async function grundlage() {
  const [orte, paesse, autofrei] = await Promise.all([lies('orte.json'), lies('paesse.json'), lies('autofrei.json')]);
  const park = o => autofrei[`${o.name}|${o.land}`];
  const ziele = orte.map(o => { const { lat, lon } = park(o) ?? o; return { lat, lon }; });
  const hinweise = Object.fromEntries(orte.filter(park).map(o => [o.id, { parkort: park(o).ort, weiter: park(o).weiter }]));
  return { kennung: createHash('sha1').update(JSON.stringify([ziele, paesse, hinweise])).digest('hex').slice(0, 12), paesse, ziele, hinweise };
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const g = await grundlage();
  const sekunden = (await grosseTabelle(g.paesse, g.ziele)).map(z => z.map(v => (v == null ? null : Math.round(v))));
  await writeFile(new URL('../public/data/fahrt.json', import.meta.url), JSON.stringify({ ...g, sekunden }));
  console.log(`${g.ziele.length} Ziele, ${g.paesse.length} Pässe gespeichert`);
}
