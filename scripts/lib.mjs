// Shared helpers: load the chocolate list and normalise each entry so the
// page and the stock checker never trip over a blank or oddly-typed field.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { allergenList, barcodeList } from './allergens.mjs';
import { fullName, textureList, samePack } from './report.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONTENT_DIR = path.join(ROOT, 'content', 'chocolates');
export const AVAILABILITY_FILE = path.join(ROOT, 'data', 'availability.json');

const VEGAN = ['certified', 'accidentally', 'check'];
const ALCOHOL = ['no', 'some', 'yes'];

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const oneOf = (v, allowed, fallback) => {
  // YAML may turn yes/no into booleans depending on who wrote the file.
  if (v === true) v = 'yes';
  if (v === false) v = 'no';
  v = text(v).toLowerCase();
  return allowed.includes(v) ? v : fallback;
};

// "Last seen" can be a full date, a month or just a year:
// 2025-12-03, 2025-12 or 2025. Anything else is ignored.
export function seenDate(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  v = text(v);
  if (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(v)) return v;
  const d = new Date(v);
  return v && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '';
}

// Shared links from shop apps carry tracking junk (?icid=..., utm_...); drop it
// so the same product is always the same link.
export function cleanUrl(v) {
  v = text(v);
  if (!/^https?:\/\//i.test(v)) return '';
  try {
    const u = new URL(v);
    for (const k of [...u.searchParams.keys()]) {
      if (/^(icid|utm_.*|gclid|gclsrc|fbclid|mc_.*|ref|cmpid|sc_cmp|s_kwcid)$/i.test(k)) u.searchParams.delete(k);
    }
    if (![...u.searchParams.keys()].length) u.search = '';
    return u.toString();
  } catch {
    return '';
  }
}

const positiveInt = (v) => {
  const n = Number(v);
  return text(v) !== '' && Number.isInteger(n) && n > 0 ? n : null;
};

// A price typed in the editor: "£4", "4.00" and 4 all mean £4.00.
const pounds = (v) => {
  const n = Number(text(v).replace(/[£,\s]/g, ''));
  return text(v) !== '' && Number.isFinite(n) && n > 0 && n < 500 ? Math.round(n * 100) / 100 : null;
};
// Only a full date counts for prices and offers.
const fullDate = (v) => {
  const d = seenDate(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
};

/**
 * A chocolate's packs: each size it comes in, with its pieces and barcodes.
 * (The old shape, sizes + pieces_per_pack + barcode, is read too.)
 */
function readPacks(raw) {
  if (Array.isArray(raw.packs)) {
    return raw.packs
      .map((p) => (typeof p === 'string' ? { size: p } : p || {}))
      .map((p) => ({ size: text(p.size), pieces: positiveInt(p.pieces), barcodes: barcodeList(p.barcodes ?? p.barcode) }))
      .filter((p) => p.size || p.pieces || p.barcodes.length);
  }
  const sizes = list(raw.sizes).map(text).filter(Boolean);
  const pieces = positiveInt(raw.pieces_per_pack);
  const packs = (sizes.length ? sizes : pieces ? [''] : []).map((size, i) => ({ size, pieces: i ? null : pieces, barcodes: [] }));
  const codes = barcodeList(raw.barcode);
  if (codes.length && packs.length <= 1) (packs[0] ||= (packs.push({ size: '', pieces: null, barcodes: [] }), packs[0])).barcodes = codes;
  return packs;
}

export function normaliseChocolate(raw, id) {
  raw = raw || {};
  const packs = readPacks(raw);
  // The pack a link sells: the one its size names, or the only one.
  const packOf = (size) => (size ? packs.find((p) => p.size && samePack(p.size, size)) : packs.length === 1 ? packs[0] : null);
  return {
    id,
    name: text(raw.name) || id,
    brand: text(raw.brand),
    vegan: oneOf(raw.vegan, VEGAN, 'check'),
    contains_alcohol: oneOf(raw.contains_alcohol, ALCOHOL, 'no'),
    packs,
    // From the packs, for everything that reads sizes and pieces: the sizes,
    // and the first (main) pack's pieces.
    sizes: packs.map((p) => p.size).filter(Boolean),
    pieces_per_pack: packs[0]?.pieces ?? null,
    flavours: list(raw.flavours)
      .map((f) => (typeof f === 'string' ? { flavour: f } : f || {}))
      .map((f) => {
        const qty = Number(f.qty);
        // flavour is one of content/flavours.yml; detail is the product's own name for it;
        // also lists other flavours the same pieces have (Cherry, also Liqueur);
        // not_vegan, when filled in, says why this one flavour isn't vegan (e.g. Contains milk).
        const flavour = text(f.flavour);
        const also = [...new Set(list(f.also).map(text).filter((x) => x && x !== flavour))];
        // texture: Solid, Filled and/or Crunchy.
        return { flavour, also, texture: textureList(f.texture), detail: text(f.detail), qty: Number.isFinite(qty) && text(f.qty) !== '' ? qty : null, not_vegan: text(f.not_vegan) };
      })
      .filter((f) => f.flavour || (f.not_vegan && f.detail)), // one that isn't vegan needs no flavour
    shops: list(raw.shops)
      .map((s) => (typeof s === 'string' ? { shop: s } : s || {}))
      .map((s) => ({
        shop: text(s.shop),
        url: cleanUrl(s.url),
        auto_check: s.auto_check !== false,
        size: text(s.size),
        pieces: positiveInt(s.pieces) ?? packOf(text(s.size))?.pieces ?? null,
        // A price you saw yourself, and the day you saw it.
        price: pounds(s.price),
        was_price: pounds(s.was_price),
        member_price: pounds(s.member_price),
        offer_ends: fullDate(s.offer_ends),
        price_seen: fullDate(s.price_seen),
        // Stock you saw yourself ("in" or "out"), and the day you saw it.
        stock: oneOf(s.stock, ['in', 'out'], ''),
        stock_seen: fullDate(s.stock_seen),
        // The pieces in this pack aren't individually wrapped (e.g. a loose box of
        // creams), so they can't go loose in a selection box.
        unwrapped: s.wrapped === false || /^(no|false)$/i.test(text(s.wrapped)),
      }))
      .filter((s) => s.shop || s.url)
      // Prices are stored by link; an entry without a link gets its own key.
      .map((s, i) => ({ ...s, key: s.url || `${id}#${i}` })),
    // No longer made: shown as discontinued, never put in a box.
    discontinued: raw.discontinued === true || /^(yes|true)$/i.test(text(raw.discontinued)),
    // Only sold online (a brand's own shop, specialist sites), not in high street
    // shops: shown as online only, never put in a box.
    online_only: raw.online_only === true || /^(yes|true)$/i.test(text(raw.online_only)),
    last_seen: seenDate(raw.last_seen),
    seen_where: text(raw.seen_where),
    notes: text(raw.notes),
    // Barcodes for Open Food Facts, and allergens typed in the editor (null when
    // not entered, [] when entered as "none").
    barcodes: [...new Set([...packs.flatMap((p) => p.barcodes), ...barcodeList(raw.barcode)])],
    allergens: allergenList(raw.allergens),
    may_contain: allergenList(raw.may_contain),
  };
}

/**
 * Combine a link's automatic price record with a price typed in the editor,
 * for publishing. The newer of the two is the current price, and both go
 * into the price history. A typed price needs the date it was seen.
 */
export function mergePrice(rec, shop) {
  rec = rec || {};
  const out = {
    price: rec.price || null,
    price_history: [...(rec.price_history || [])],
    price_low: rec.price_low || null,
    price_high: rec.price_high || null,
    price_changed_at: rec.price_changed_at || null,
  };
  if (shop.price == null || !shop.price_seen) return out;
  const at = `${shop.price_seen}T12:00:00.000Z`;
  const typed = {
    amount: shop.price,
    currency: 'GBP',
    method: 'entered by hand',
    at,
    ...(shop.was_price && shop.was_price > shop.price ? { was: shop.was_price } : {}),
    ...(shop.member_price && shop.member_price < shop.price ? { member: shop.member_price } : {}),
    ...(shop.offer_ends ? { offer_ends: shop.offer_ends } : {}),
  };
  if (!out.price || Date.parse(out.price.at) <= Date.parse(at)) out.price = typed;

  const hist = [...out.price_history.filter((h) => h.at !== at), { amount: shop.price, at }].sort((a, b) => a.at.localeCompare(b.at));
  out.price_history = hist.filter((h, i) => !i || h.amount !== hist[i - 1].amount).slice(-30);
  const ph = out.price_history;
  if (!out.price_low || shop.price < out.price_low.amount) out.price_low = { amount: shop.price, at };
  if (!out.price_high || shop.price > out.price_high.amount) out.price_high = { amount: shop.price, at };
  out.price_changed_at = ph.length > 1 ? ph[ph.length - 1].at : null;
  return out;
}

/**
 * A link's stock for publishing: the stock checker's record, unless stock typed
 * in the editor (seen on the shop's page or in the shop, with the date) is newer
 * than the checker's last real answer. Shops that block the checker only ever
 * get stock this way.
 */
export function mergeStock(rec, shop) {
  rec = rec || null;
  const out = {
    status: rec?.status || null,
    detail: rec?.detail || '',
    checked_at: rec?.checked_at || null,
    last_known: rec?.last_known || null,
    last_in_stock_at: rec?.last_in_stock_at || null,
    method: rec?.method || '',
    changed_at: rec?.changed_at || null,
    by_hand: false,
  };
  if (!shop.stock || !shop.stock_seen) return out;
  const at = `${shop.stock_seen}T12:00:00.000Z`;
  if (out.last_known && Date.parse(out.last_known.at) >= Date.parse(at)) return out;
  const status = shop.stock === 'in' ? 'in_stock' : 'out_of_stock';
  return {
    ...out,
    status,
    detail: `${shop.stock === 'in' ? 'In stock' : 'Out of stock'} when seen on ${shop.stock_seen}`,
    checked_at: out.checked_at && out.checked_at > at ? out.checked_at : at,
    last_known: { status, at },
    last_in_stock_at: status === 'in_stock' && !(out.last_in_stock_at > at) ? at : out.last_in_stock_at,
    method: 'entered by hand',
    by_hand: true,
  };
}

export async function loadChocolates() {
  const files = (await readdir(CONTENT_DIR)).filter((f) => /\.ya?ml$/i.test(f)).sort();
  const out = [];
  for (const file of files) {
    const id = file.replace(/\.ya?ml$/i, '');
    try {
      const raw = yaml.load(await readFile(path.join(CONTENT_DIR, file), 'utf8'));
      out.push(normaliseChocolate(raw, id));
    } catch (err) {
      // One broken file shouldn't take the whole site down.
      console.warn(`Skipping ${file}: ${err.message}`);
    }
  }
  return out.sort((a, b) => fullName(a).localeCompare(fullName(b)));
}

export const SHOPS_FILE = path.join(ROOT, 'content', 'shops.yml');
export const FLAVOURS_FILE = path.join(ROOT, 'content', 'flavours.yml');

/** The shared flavour list, in order: [{ name, icon }]. */
export async function loadFlavours() {
  try {
    const raw = yaml.load(await readFile(FLAVOURS_FILE, 'utf8')) || {};
    return list(raw.flavours).map((f) => ({ name: text(f?.name), icon: text(f?.icon) })).filter((f) => f.name);
  } catch (err) {
    console.warn(`Couldn't read flavours.yml: ${err.message}`);
    return [];
  }
}

/** Shop name → bare domain, from content/shops.yml plus any product links. */
export async function loadShops(chocolates = []) {
  const out = {};
  const host = (u) => {
    try {
      return new URL(u).hostname.replace(/^(www|groceries|shop)\./, '');
    } catch {
      return '';
    }
  };
  try {
    const raw = yaml.load(await readFile(SHOPS_FILE, 'utf8')) || {};
    for (const s of list(raw.shops)) {
      const name = text(s?.name);
      if (name) out[name] = { name, website: /^https?:\/\//i.test(text(s.website)) ? text(s.website) : '', domain: host(text(s.website)) };
    }
  } catch (err) {
    console.warn(`Couldn't read shops.yml: ${err.message}`);
  }
  // A shop not in shops.yml still gets a domain from its first product link.
  for (const c of chocolates) {
    for (const s of c.shops) {
      if (!s.shop) continue;
      out[s.shop] ||= { name: s.shop, website: '', domain: '' };
      if (!out[s.shop].domain && s.url) out[s.shop].domain = host(s.url);
    }
  }
  return out;
}

export async function loadAvailability() {
  try {
    const data = JSON.parse(await readFile(AVAILABILITY_FILE, 'utf8'));
    return { links: {}, ...data };
  } catch {
    return { links: {} };
  }
}
