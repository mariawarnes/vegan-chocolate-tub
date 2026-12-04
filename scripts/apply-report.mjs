// Writes a price and stock report from the reader bookmarklet into the
// chocolate files. Run by .github/workflows/report.yml with the issue's text in
// REPORT_BODY. Prints what changed; writes nothing if any entry is wrong.
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { CONTENT_DIR, SHOPS_FILE, normaliseChocolate } from './lib.mjs';
import { parseReport, applyEntry, sameUrl } from './report.mjs';

const entries = parseReport(process.env.REPORT_BODY || '');
const shops = (yaml.load(await readFile(SHOPS_FILE, 'utf8')).shops || []).map((s) => s.name);

const files = new Map();
const changes = [];
for (const e of entries) {
  if (!shops.includes(e.shop)) throw new Error(`${e.shop} isn't in the shop list (content/shops.yml)`);
  const file = path.join(CONTENT_DIR, `${e.id}.yml`);
  if (!existsSync(file)) throw new Error(`No chocolate called ${e.id}`);
  const before = files.get(file) ?? (await readFile(file, 'utf8'));
  const { text, change } = applyEntry(before, e);
  // The file must still read, and the link must now have what was reported.
  const c = normaliseChocolate(yaml.load(text), e.id);
  const link = c.shops.find((s) => s.shop === e.shop && (!e.url || !s.url || sameUrl(s.url, e.url)));
  if (!link) throw new Error(`${e.id}: the ${e.shop} link went missing`);
  if (e.price && (link.price !== Number(e.price) || link.price_seen !== e.seen)) throw new Error(`${e.id}: the price didn't save`);
  if (e.stock && (link.stock !== e.stock || link.stock_seen !== e.seen)) throw new Error(`${e.id}: the stock didn't save`);
  files.set(file, text);
  changes.push(change);
}
for (const [file, text] of files) await writeFile(file, text);
console.log(changes.map((c) => `- ${c}`).join('\n'));
