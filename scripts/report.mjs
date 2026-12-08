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
    size: str(e.size),
    pieces: str(e.pieces),
    // The barcode the shop's page gives, added to the pack when it's new.
    barcode: str(e.barcode).replace(/\D/g, ''),
  };
  if (out.barcode && !/^\d{8,14}$/.test(out.barcode)) out.barcode = '';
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
  if (out.size && (out.size.length > 60 || !PLAIN.test(out.size) || !/[A-Za-z0-9]/.test(out.size))) throw new Error(`Not a pack size: "${out.size}"`);
  if (out.pieces && (!/^\d{1,3}$/.test(out.pieces) || Number(out.pieces) < 1)) throw new Error(`Pieces in the pack must be a whole number from 1 to 999: "${out.pieces}"`);
  if (out.pieces && !out.size) throw new Error('Pieces in the pack need the pack size too');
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
/** How a piece feels to eat; a flavour row can have more than one. */
export const TEXTURES = ['Solid', 'Soft filled', 'Chewy filled', 'Liquid filled', 'Crunchy'];
/** A row's textures from the list, in its order, matched ignoring case. */
export const textureList = (v) => TEXTURES.filter((t) => (Array.isArray(v) ? v : v ? [v] : []).some((x) => String(x || '').trim().toLowerCase() === t.toLowerCase()));
const PLAIN = /^[^\u0000-\u001f\u007f<>{}[\]`|\\]*$/; // no control characters or markup
const WEIGHT = /\d\s*(?:g|kg|grams?)\b/i;

/** The file name for a chocolate's name: "M&S Chocolate Liqueurs" → "ms-chocolate-liqueurs". */
export function slugify(name) {
  return String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['’]/g, '').replace(/&/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90).replace(/-+$/, '');
}

/** A product name without its brand in front: ("Whitakers Ginger Creams", "Whitakers") → "Ginger Creams". */
export function stripBrand(name, brand) {
  const n = String(name || '').trim();
  const b = String(brand || '').trim();
  if (!b || !n.toLowerCase().startsWith(`${b.toLowerCase()} `)) return n;
  return n.slice(b.length).replace(/^[\s,:–-]+/, '');
}

/** The name a chocolate is shown by: its brand, then its name ("Whitakers" + "Ginger Creams"). */
export const fullName = (c) => (c.brand ? `${c.brand} ${c.name}` : c.name);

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

/** Check a new flavour: { name, icon }. The icon is optional and is one emoji. */
export function checkNewFlavour(f) {
  const name = String(f?.name ?? '').trim().replace(/\s+/g, ' ');
  const icon = String(f?.icon ?? '').trim();
  if (!/^[A-Za-z][A-Za-z0-9 &'-]{0,28}[A-Za-z0-9]$/.test(name)) throw new Error(`A flavour name needs 2 to 30 letters, digits, spaces and & ' - only: "${name}"`);
  if (icon && (icon.length > 16 || /[\x00-\x7f]/.test(icon) || !/^\p{Extended_Pictographic}/u.test(icon) || !/^[\p{Extended_Pictographic}\p{Emoji_Component}‍️]+$/u.test(icon))) {
    throw new Error(`A flavour's icon is one emoji: "${icon}"`);
  }
  // Written like the list's own: a capital first letter, the rest as typed.
  return { name: name.charAt(0).toUpperCase() + name.slice(1), icon };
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
  out.name = stripBrand(out.name, out.brand);
  if (out.name.length < 3 || !/[A-Za-z]/.test(out.name)) throw new Error('A new product needs a name');
  if (WEIGHT.test(out.name)) throw new Error(`Leave the weight out of the product name and put it under Size: "${out.name}"`);
  if (!VEGAN.includes(out.vegan)) throw new Error(`Vegan must be one of ${VEGAN.join(', ')}`);
  if (!ALCOHOL.includes(out.contains_alcohol)) throw new Error(`Contains alcohol must be one of ${ALCOHOL.join(', ')}`);
  if (out.barcode && !/^\d{8,14}$/.test(out.barcode)) throw new Error(`A barcode is 8 to 14 digits: "${out.barcode}"`);
  const fl = Array.isArray(c.flavours) ? c.flavours : [];
  if (fl.length > 12) throw new Error('12 flavours at most');
  for (const f of fl) {
    const flavour = str(f?.flavour, 40, 'A flavour');
    const nv = str(f?.not_vegan, 60, "Why a flavour isn't vegan");
    // A row that isn't vegan needs no flavour, just its own name.
    if (!flavour && !(nv && str(f?.detail, 80, 'A flavour detail'))) continue;
    const row = { flavour, detail: str(f?.detail, 80, 'A flavour detail'), qty: count(f?.qty, `The quantity of ${flavour}`) };
    const also = (Array.isArray(f?.also) ? f.also : [f?.also]).map((x) => str(x, 40, 'A flavour')).filter((x) => x && squash(x) !== squash(flavour));
    if (also.length > 3) throw new Error(`${flavour}: 3 other flavours at most`);
    if (also.length) row.also = [...new Set(also)];
    const texture = textureList(f?.texture);
    if (texture.length) row.texture = texture;
    if (nv) row.not_vegan = nv;
    out.flavours.push(row);
  }
  out.id = slugify(fullName(out)); // brand and name, as the existing files are
  if (out.id.length < 3) throw new Error(`Can't make a file name from "${out.name}"`);
  return out;
}

/** Read the report's JSON block from an issue body: { entries, new_shops, new_chocolates, new_flavours }. */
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
  const flavours = Array.isArray(d.new_flavours) ? d.new_flavours : [];
  if (shops.length > 5 || chocs.length > 3 || flavours.length > 5) throw new Error('5 new shops, 3 new products and 5 new flavours at most in one report');
  const out = {
    entries: d.entries.map((e) => checkEntry(e, opts)),
    new_shops: shops.map(checkNewShop),
    new_chocolates: chocs.map(checkNewChocolate),
    new_flavours: flavours.map(checkNewFlavour),
  };
  // A flavour only the non-vegan pieces have isn't worth adding to the list: the
  // site's flavour filter leaves those pieces out, so nothing would turn up for it.
  for (const f of out.new_flavours) {
    const uses = out.new_chocolates.flatMap((c) => c.flavours).filter((x) => [x.flavour, ...(x.also || [])].some((k) => squash(k) === squash(f.name)));
    if (uses.length && uses.every((x) => x.not_vegan)) {
      throw new Error(`${f.name} is only in pieces that aren't vegan, so it isn't added as a new flavour: choose the nearest one from the list and type its name in “Its own name”`);
    }
  }
  return out;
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

/** Add a value to a select field's options in .pages.yml: the list after "label: <label>". */
function addEditorOption(text, label, value) {
  const crlf = text.includes('\r\n');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const at = lines.findIndex((l) => l.trim() === `label: ${label}`);
  if (at < 0) throw new Error(`Couldn't find the ${label} field in .pages.yml`);
  let i = lines.findIndex((l, k) => k > at && /^\s+values:\s*$/.test(l));
  if (i < 0) throw new Error(`Couldn't find the ${label} options in .pages.yml`);
  const indent = lines[i + 1].match(/^(\s*)- /)?.[1];
  if (!indent) throw new Error(`Couldn't read the ${label} options in .pages.yml`);
  i++;
  while (lines[i]?.startsWith(`${indent}- `)) i++;
  lines.splice(i, 0, `${indent}- ${JSON.stringify(value)}`);
  const out = lines.join('\n');
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

/** Add a shop to the editor's shop options in .pages.yml. */
export const addShopToEditor = (text, shop) => addEditorOption(text, 'Shop', shop.name);

/** Add a flavour to the editor's flavour options in .pages.yml. */
// Both flavour pickers: a row's flavour, and the others it also tastes of.
export const addFlavourToEditor = (text, flavour) => addEditorOption(addEditorOption(text, 'Flavour', flavour.name), 'Also tastes of', flavour.name);

/** Add a flavour to flavours.yml's text, after the last one. */
export function addFlavourToList(text, flavour) {
  const crlf = text.includes('\r\n');
  const t = text.replace(/\r\n/g, '\n').replace(/\n*$/, '\n');
  const out = `${t}  - name: ${yamlText(flavour.name)}\n    icon:${flavour.icon ? ` ${flavour.icon}` : ''}\n`;
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

// ---------------------------------------------------------------------------
// Pack sizes
// ---------------------------------------------------------------------------

/** Grams in a size: "200g carton" 200, "1.2kg" 1200, "5 x 53g" 265 (as the page works it out). */
export function sizeGrams(size) {
  const z = String(size || '');
  const unit = (u) => (u.toLowerCase() === 'kg' ? 1000 : 1);
  const multi = /(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(kg|g)\b/i.exec(z);
  if (multi) return Math.round(Number(multi[1]) * Number(multi[2]) * unit(multi[3]));
  const m = /(\d+(?:\.\d+)?)\s*(kg|g)\b/i.exec(z);
  return m ? Math.round(Number(m[1]) * unit(m[2])) : null;
}
/** Pieces named in a size: "6-piece pack" 6, "200g carton (11 pieces)" 11. */
export function sizeCount(size) {
  const m = /(?:^|[^\d.])(\d+)[\s-]*(?:x\b|×|pieces?\b|pcs\b|pack\b|balls?\b|bars?\b|chocolates\b|truffles\b|coins\b)/i.exec(String(size || ''));
  return m ? Number(m[1]) : null;
}
/** Whether two sizes are the same pack: "400g" and "400g tub" are; "6-piece pack" and "16-piece pack" aren't. */
export function samePack(a, b) {
  if (!a || !b) return false;
  const ga = sizeGrams(a);
  const gb = sizeGrams(b);
  if (ga && gb) return ga === gb;
  const ca = sizeCount(a);
  const cb = sizeCount(b);
  if (ca && cb) return ca === cb;
  return squash(a) === squash(b);
}
/** A size as a YAML value: plain when it reads back as the same text, quoted otherwise. */
const yamlText = (v) => (/^[A-Za-z0-9][A-Za-z0-9 ().,&'\/×%-]*$/.test(v) && !/^(?:[\d.]+|true|false|null|yes|no|on|off|y|n)$/i.test(v) ? v : JSON.stringify(v));

const yamlValue = (k, v) => (['price', 'was_price', 'member_price'].includes(k) ? `"${v}"` : k === 'size' ? yamlText(v) : v);

/** The packs list in a chocolate file's lines: each pack's size and pieces, and where its lines are. */
function readPackLines(lines) {
  const pl = lines.findIndex((l) => /^packs:/.test(l));
  if (pl < 0 || /^packs:\s*\[\s*\]\s*$/.test(lines[pl])) return [];
  if (!/^packs:\s*$/.test(lines[pl])) throw new Error("Couldn't read the chocolate's packs");
  const packs = [];
  for (let i = pl + 1; /^ {2}[- ] /.test(lines[i] || ''); i++) {
    if (lines[i].startsWith('  - ')) packs.push({ start: i, end: i + 1, size: '', pieces: null });
    const p = packs.at(-1);
    p.end = i + 1;
    const kv = /^ {4}(size|pieces):\s*(.*?)\s*$/.exec(lines[i].replace(/^ {2}- /, '    '));
    if (kv) p[kv[1]] = kv[1] === 'pieces' ? Number(kv[2]) || null : kv[2].replace(/^(["'])(.*)\1$/, '$2');
  }
  return packs;
}
/**
 * Put a barcode on the pack of this size (or the only pack; with none, a new
 * one), unless the file has it already or the pack isn't known. Says what it
 * did, or ''.
 */
function barcodeInto(lines, code, size) {
  if (!code || lines.some((l) => l.includes(code))) return '';
  const all = readPackLines(lines);
  if (!all.length) {
    const pe = lines.findIndex((l) => /^packs:\s*\[\s*\]\s*$/.test(l));
    if (pe >= 0) lines.splice(pe, 1);
    lines.splice(lines.findIndex((l) => /^shops:/.test(l)), 0, 'packs:', `  - barcodes: ["${code}"]`);
    return `barcode ${code}`;
  }
  const p = all.length === 1 ? all[0] : all.find((x) => x.size && size && samePack(x.size, size));
  if (!p) return '';
  addBarcode(lines, p, code);
  return `barcode ${code}${all.length > 1 ? ` for the ${p.size} pack` : ''}`;
}

/**
 * A barcode read from a shop link's page, into the chocolate file's text: on
 * the pack that link sells. Returns { text, change }, or null when there's
 * nothing to add (already there, no such link, or its pack isn't known).
 */
export function addLinkBarcode(text, url, code) {
  const crlf = text.includes('\r\n');
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const si = lines.findIndex((l) => /^shops:\s*$/.test(l));
  if (si < 0) return null;
  let size = null;
  let found = false;
  for (let i = si + 1; i < lines.length && (lines[i].startsWith('  ') || lines[i] === ''); i++) {
    if (lines[i].startsWith('  - ')) {
      if (found) break;
      size = '';
    }
    const l = lines[i].replace(/^ {2}- /, '    ');
    if (l.startsWith('    url:') && sameUrl(l.slice(8).trim().replace(/^(["'])(.*)\1$/, '$2'), url)) found = true;
    if (l.startsWith('    size:')) size = l.slice(9).trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  if (!found) return null;
  const change = barcodeInto(lines, code, size);
  if (!change) return null;
  const out = lines.join('\n');
  return { text: crlf ? out.replace(/\n/g, '\r\n') : out, change };
}

/** Add a barcode to a pack: to its barcodes list (inline or one per line), or as a new list. */
function addBarcode(lines, p, code) {
  for (let i = p.start; i < p.end; i++) {
    const l = lines[i].replace(/^ {2}- /, '    ');
    if (!l.startsWith('    barcodes:')) continue;
    const inline = /^(.*barcodes:\s*\[)(.*?)\]\s*$/.exec(lines[i]);
    if (inline) { lines[i] = `${inline[1]}${inline[2].trim() ? `${inline[2].trim()}, ` : ''}"${code}"]`; return; }
    let at = i + 1;
    while (at < p.end && /^ {6}- /.test(lines[at])) at++;
    if (/^\s*barcodes:\s*$/.test(lines[i])) { lines.splice(at, 0, `      - "${code}"`); return; }
    lines[i] = lines[i].replace(/barcodes:.*$/, `barcodes: ["${code}"]`);
    return;
  }
  lines.splice(p.end, 0, `    barcodes: ["${code}"]`);
}
/** Set a pack's size or pieces line. */
function packLine(lines, p, k, v) {
  for (let i = p.start; i < p.end; i++) {
    if (lines[i].replace(/^ {2}- /, '    ').startsWith(`    ${k}:`)) { lines[i] = `${lines[i].startsWith('  - ') ? '  - ' : '    '}${k}: ${v}`; return; }
  }
  // size first; pieces after the size.
  if (k === 'size') { lines[p.start] = lines[p.start].replace(/^ {2}- /, '    '); lines.splice(p.start, 0, `  - size: ${v}`); }
  else lines.splice(p.start + 1, 0, `    pieces: ${v}`);
}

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

  // The chocolate's packs (each size, with its pieces), and the pack a link
  // sells: its own size, or the chocolate's only pack. A link without a size on
  // a chocolate with several sells one of them, not known which.
  const packs = readPackLines(lines);
  const sizes = packs.map((p) => p.size).filter(Boolean);
  const packOf = (x) => read(x, 'size') || (packs.length === 1 ? packs[0].size : '');
  // The only pack, with no size yet, takes the reported one.
  const nameOnly = e.size && packs.length === 1 && !packs[0].size;
  const newSize = e.size && !nameOnly && !sizes.some((z) => samePack(z, e.size)) ? e.size : '';

  let b = blocks.find((x) => e.url && sameUrl(read(x, 'url'), e.url));
  let how = 'updated';
  if (b && read(b, 'shop') !== e.shop) throw new Error(`The link with this address is at ${read(b, 'shop')}, not ${e.shop}`);
  if (b && e.size && packOf(b) && !samePack(packOf(b), e.size)) throw new Error(`The ${e.shop} link with this address is for the ${packOf(b)} pack, not ${e.size}. If that's wrong, change it in the editor`);
  if (!b) {
    let atShop = blocks.filter((x) => read(x, 'shop') === e.shop);
    if (e.size) {
      // The link for this pack; else one whose pack isn't known, as long as
      // it isn't another page.
      const same = atShop.filter((x) => samePack(packOf(x), e.size));
      atShop = same.length ? same : atShop.filter((x) => !packOf(x) && (!e.url || !read(x, 'url')));
    }
    if (atShop.length > 1) throw new Error(`${e.id} has ${atShop.length} links${e.size ? ` for the ${e.size} pack` : ''} at ${e.shop} and none with this address, so it isn't clear which one to change`);
    b = atShop[0];
  }
  // A link says its size when the chocolate comes in more than one (or will).
  const sayPack = e.size && (packs.length > 1 || newSize);
  if (!b) {
    const add = [`  - shop: ${e.shop}`, `    url: ${e.url}`.trimEnd(), `    auto_check: ${e.url ? 'true' : 'false'}`];
    if (sayPack) add.push(`    size: ${yamlText(e.size)}`);
    lines.splice(end, 0, ...add);
    b = { start: end, end: end + add.length };
    how = 'added';
  }

  const setIn = (x, k, v) => {
    const i = keyLine(x, k);
    if (!v) {
      if (i >= 0) { lines.splice(i, 1); x.end--; }
      return;
    }
    const line = `    ${k}: ${yamlValue(k, v)}`;
    if (i >= 0) lines[i] = i === x.start ? line.replace(/^ {4}/, '  - ') : line;
    else {
      // After the block's last indented line (not after blank lines).
      let at = x.end;
      while (at > x.start + 1 && lines[at - 1] === '') at--;
      // The pack goes with the link's address, before its price and stock.
      if (k === 'size') at = Math.max(...['shop', 'url', 'auto_check'].map((n) => keyLine(x, n))) + 1;
      lines.splice(at, 0, line);
      x.end++;
    }
  };
  const set = (k, v) => setIn(b, k, v);
  if (how === 'updated' && sayPack && !read(b, 'size')) {
    set('size', e.size);
    how = `updated, for the ${e.size} pack`;
  }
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
  if (newSize) {
    // A second size: the links that sold the only size until now say so, so
    // they aren't taken for the new one. Last first, so the line numbers hold.
    if (packs.length === 1 && packs[0].size) {
      const others = blocks.filter((x) => x !== b && !read(x, 'size')).sort((x, y) => y.start - x.start);
      for (const x of others) setIn(x, 'size', packs[0].size);
      if (others.length) did.push(`the other ${others.length === 1 ? 'link is' : `${others.length} links are`} now marked as the ${packs[0].size} pack`);
    }
    const item = [`  - size: ${yamlText(newSize)}`, ...(e.pieces ? [`    pieces: ${e.pieces}`] : [])];
    const pl = lines.findIndex((l) => /^packs:/.test(l));
    if (pl < 0) lines.splice(lines.findIndex((l) => /^shops:/.test(l)), 0, 'packs:', ...item);
    else {
      lines[pl] = 'packs:';
      let at = pl + 1;
      while (/^ {2}[- ] /.test(lines[at] || '')) at++;
      lines.splice(at, 0, ...item);
    }
    did.push(`new size ${newSize}${e.pieces ? ` (${e.pieces} pieces)` : ''}`);
  } else if (e.size || e.pieces) {
    // The pack it named: its size, when it had none, and its pieces, when not known.
    const p = nameOnly ? packs[0] : packs.find((x) => x.size && samePack(x.size, e.size || packOf(b)));
    if (p && nameOnly) { packLine(lines, p, 'size', yamlText(e.size)); did.push(`its pack is ${e.size}`); }
    if (p && e.pieces && !p.pieces) { packLine(lines, readPackLines(lines).find((x) => x.start === p.start), 'pieces', e.pieces); did.push(`${e.pieces} pieces in the ${e.size || p.size} pack`); }
  }
  const bc = e.barcode && barcodeInto(lines, e.barcode, e.size || packOf(b));
  if (bc) did.push(bc);
  const out = lines.join('\n');
  return { text: crlf ? out.replace(/\n/g, '\r\n') : out, index: blocks.includes(b) ? blocks.indexOf(b) : blocks.length, change: did.length ? `${e.id} at ${e.shop}: ${did.join(', ')} on ${e.seen} (link ${how})` : `${e.id} at ${e.shop}: link ${how}` };
}
