// Shared helpers: load the chocolate list and normalise each entry so the
// page and the stock checker never trip over a blank or oddly-typed field.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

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

export function normaliseChocolate(raw, id) {
  raw = raw || {};
  return {
    id,
    name: text(raw.name) || id,
    brand: text(raw.brand),
    vegan: oneOf(raw.vegan, VEGAN, 'check'),
    contains_alcohol: oneOf(raw.contains_alcohol, ALCOHOL, 'no'),
    sizes: list(raw.sizes).map(text).filter(Boolean),
    pieces_per_pack: positiveInt(raw.pieces_per_pack),
    flavours: list(raw.flavours)
      .map((f) => (typeof f === 'string' ? { flavour: f } : f || {}))
      .map((f) => {
        const qty = Number(f.qty);
        return { flavour: text(f.flavour), qty: Number.isFinite(qty) && text(f.qty) !== '' ? qty : null };
      })
      .filter((f) => f.flavour),
    shops: list(raw.shops)
      .map((s) => (typeof s === 'string' ? { shop: s } : s || {}))
      .map((s) => ({
        shop: text(s.shop),
        url: cleanUrl(s.url),
        auto_check: s.auto_check !== false,
      }))
      .filter((s) => s.shop || s.url),
    last_seen: seenDate(raw.last_seen),
    seen_where: text(raw.seen_where),
    notes: text(raw.notes),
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
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const SHOPS_FILE = path.join(ROOT, 'content', 'shops.yml');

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
