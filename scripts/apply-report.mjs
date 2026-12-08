// Writes a report from the price reader (site/report.html) into the content:
// any new shops (content/shops.yml and the editor's shop list in .pages.yml),
// any new products (a new file in content/chocolates), then the prices, stock
// and links. Run by .github/workflows/report.yml with the issue's text in
// REPORT_BODY. Prints what changed; writes nothing if anything is wrong.
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { ROOT, CONTENT_DIR, SHOPS_FILE, FLAVOURS_FILE, normaliseChocolate, loadChocolates } from './lib.mjs';
import { parseReportAll, applyEntry, addShopToList, addShopToEditor, addFlavourToList, addFlavourToEditor, squash, samePack, fullName } from './report.mjs';

const PAGES_FILE = path.join(ROOT, '.pages.yml');
const report = parseReportAll(process.env.REPORT_BODY || '');
const files = new Map();
const read = async (file) => files.get(file) ?? (await readFile(file, 'utf8'));
const changes = [];

// New shops. One already on the list (by name, ignoring case and punctuation) is used as it is.
const shops = (yaml.load(await read(SHOPS_FILE)).shops || []).map((s) => s.name);
const shopName = new Map(shops.map((s) => [squash(s), s]));
for (const s of report.new_shops) {
  if (shopName.has(squash(s.name))) {
    changes.push(`${s.name}: already a shop, as ${shopName.get(squash(s.name))}`);
    continue;
  }
  files.set(SHOPS_FILE, addShopToList(await read(SHOPS_FILE), s));
  files.set(PAGES_FILE, addShopToEditor(await read(PAGES_FILE), s));
  shopName.set(squash(s.name), s.name);
  changes.push(`New shop: ${s.name}${s.website ? ` (${s.website})` : ''}`);
}
// Entries name a shop as the reader spelled it; use the list's spelling.
for (const e of report.entries) {
  const known = shopName.get(squash(e.shop));
  if (!known) throw new Error(`${e.shop} isn't in the shop list (content/shops.yml)`);
  e.shop = known;
}

// New flavours. One already on the list (ignoring case and punctuation) is used as it is.
const flavourName = new Map((yaml.load(await read(FLAVOURS_FILE)).flavours || []).map((f) => [squash(f.name), f.name]));
for (const f of report.new_flavours) {
  if (flavourName.has(squash(f.name))) {
    changes.push(`${f.name}: already a flavour, as ${flavourName.get(squash(f.name))}`);
    continue;
  }
  files.set(FLAVOURS_FILE, addFlavourToList(await read(FLAVOURS_FILE), f));
  files.set(PAGES_FILE, addFlavourToEditor(await read(PAGES_FILE), f));
  flavourName.set(squash(f.name), f.name);
  changes.push(`New flavour: ${f.name}${f.icon ? ` ${f.icon}` : ''}`);
}
// A product's flavours use the list's spelling.
const spell = (k) => flavourName.get(squash(k)) || k;
for (const c of report.new_chocolates) for (const f of c.flavours) { f.flavour = spell(f.flavour); if (f.also) f.also = f.also.map(spell); }

// New products.
const existing = await loadChocolates();
const flavours = [...flavourName.values()];
const q = (v) => yaml.dump(v, { lineWidth: -1 }).trim();
for (const c of report.new_chocolates) {
  const file = path.join(CONTENT_DIR, `${c.id}.yml`);
  const same = existing.find((x) => x.id === c.id || squash(fullName(x)) === squash(fullName(c)));
  if (same || existsSync(file)) throw new Error(`There's already a chocolate called ${same ? fullName(same) : c.id}: report it as that one`);
  for (const f of c.flavours) for (const k of [f.flavour, ...(f.also || [])].filter(Boolean)) if (!flavours.includes(k)) throw new Error(`"${k}" isn't in the flavour list (content/flavours.yml)`);
  const mine = report.entries.filter((e) => e.id === c.id);
  if (!mine.length) throw new Error(`The new product ${c.name} has no shop in the report`);
  // Seen where it was listed and not out of stock; an out-of-stock report isn't a sighting.
  const listed = mine.filter((e) => e.stock !== 'out');
  const seen = listed.map((e) => e.seen).sort().pop() || '';
  const where = [...new Set(listed.map((e) => e.shop))];
  const text = [
    `name: ${q(c.name)}`,
    `brand: ${c.brand ? q(c.brand) : ''}`.trimEnd(),
    `vegan: ${c.vegan}`,
    `contains_alcohol: "${c.contains_alcohol}"`,
    // One pack: its size, pieces and barcode, as far as they're known.
    c.size || c.pieces || c.barcode
      ? ['packs:', ...[c.size && `size: ${q(c.size)}`, c.pieces && `pieces: ${c.pieces}`, c.barcode && `barcodes: ["${c.barcode}"]`].filter(Boolean).map((x, i) => (i ? `    ${x}` : `  - ${x}`))].join('\n')
      : 'packs: []',
    c.flavours.length
      ? `flavours:\n${c.flavours.map((f) => `  - flavour:${f.flavour ? ` ${q(f.flavour)}` : ''}\n${f.also?.length ? `    also: [${f.also.map(q).join(', ')}]\n` : ''}${f.texture?.length ? `    texture: [${f.texture.join(', ')}]\n` : ''}${f.detail ? `    detail: ${q(f.detail)}\n` : ''}    qty:${f.qty ? ` ${f.qty}` : ''}${f.not_vegan ? `\n    not_vegan: ${q(f.not_vegan)}` : ''}`).join('\n')}`
      : 'flavours: []',
    'shops: []',
    `last_seen:${seen ? ` ${seen}` : ''}`,
    `seen_where:${where.length ? ` ${q(`${where.join(' and ')} website${where.length > 1 ? 's' : ''}`)}` : ''}`,
    ...(c.notes ? [`notes: ${q(c.notes)}`] : []),
    '',
  ].join('\n');
  normaliseChocolate(yaml.load(text), c.id); // must read back
  files.set(file, text);
  existing.push({ id: c.id, name: c.name, brand: c.brand });
  changes.push(`New product: ${fullName(c)} (${c.id})`);
}

// Prices, stock and links.
for (const e of report.entries) {
  const file = path.join(CONTENT_DIR, `${e.id}.yml`);
  if (!files.has(file) && !existsSync(file)) throw new Error(`No chocolate called ${e.id}`);
  const { text, index, change } = applyEntry(await read(file), e);
  // The file must still read, and the link must now have what was reported.
  const c = normaliseChocolate(yaml.load(text), e.id);
  const link = c.shops[index];
  if (!link || link.shop !== e.shop) throw new Error(`${e.id}: the ${e.shop} link went missing`);
  if (e.price && (link.price !== Number(e.price) || link.price_seen !== e.seen)) throw new Error(`${e.id}: the price didn't save`);
  if (e.stock && (link.stock !== e.stock || link.stock_seen !== e.seen)) throw new Error(`${e.id}: the stock didn't save`);
  if (e.size && !samePack(link.size || (c.sizes.length === 1 ? c.sizes[0] : ''), e.size)) throw new Error(`${e.id}: the pack size didn't save`);
  if (e.size && !c.sizes.some((z) => samePack(z, e.size))) throw new Error(`${e.id}: the size ${e.size} isn't in its sizes`);
  files.set(file, text);
  changes.push(change);
}

// The shop list and the editor's options must still match.
if (files.has(SHOPS_FILE)) {
  const list = yaml.load(files.get(SHOPS_FILE)).shops.map((s) => s.name);
  const cms = yaml.load(files.get(PAGES_FILE));
  const field = cms.content.find((x) => x.name === 'chocolates').fields.find((f) => f.name === 'shops').fields.find((f) => f.name === 'shop');
  if (JSON.stringify([...field.options.values].sort()) !== JSON.stringify([...list].sort())) throw new Error("The shop list and the editor's shop options don't match");
}

// So must the flavour list and the editor's flavour options.
if (files.has(FLAVOURS_FILE)) {
  const list = yaml.load(files.get(FLAVOURS_FILE)).flavours.map((f) => f.name);
  const cms = yaml.load(await read(PAGES_FILE));
  const field = cms.content.find((x) => x.name === 'chocolates').fields.find((f) => f.name === 'flavours').fields.find((f) => f.name === 'flavour');
  if (JSON.stringify(field.options.values) !== JSON.stringify(list)) throw new Error("The flavour list and the editor's flavour options don't match");
}

for (const [file, text] of files) await writeFile(file, text);
console.log(changes.map((c) => `- ${c}`).join('\n'));
