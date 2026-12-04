// Price and stock reports from the reader bookmarklet (site/report.html).
// A report arrives as a GitHub issue with a JSON block; .github/workflows/report.yml
// checks it and writes it into the chocolate's file as a typed price and stock,
// the same fields as the editor's "Price you saw" and "Stock you saw".
// Pure functions, no file or network access, so they can be tested.

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PRICE = /^\d{1,3}(?:\.\d{1,2})?$/;
const PRICE_KEYS = ['price', 'was_price', 'member_price', 'offer_ends', 'price_seen'];

const validDate = (s) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().startsWith(s);

/** The address in a comparable form: no www, no query, no trailing slash, lower case. */
export function sameUrl(a, b) {
  const norm = (v) => {
    try {
      const u = new URL(String(v));
      return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
    } catch {
      return '';
    }
  };
  return Boolean(a && b) && norm(a) !== '' && norm(a) === norm(b);
}

/** Check one entry and return it tidied, or throw with the reason. */
export function checkEntry(e, { today = new Date().toISOString().slice(0, 10) } = {}) {
  if (!e || typeof e !== 'object') throw new Error('An entry is not an object');
  const str = (v) => (v == null ? '' : String(v).trim());
  const out = {
    id: str(e.id),
    shop: str(e.shop),
    url: str(e.url),
    price: str(e.price),
    was_price: str(e.was_price),
    member_price: str(e.member_price),
    offer_ends: str(e.offer_ends),
    stock: str(e.stock),
    seen: str(e.seen),
  };
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(out.id) || out.id.length > 100) throw new Error(`Not a chocolate id: "${out.id}"`);
  if (!out.shop || out.shop.length > 40 || /[\n\r"]/.test(out.shop)) throw new Error(`Not a shop name: "${out.shop}"`);
  if (out.url && (!/^https:\/\/[^\s"'<>]+$/.test(out.url) || out.url.length > 500)) throw new Error(`Not a product link: "${out.url}"`);
  for (const k of ['price', 'was_price', 'member_price']) {
    if (out[k] && !PRICE.test(out[k])) throw new Error(`${k} isn't an amount in pounds: "${out[k]}"`);
    if (out[k]) out[k] = Number(out[k]).toFixed(2);
  }
  if (!out.price && (out.was_price || out.member_price || out.offer_ends)) throw new Error('A was price, card price or offer end needs the price too');
  if (out.was_price && Number(out.was_price) <= Number(out.price)) throw new Error('The was price must be more than the price');
  if (out.member_price && Number(out.member_price) >= Number(out.price)) throw new Error('The card price must be less than the price');
  if (out.offer_ends && !validDate(out.offer_ends)) throw new Error(`Not a date: "${out.offer_ends}"`);
  if (out.stock && !['in', 'out'].includes(out.stock)) throw new Error(`Stock must be "in" or "out": "${out.stock}"`);
  if (!out.price && !out.stock && !out.url) throw new Error('An entry needs a price, stock or a product link');
  if (!validDate(out.seen)) throw new Error(`Not a date seen: "${out.seen}"`);
  const days = (Date.parse(today) - Date.parse(out.seen)) / 86400000;
  if (days < -1) throw new Error(`The date seen (${out.seen}) is in the future`);
  if (days > 90) throw new Error(`The date seen (${out.seen}) is more than 90 days ago`);
  return out;
}

// ---------------------------------------------------------------------------
// New shops and new products, added from the reader
// ---------------------------------------------------------------------------

export const VEGAN = ['certified', 'accidentally', 'check'];
export const ALCOHOL = ['no', 'some', 'yes'];
const PLAIN = /^[^\u0000-\u001f\u007f<>{}[\]`|\\]*$/; // no control characters or markup
const WEIGHT = /\d\s*(?:g|kg|grams?)\b/i;

/** The file name for a chocolate's name: "M&S Chocolate Liqueurs" → "ms-chocolate-liqueurs". */
export function slugify(name) {
  return String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['’]/g, '').replace(/&/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90).replace(/-+$/, '');
}

/** Letters and digits only, for comparing names: "Sainsbury's" and "sainsburys" match. */
export const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Check a new shop: { name, website }. The name is written into two YAML files, so it's kept simple. */
export function checkNewShop(s) {
  const name = String(s?.name ?? '').trim().replace(/\s+/g, ' ');
  const website = String(s?.website ?? '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9 &'.!-]{0,38}[A-Za-z0-9.'!]$/.test(name)) {
    throw new Error(`A shop name needs 2 to 40 letters, digits, spaces and & ' . ! - only: "${name}"`);
  }
  let site = '';
  if (website) {
    let u;
    try { u = new URL(website); } catch { throw new Error(`Not a website address: "${website}"`); }
    if (u.protocol !== 'https:' || u.username || u.password) throw new Error(`A shop's website needs to start with https://: "${website}"`);
    site = u.origin;
  }
  return { name, website: site };
}

/** Check a new product and return it tidied, with its id. */
export function checkNewChocolate(c) {
  if (!c || typeof c !== 'object') throw new Error('A new product is not an object');
  const str = (v, max, what) => {
    const s = String(v ?? '').trim().replace(/\s+/g, ' ');
    if (s.length > max) throw new Error(`${what} is too long (${max} characters at most)`);
    if (!PLAIN.test(s)) throw new Error(`${what} has characters that aren't allowed`);
    return s;
  };
  const count = (v, what) => {
    const s = String(v ?? '').trim();
    if (!s) return null;
    if (!/^\d{1,3}$/.test(s) || Number(s) < 1) throw new Error(`${what} must be a whole number from 1 to 999`);
    return Number(s);
  };
  const out = {
    name: str(c.name, 100, 'The product name'),
    brand: str(c.brand, 60, 'The brand'),
    vegan: String(c.vegan ?? ''),
    contains_alcohol: String(c.contains_alcohol ?? ''),
    size: str(c.size, 60, 'The size'),
    pieces: count(c.pieces, 'Pieces per pack'),
    barcode: String(c.barcode ?? '').trim(),
    notes: str(c.notes, 600, 'The notes'),
    flavours: [],
  };
  if (out.name.length < 3 || !/[A-Za-z]/.test(out.name)) throw new Error('A new product needs a name');
  if (WEIGHT.test(out.name)) throw new Error(`Leave the weight out of the product name and put it under Size: "${out.name}"`);
  if (!VEGAN.includes(out.vegan)) throw new Error(`Vegan must be one of ${VEGAN.join(', ')}`);
  if (!ALCOHOL.includes(out.contains_alcohol)) throw new Error(`Contains alcohol must be one of ${ALCOHOL.join(', ')}`);
  if (out.barcode && !/^\d{8,14}$/.test(out.barcode)) throw new Error(`A barcode is 8 to 14 digits: "${out.barcode}"`);
  const fl = Array.isArray(c.flavours) ? c.flavours : [];
  if (fl.length > 12) throw new Error('12 flavours at most');
  for (const f of fl) {
    const flavour = str(f?.flavour, 40, 'A flavour');
    if (!flavour) continue;
    out.flavours.push({ flavour, detail: str(f?.detail, 80, 'A flavour detail'), qty: count(f?.qty, `The quantity of ${flavour}`) });
  }
  out.id = slugify(out.name);
  if (out.id.length < 3) throw new Error(`Can't make a file name from "${out.name}"`);
  return out;
}

/** Read the report's JSON block from an issue body: { entries, new_shops, new_chocolates }. */
export function parseReportAll(body, opts) {
  const blocks = [...String(body || '').matchAll(/```json\s*\n([\s\S]*?)\n```/g)];
  if (!blocks.length) throw new Error('No ```json block in the issue');
  let d;
  try {
    d = JSON.parse(blocks.at(-1)[1]);
  } catch {
    throw new Error("The ```json block isn't valid JSON");
  }
  if (d?.v !== 1 || !Array.isArray(d.entries) || !d.entries.length) throw new Error('The report has no entries');
  if (d.entries.length > 20) throw new Error('Too many entries in one report (20 at most)');
  const shops = Array.isArray(d.new_shops) ? d.new_shops : [];
  const chocs = Array.isArray(d.new_chocolates) ? d.new_chocolates : [];
  if (shops.length > 5 || chocs.length > 3) throw new Error('5 new shops and 3 new products at most in one report');
  return {
    entries: d.entries.map((e) => checkEntry(e, opts)),
    new_shops: shops.map(checkNewShop),
    new_chocolates: chocs.map(checkNewChocolate),
  };
}

/** Just the entries (kept for the price-only reports). */
export const parseReport = (body, opts) => parseReportAll(body, opts).entries;

/** Add a shop to shops.yml's text, after the last shop. */
export function addShopToList(text, shop) {
  const crlf = text.includes('\r\n');
  const t = text.replace(/\r\n/g, '\n').replace(/\n*$/, '\n');
  const out = `${t}  - name: ${shop.name}\n    website:${shop.website ? ` ${shop.website}` : ''}\n`;
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

/** Add a shop to the editor's shop options in .pages.yml (the list after "label: Shop"). */
export function addShopToEditor(text, shop) {
  const crlf = text.includes('\r\n');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const label = lines.findIndex((l) => /^\s+label: Shop\s*$/.test(l));
  if (label < 0) throw new Error("Couldn't find the shop list in .pages.yml");
  let i = lines.findIndex((l, k) => k > label && /^\s+values:\s*$/.test(l));
  if (i < 0) throw new Error("Couldn't find the shop options in .pages.yml");
  const indent = lines[i + 1].match(/^(\s*)- /)?.[1];
  if (!indent) throw new Error("Couldn't read the shop options in .pages.yml");
  i++;
  while (lines[i]?.startsWith(`${indent}- `)) i++;
  lines.splice(i, 0, `${indent}- "${shop.name}"`);
  const out = lines.join('\n');
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

const yamlValue = (k, v) => (['price', 'was_price', 'member_price'].includes(k) ? `"${v}"` : v);

/**
 * Write one entry into a chocolate file's text, changing only the lines it
 * needs. The shop link is the one with the same address, or else the only
 * link at that shop; with none, a link is added. A new price replaces the
 * whole typed price (was price, card price, offer end and date with it),
 * except that the same price reported without them keeps them.
 * Returns { text, index, change }: index is the link's place in the shops
 * list, and change says what was done.
 */
export function applyEntry(text, e) {
  const crlf = text.includes('\r\n');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const si = lines.findIndex((l) => /^shops:\s*(?:\[\])?\s*$/.test(l));
  if (si < 0) throw new Error('No shops list in the file');
  if (lines[si].includes('[]')) lines[si] = 'shops:';

  // The link blocks: "  - shop: X" and the indented lines under it.
  let end = si + 1;
  const blocks = [];
  while (end < lines.length && (lines[end].startsWith('  ') || (lines[end] === '' && lines.slice(end).some((l) => l.startsWith('  - '))))) {
    if (lines[end].startsWith('  - ')) blocks.push({ start: end });
    end++;
  }
  blocks.forEach((b, i) => { b.end = i + 1 < blocks.length ? blocks[i + 1].start : end; });
  const keyLine = (b, k) => {
    for (let i = b.start; i < b.end; i++) if (lines[i].replace(/^ {2}- /, '    ').startsWith(`    ${k}:`)) return i;
    return -1;
  };
  const read = (b, k) => {
    const i = keyLine(b, k);
    return i < 0 ? '' : lines[i].replace(/^ {2}- /, '    ').slice(k.length + 5).trim().replace(/^(["'])(.*)\1$/, '$2');
  };

  let b = blocks.find((x) => e.url && sameUrl(read(x, 'url'), e.url));
  let how = 'updated';
  if (!b) {
    const atShop = blocks.filter((x) => read(x, 'shop') === e.shop);
    if (atShop.length > 1) throw new Error(`${e.id} has ${atShop.length} links at ${e.shop} and none with this address, so it isn't clear which one to change`);
    b = atShop[0];
  }
  if (b && read(b, 'shop') !== e.shop) throw new Error(`The link with this address is at ${read(b, 'shop')}, not ${e.shop}`);
  if (!b) {
    const add = [`  - shop: ${e.shop}`, `    url: ${e.url}`.trimEnd(), `    auto_check: ${e.url ? 'true' : 'false'}`];
    lines.splice(end, 0, ...add);
    b = { start: end, end: end + add.length };
    how = 'added';
  }

  const set = (k, v) => {
    const i = keyLine(b, k);
    if (!v) {
      if (i >= 0) { lines.splice(i, 1); b.end--; }
      return;
    }
    const line = `    ${k}: ${yamlValue(k, v)}`;
    if (i >= 0) lines[i] = i === b.start ? line.replace(/^ {4}/, '  - ') : line;
    else {
      // After the block's last indented line (not after blank lines).
      let at = b.end;
      while (at > b.start + 1 && lines[at - 1] === '') at--;
      lines.splice(at, 0, line);
      b.end++;
    }
  };
  if (e.url && !read(b, 'url')) set('url', e.url);
  const did = [];
  if (e.price) {
    // The same price as before and no different offer reported: anything the
    // report left blank (Trolley never shows card prices or offer ends) keeps
    // what's already recorded, as long as that offer hasn't ended.
    const kept = [];
    const ends = read(b, 'offer_ends');
    const v = { ...e };
    const OFFER = [['was_price', 'was'], ['member_price', 'card price'], ['offer_ends', 'offer ends']];
    const amount = (k, x) => (k === 'offer_ends' ? x : Number(x));
    const newOffer = OFFER.some(([k]) => e[k] && amount(k, e[k]) !== amount(k, read(b, k)));
    if (Number(read(b, 'price')) === Number(e.price) && !(ends && ends < e.seen) && !newOffer) {
      for (const [k, label] of OFFER) {
        if (e[k] || !read(b, k)) continue;
        v[k] = read(b, k);
        kept.push(`${label} ${k === 'offer_ends' ? v[k] : `£${v[k]}`}`);
      }
    }
    for (const k of PRICE_KEYS) set(k, k === 'price_seen' ? e.seen : v[k]);
    did.push(`£${e.price}${e.was_price ? ` (was £${e.was_price})` : ''}${e.member_price ? ` (card price £${e.member_price})` : ''}${kept.length ? ` (kept ${kept.join(', ')})` : ''}`);
  }
  if (e.stock) {
    set('stock', e.stock);
    set('stock_seen', e.seen);
    did.push(e.stock === 'in' ? 'in stock' : 'out of stock');
  }
  const out = lines.join('\n');
  return { text: crlf ? out.replace(/\n/g, '\r\n') : out, index: blocks.includes(b) ? blocks.indexOf(b) : blocks.length, change: did.length ? `${e.id} at ${e.shop}: ${did.join(', ')} on ${e.seen} (link ${how})` : `${e.id} at ${e.shop}: link ${how}` };
}
