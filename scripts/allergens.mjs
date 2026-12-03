// Allergens: the UK's 14, read from Open Food Facts by barcode and from what's
// typed in the editor. Shared by the fetch script, the build and the tests.

// key, label, and the Open Food Facts tag for it.
export const ALLERGENS = [
  ['milk', 'Milk', 'en:milk'],
  ['eggs', 'Eggs', 'en:eggs'],
  ['peanuts', 'Peanuts', 'en:peanuts'],
  ['nuts', 'Tree nuts', 'en:nuts'],
  ['soya', 'Soya', 'en:soybeans'],
  ['gluten', 'Gluten', 'en:gluten'],
  ['sesame', 'Sesame', 'en:sesame-seeds'],
  ['sulphites', 'Sulphites', 'en:sulphur-dioxide-and-sulphites'],
  ['celery', 'Celery', 'en:celery'],
  ['mustard', 'Mustard', 'en:mustard'],
  ['lupin', 'Lupin', 'en:lupin'],
  ['fish', 'Fish', 'en:fish'],
  ['crustaceans', 'Crustaceans', 'en:crustaceans'],
  ['molluscs', 'Molluscs', 'en:molluscs'],
].map(([key, label, off]) => ({ key, label, off }));

const BY_OFF = new Map(ALLERGENS.map((a) => [a.off, a.key]));
// Words people might type in the editor for each allergen.
const ALIASES = {
  milk: ['milk', 'dairy', 'lactose'],
  eggs: ['egg', 'eggs'],
  peanuts: ['peanut', 'peanuts'],
  nuts: ['nut', 'nuts', 'tree nut', 'tree nuts', 'hazelnut', 'hazelnuts', 'almond', 'almonds'],
  soya: ['soya', 'soy', 'soybean', 'soybeans'],
  gluten: ['gluten', 'wheat', 'barley', 'oats', 'rye', 'cereals containing gluten'],
  sesame: ['sesame', 'sesame seeds'],
  sulphites: ['sulphites', 'sulfites', 'sulphur dioxide'],
  celery: ['celery'],
  mustard: ['mustard'],
  lupin: ['lupin', 'lupine'],
  fish: ['fish'],
  crustaceans: ['crustaceans', 'crustacean', 'shellfish'],
  molluscs: ['molluscs', 'mollusc', 'mollusks'],
};
const BY_WORD = new Map(Object.entries(ALIASES).flatMap(([k, ws]) => ws.map((w) => [w, k])));

/** An allergen typed in the editor ("Soy", "tree nuts") → its key, or ''. */
export function allergenKey(v) {
  const w = String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return BY_WORD.get(w) || (ALLERGENS.some((a) => a.key === w) ? w : '');
}

/**
 * An editor list of allergens: a list (or comma-separated text) of names, or
 * "none" when it's been checked and there are none. Blank means not entered.
 * Returns null for not entered, otherwise a sorted list of keys.
 */
export function allergenList(v) {
  if (v === null || v === undefined || v === '') return null;
  const items = Array.isArray(v) ? v : String(v).split(/[,;]/);
  if (items.length === 1 && /^\s*none\s*$/i.test(String(items[0]))) return [];
  const keys = [...new Set(items.map(allergenKey).filter(Boolean))];
  return items.some((x) => String(x).trim()) ? order(keys) : null;
}

const order = (keys) => ALLERGENS.map((a) => a.key).filter((k) => keys.includes(k));

/** Barcodes from the editor: one, a list, or comma-separated; 8 to 14 digits each. */
export function barcodeList(v) {
  const items = Array.isArray(v) ? v : String(v ?? '').split(/[,;\s]+/);
  return [...new Set(items.map((x) => String(x ?? '').replace(/\D/g, '')).filter((x) => x.length >= 8 && x.length <= 14))];
}

/** What we keep from an Open Food Facts product. */
export function offRecord(code, p, at = new Date().toISOString()) {
  if (!p) return { code, found: false, fetched_at: at };
  const tags = (xs) => order([...new Set((xs || []).map((t) => BY_OFF.get(t)).filter(Boolean))]);
  const contains = tags(p.allergens_tags);
  return {
    code,
    found: true,
    fetched_at: at,
    name: String(p.product_name || '').trim(),
    brands: String(p.brands || '').trim(),
    quantity: String(p.quantity || '').trim(),
    // Ingredients or allergens filled in, so "none listed" means something.
    has_info: !!(String(p.ingredients_text || '').trim() || (p.allergens_tags || []).length || (p.traces_tags || []).length),
    contains,
    may_contain: tags(p.traces_tags).filter((k) => !contains.includes(k)),
  };
}

/**
 * A chocolate's allergens for the page, from Open Food Facts records for its
 * barcodes. A list typed in the editor (Contains, or May contain) replaces
 * theirs for that list: it's what you read on the pack, and their data is
 * crowdsourced and sometimes wrong. contains_known and may_contain_known say whether each list has anything to go on.
 */
export function mergeAllergens(c, records = {}) {
  const off = c.barcodes.map((code) => records[code]).filter((r) => r && r.found);
  const fromOff = off.filter((r) => r.has_info);
  const union = (f) => order([...new Set(fromOff.flatMap(f))]);
  const contains = c.allergens ?? union((r) => r.contains);
  const may = (c.may_contain ?? union((r) => r.may_contain)).filter((k) => !contains.includes(k));
  const where = (typedList) => (typedList != null ? 'entered by hand' : fromOff.length ? 'Open Food Facts' : '');
  return {
    // Each list is only known if Open Food Facts had data or it was typed in.
    contains_known: c.allergens != null || fromOff.length > 0,
    may_contain_known: c.may_contain != null || fromOff.length > 0,
    contains,
    may_contain: may,
    // Where each list came from.
    contains_from: where(c.allergens),
    may_contain_from: where(c.may_contain),
    off: off.map((r) => ({ code: r.code, name: r.name, brands: r.brands, quantity: r.quantity, has_info: r.has_info, fetched_at: r.fetched_at })),
    not_found: c.barcodes.filter((code) => records[code] && !records[code].found),
  };
}
