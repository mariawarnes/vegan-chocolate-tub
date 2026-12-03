// Reads each chocolate's barcode from Open Food Facts (allergens and "may
// contain" traces) into data/allergens.json. A barcode is read again once a day;
// a failed read keeps the last good one. Run by the "Publish site" workflow,
// which saves the file on the availability-data branch.
//
// Open Food Facts' rules (https://openfoodfacts.github.io/openfoodfacts-server/api/):
// - every request names the app and a contact email in its User-Agent, here
//   "VeganSelectionBox/1.0 (<OFF_CONTACT>)". OFF_CONTACT comes from the
//   repository variable of that name; without it nothing is read and the last
//   results are kept.
// - at most 15 product reads a minute per IP: this waits 4.5 seconds between
//   reads, and a minute after a 429 (too many requests).
// - their data is under the Open Database License (ODbL), credited on the page.
//
//   node scripts/fetch-allergens.mjs          (only what's due)
//   node scripts/fetch-allergens.mjs --all    (every barcode now)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, loadChocolates } from './lib.mjs';
import { offRecord } from './allergens.mjs';

const FILE = path.join(ROOT, 'data', 'allergens.json');
const DAY = 24 * 60 * 60 * 1000;
const CONTACT = (process.env.OFF_CONTACT || '').trim();
const UA = `VeganSelectionBox/1.0 (${CONTACT})`;
const GAP = 4500; // 13 a minute, under their 15
const FIELDS = 'code,product_name,brands,quantity,allergens_tags,traces_tags,ingredients_text';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let saved = { products: {} };
try { saved = JSON.parse(await readFile(FILE, 'utf8')); } catch { /* first run */ }
saved.products ||= {};

const all = process.argv.includes('--all');
const codes = [...new Set((await loadChocolates()).flatMap((c) => c.barcodes))];
const due = codes.filter((code) => all || !saved.products[code] || Date.now() - Date.parse(saved.products[code].fetched_at) > DAY);
if (due.length && !/^[^\s@()]+@[^\s@()]+\.[^\s@()]+$/.test(CONTACT)) {
  console.warn('Open Food Facts: OFF_CONTACT (a contact email for the User-Agent) is not set, so nothing was read; keeping the last results.');
  process.exit(0);
}
let read = 0;
let failed = 0;
for (const [i, code] of due.entries()) {
  if (i) await wait(GAP);
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${FIELDS}`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(20000),
    });
    // 404 with status 0 means Open Food Facts doesn't have it.
    if (res.status === 429) { await wait(60000); throw new Error('too many requests (429), waited a minute'); }
    const body = await res.json().catch(() => null);
    if (res.status === 404 || body?.status === 0) saved.products[code] = offRecord(code, null);
    else if (!res.ok || !body?.product) throw new Error(`HTTP ${res.status}`);
    else saved.products[code] = offRecord(code, body.product);
    read++;
  } catch (err) {
    failed++;
    console.warn(`${code}: ${err.message}; keeping the last result.`);
  }
}
// Forget barcodes no chocolate uses any more.
for (const code of Object.keys(saved.products)) if (!codes.includes(code)) delete saved.products[code];
saved.checked_at = new Date().toISOString();
await mkdir(path.dirname(FILE), { recursive: true });
await writeFile(FILE, `${JSON.stringify(saved, null, 1)}\n`);
console.log(`Open Food Facts: ${codes.length} barcodes, ${read} read now, ${failed} failed.`);
