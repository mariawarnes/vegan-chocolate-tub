// Pure logic for the stock checker: reading a product page, and deciding
// when each link should next be checked. No network here, so it can be tested.

export const HOUR = 3600 * 1000;
export const DEFINITIVE = ['in_stock', 'out_of_stock', 'gone'];

// ---------------------------------------------------------------------------
// Reading a product page
// ---------------------------------------------------------------------------

// Map a schema.org-style availability value ("https://schema.org/InStock",
// "in stock", "OUT_OF_STOCK" ...) to one of our statuses.
export function classifyValue(value) {
  const v = String(value).toLowerCase().replace(/^https?:\/\/schema\.org\//, '').replace(/[^a-z]/g, '');
  if (!v) return null;
  if (['instock', 'limitedavailability', 'onlineonly', 'instoreonly', 'available', 'instockonline', 'lowstock'].includes(v)) return 'in_stock';
  if (['outofstock', 'soldout', 'backorder', 'preorder', 'presale', 'unavailable', 'notavailable', 'oos'].includes(v)) return 'out_of_stock';
  if (['discontinued', 'delisted'].includes(v)) return 'gone';
  return null;
}

function combine(statuses) {
  const s = statuses.filter(Boolean);
  if (!s.length) return null;
  if (s.includes('in_stock')) return 'in_stock'; // any variant/offer buyable counts
  if (s.includes('out_of_stock')) return 'out_of_stock';
  return 'gone';
}

function collectAvailability(node, out, depth = 0) {
  if (!node || depth > 12) return;
  if (Array.isArray(node)) return node.forEach((n) => collectAvailability(n, out, depth + 1));
  if (typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    if (k.toLowerCase() === 'availability' && (typeof v === 'string' || Array.isArray(v))) {
      [].concat(v).forEach((x) => out.push(classifyValue(x)));
    } else if (typeof v === 'object') {
      collectAvailability(v, out, depth + 1);
    }
  }
}

const decode = (s) =>
  s.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;|&#x27;/g, "'").replace(/&quot;/g, '"');

const OUT_PHRASES = [
  'out of stock', 'sold out', 'currently unavailable', 'temporarily unavailable',
  'no longer available', 'not available to buy', 'this product is unavailable',
  'this item is unavailable', 'notify me when', 'email me when', 'not currently available',
];
const IN_PHRASES = ['add to basket', 'add to bag', 'add to trolley', 'add to cart', 'buy now'];
const BLOCK_SIGNS = [
  'just a moment...', 'attention required! | cloudflare', 'access denied', 'are you a robot',
  'verify you are human', 'captcha', 'request unsuccessful. incapsula', 'pardon our interruption',
];

/**
 * Work out whether a product page says the item is in stock.
 * Tries the most reliable signals first: structured data that search engines
 * use, then meta tags, then the shop's own embedded page data, then wording.
 */
export function detectStock(html) {
  html = String(html || '');

  // 1. JSON-LD structured data (most shops include this for Google Shopping)
  const ld = [];
  for (const m of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      collectAvailability(JSON.parse(m[1].trim()), ld);
    } catch {
      /* malformed JSON-LD is common; ignore it */
    }
  }
  let status = combine(ld);
  if (status) return { status, method: 'structured data' };

  // 2. Meta tags and microdata
  const meta = [];
  for (const m of html.matchAll(/<(?:meta|link)\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/(?:product:availability|og:availability|itemprop=["']availability)/i.test(tag)) continue;
    const val = tag.match(/\b(?:content|href)=["']([^"']+)["']/i);
    if (val) meta.push(classifyValue(val[1]));
  }
  status = combine(meta);
  if (status) return { status, method: 'meta tags' };

  // 3. Embedded page data (e.g. Next.js / Shopify JSON). The first mention is
  //    usually the main product rather than a "you may also like" carousel.
  const flag = html.match(/"(?:isInStock|inStock|in_stock|availableForSale|available_for_sale|isAvailable|purchasable|isPurchasable)"\s*:\s*(true|false)/);
  if (flag) return { status: flag[1] === 'true' ? 'in_stock' : 'out_of_stock', method: 'page data' };
  const stockField = html.match(/"(?:stockStatus|stock_status|availabilityStatus|stockLevelStatus|inventoryStatus)"\s*:\s*"([^"]{2,40})"/i);
  if (stockField && classifyValue(stockField[1])) return { status: classifyValue(stockField[1]), method: 'page data' };
  const schemaRef = html.match(/schema\.org\\?\/(InStock|OutOfStock|SoldOut|LimitedAvailability|Discontinued|PreOrder|BackOrder)/);
  if (schemaRef) return { status: classifyValue(schemaRef[1]), method: 'page data' };

  // 4. Visible wording on the page
  const visible = decode(
    html
      .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .toLowerCase()
    .replace(/\s+/g, ' ');

  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  if (BLOCK_SIGNS.some((s) => title.toLowerCase().includes(s)) || (visible.length < 2000 && BLOCK_SIGNS.some((s) => visible.includes(s)))) {
    return { status: 'blocked', method: 'page text', detail: 'Shop showed a bot check instead of the product' };
  }
  // "Out of stock" beats "add to basket": carousels of other products often have buttons.
  const outHit = OUT_PHRASES.find((p) => visible.includes(p));
  if (outHit) return { status: 'out_of_stock', method: 'page text', detail: `Page says “${outHit}”` };
  const inHit = IN_PHRASES.find((p) => visible.includes(p));
  if (inHit) return { status: 'in_stock', method: 'page text', detail: `Page has “${inHit}” button` };

  return { status: 'unknown', method: 'page text', detail: 'No stock information found on the page' };
}

/** Turn an HTTP response into a result, without needing the network. */
export function interpretResponse({ status, finalUrl, requestedUrl, body }) {
  if (status === 404 || status === 410) return { status: 'gone', method: 'http', detail: `Page not found (HTTP ${status})` };
  if ([401, 403, 429, 503].includes(status)) return { status: 'blocked', method: 'http', detail: `Shop refused the checker (HTTP ${status})` };
  if (status >= 400) return { status: 'error', method: 'http', detail: `HTTP ${status}` };
  try {
    const from = new URL(requestedUrl);
    const to = new URL(finalUrl);
    if (from.pathname.length > 1 && to.pathname === '/' ) {
      return { status: 'gone', method: 'http', detail: 'Product link now redirects to the homepage' };
    }
  } catch {
    /* ignore bad URLs */
  }
  return detectStock(body);
}

// ---------------------------------------------------------------------------
// Scheduling: check more often when it matters
// ---------------------------------------------------------------------------

/** Chocolate season: 1 Oct – 15 Jan, when stock changes fastest. */
export function inSeason(date) {
  const m = date.getUTCMonth();
  return m >= 9 || (m === 0 && date.getUTCDate() <= 15);
}

export function baseInterval(rec, now) {
  const season = inSeason(now);
  switch (rec.status) {
    case 'out_of_stock':
      return (season ? 6 : 24) * HOUR; // watch for restocks
    case 'in_stock':
      return (season ? 12 : 48) * HOUR;
    case 'gone':
      return 7 * 24 * HOUR;
    default: {
      // blocked / error / unknown: back off so we don't hammer a shop that refuses us
      const fails = Math.max(1, rec.fails || 1);
      return Math.min(12 * 2 ** (fails - 1), 7 * 24) * HOUR;
    }
  }
}

/** Fold a new check result into a link's saved record. */
export function applyResult(prev, result, now = new Date(), rand = Math.random) {
  prev = prev || {};
  const at = now.toISOString();
  const rec = {
    ...prev,
    status: result.status,
    method: result.method || '',
    detail: result.detail || '',
    checked_at: at,
    history: [...(prev.history || [])],
  };
  let interval;
  if (DEFINITIVE.includes(result.status)) {
    const changed = prev.last_known?.status !== result.status;
    rec.fails = 0;
    rec.last_known = { status: result.status, at };
    if (result.status === 'in_stock') rec.last_in_stock_at = at;
    if (changed) {
      rec.changed_at = at;
      rec.history.push({ status: result.status, at });
      rec.history = rec.history.slice(-20);
    }
    interval = baseInterval(rec, now);
    // Status just flipped: double-check sooner in case it was a blip.
    if (changed && prev.last_known) interval = Math.min(interval, 6 * HOUR);
  } else {
    rec.fails = (prev.fails || 0) + 1;
    interval = baseInterval(rec, now);
  }
  const jitter = 0.85 + 0.3 * rand(); // spread checks out a bit
  rec.next_check_at = new Date(now.getTime() + interval * jitter).toISOString();
  return rec;
}

export function isDue(rec, now = new Date()) {
  return !rec || !rec.next_check_at || Date.parse(rec.next_check_at) <= now.getTime();
}
