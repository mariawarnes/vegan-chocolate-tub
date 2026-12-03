// Reads each chocolate's barcode from Open Food Facts (allergens and "may
// contain" traces) into data/allergens.json. A barcode is read again once a day;
// a failed read keeps the last good one. Run by the "Publish site" workflow,
// which saves the file on the availability-data branch.
//
//   node scripts/fetch-allergens.mjs          (only what's due)
//   node scripts/fetch-allergens.mjs --all    (every barcode now)
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, loadChocolates } from './lib.mjs';
import { offRecord } from './allergens.mjs';

const FILE = path.join(ROOT, 'data', 'allergens.json');
const DAY = 24 * 60 * 60 * 1000;
// Open Food Facts asks apps to name themselves.
const UA = 'chocolate-list-builder/1.0';
const FIELDS = 'code,product_name,brands,quantity,allergens_tags,traces_tags,ingredients_text';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let saved = { products: {} };
try { saved = JSON.parse(await readFile(FILE, 'utf8')); } catch { /* first run */ }
saved.products ||= {};

const all = process.argv.includes('--all');
const codes = [...new Set((await loadChocolates()).flatMap((c) => c.barcodes))];
const due = codes.filter((code) => all || !saved.products[code] || Date.now() - Date.parse(saved.products[code].fetched_at) > DAY);
let read = 0;
let failed = 0;
for (const code of due) {
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${FIELDS}`, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(20000),
    });
    // 404 with status 0 means Open Food Facts doesn't have it.
    const body = await res.json().catch(() => null);
    if (res.status === 404 || body?.status === 0) saved.products[code] = offRecord(code, null);
    else if (!res.ok || !body?.product) throw new Error(`HTTP ${res.status}`);
    else saved.products[code] = offRecord(code, body.product);
    read++;
  } catch (err) {
    failed++;
    console.warn(`${code}: ${err.message}; keeping the last result.`);
  }
  await wait(700); // well under Open Food Facts' 100 a minute
}
// Forget barcodes no chocolate uses any more.
for (const code of Object.keys(saved.products)) if (!codes.includes(code)) delete saved.products[code];
saved.checked_at = new Date().toISOString();
await mkdir(path.dirname(FILE), { recursive: true });
await writeFile(FILE, `${JSON.stringify(saved, null, 1)}\n`);
console.log(`Open Food Facts: ${codes.length} barcodes, ${read} read now, ${failed} failed.`);
