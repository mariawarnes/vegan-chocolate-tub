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
  //    Waitrose: a product it can't sell says so beside "addToTrolley":false,
  //    while the page still shows a (disabled) Add to Trolley button.
  const noTrolley = html.match(/"addToTrolley"\s*:\s*false\s*,\s*"messages"\s*:\s*\{\s*"reason"\s*:\s*"([^"]*(?:unavailable|not available|out of stock)[^"]*)"/i);
  if (noTrolley) return { status: 'out_of_stock', method: 'page data', detail: noTrolley[1] };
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

// ---------------------------------------------------------------------------
// Reading the price
// ---------------------------------------------------------------------------

const MAX_PRICE = 500; // anything above this is not a box of chocolates

function toAmount(v) {
  if (typeof v === 'number') return v;
  const m = String(v ?? '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : NaN;
}
const okAmount = (n) => Number.isFinite(n) && n > 0 && n < MAX_PRICE;
const round2 = (n) => Math.round(n * 100) / 100;

// Offers found in JSON-LD, each with a price and currency if given.
function collectOffers(node, out, depth = 0, currency = '') {
  if (!node || depth > 12) return;
  if (Array.isArray(node)) return node.forEach((n) => collectOffers(n, out, depth + 1, currency));
  if (typeof node !== 'object') return;
  const cur = node.priceCurrency || currency;
  const type = [].concat(node['@type'] || []).join(' ');
  if (/Offer/i.test(type) || 'price' in node || 'lowPrice' in node) {
    for (const key of ['price', 'lowPrice']) {
      if (node[key] != null && okAmount(toAmount(node[key]))) {
        out.push({ amount: toAmount(node[key]), currency: cur });
        break;
      }
    }
  }
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === 'object' && !/^(isRelatedTo|isSimilarTo|isAccessoryOrSparePartFor|review|aggregateRating)$/i.test(k)) {
      collectOffers(v, out, depth + 1, cur);
    }
  }
}

// schema.org price specifications that mark a struck-through ("was") price or
// a loyalty-card price.
function specPrices(node, out = {}, depth = 0) {
  if (!node || depth > 12 || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    node.forEach((n) => specPrices(n, out, depth + 1));
    return out;
  }
  const amount = toAmount(node.price);
  if (okAmount(amount)) {
    const type = String(node.priceType || '');
    if (/StrikethroughPrice|ListPrice/i.test(type)) out.was ??= amount;
    if (node.validForMemberTier) out.member ??= amount;
  }
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === 'object' && !/^(isRelatedTo|isSimilarTo|review)$/i.test(k)) specPrices(v, out, depth + 1);
  }
  return out;
}

// "Was" and loyalty-card prices from named fields in the page data.
const WAS_FIELD = /"(?:wasPrice|was_price|previousPrice|previous_price|strikethroughPrice|oldPrice)"\s*:\s*(?:\{\s*"(?:price|amount|value)"\s*:\s*)?"?£?(\d{1,3}\.\d{1,2})"?/;
const MEMBER_FIELD = /"(?:clubcardPrice|clubcard_price|nectarPrice|nectar_price|memberPrice|member_price|loyaltyPrice|loyalty_price)"\s*:\s*(?:\{\s*"(?:price|amount|value)"\s*:\s*)?"?£?(\d{1,3}\.\d{1,2})"?/;

function withExtras(price, extra, html) {
  const was = extra.was ?? Number(html.match(WAS_FIELD)?.[1]);
  const member = extra.member ?? Number(html.match(MEMBER_FIELD)?.[1]);
  if (okAmount(was) && was > price.amount) price.was = round2(was);
  if (okAmount(member) && member < price.amount) price.member = round2(member);
  return price;
}

function findProducts(node, out, depth = 0) {
  if (!node || depth > 12 || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((n) => findProducts(n, out, depth + 1));
  if (/\bProduct\b/.test([].concat(node['@type'] || []).join(' '))) out.push(node);
  for (const v of Object.values(node)) if (typeof v === 'object') findProducts(v, out, depth + 1);
}

/**
 * Find the product's price on its page, from the same sources as the stock
 * status, most reliable first. Returns { amount, currency, method } or null.
 * Visible text is not used: unit prices ("£3.70/kg") and other products'
 * prices sit right next to the real one.
 */
export function detectPrice(html) {
  html = String(html || '');

  // 1. JSON-LD offers: the first Product's offers (cheapest if there are
  //    several). Other offers on the page are only used if there's no Product.
  const blocks = [];
  for (const m of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      blocks.push(JSON.parse(m[1].trim()));
    } catch {
      /* ignore malformed JSON-LD */
    }
  }
  const products = [];
  findProducts(blocks, products);
  for (const pool of [products.slice(0, 1), blocks]) {
    const offers = [];
    collectOffers(pool, offers);
    if (offers.length) {
      const best = offers.reduce((a, b) => (b.amount < a.amount ? b : a));
      const extra = specPrices(pool);
      return withExtras({ amount: round2(best.amount), currency: (best.currency || 'GBP').toUpperCase(), method: 'structured data' }, extra, html);
    }
  }

  // 2. Meta tags and microdata
  const metaVal = (re) => {
    for (const m of html.matchAll(/<(?:meta|span|div|data)\b[^>]*>/gi)) {
      if (!re.test(m[0])) continue;
      const v = m[0].match(/\b(?:content|value)=["']([^"']+)["']/i);
      if (v) return v[1];
    }
    return null;
  };
  const metaAmount = toAmount(metaVal(/(?:product:price:amount|og:price:amount|itemprop=["']price["'])/i));
  if (okAmount(metaAmount)) {
    const cur = metaVal(/(?:product:price:currency|og:price:currency|itemprop=["']priceCurrency["'])/i);
    return withExtras({ amount: round2(metaAmount), currency: (cur || 'GBP').toUpperCase(), method: 'meta tags' }, {}, html);
  }

  // 3. Embedded page data. The first mention is usually the main product.
  const field = html.match(
    /"(?:price|currentPrice|current_price|retail_price|nowPrice|sellingPrice|salePrice|actualPrice|displayPrice)"\s*:\s*(?:\{\s*"(?:price|amount|value|actual|current)"\s*:\s*)?"?£?(\d{1,3}\.\d{1,2})"?/,
  );
  if (field && okAmount(Number(field[1]))) return withExtras({ amount: round2(Number(field[1])), currency: 'GBP', method: 'page data' }, {}, html);

  return null;
}

/** Turn an HTTP response into a result, without needing the network. */
export function interpretResponse({ status, finalUrl, requestedUrl, body }) {
  if (status === 404 || status === 410) return { status: 'gone', method: 'http', detail: `Page not found (HTTP ${status})` };
  // Too many requests, or a tiny "please wait" holding page instead of the product.
  if (status === 429 || (status === 202 && String(body || '').length < 20000)) {
    return { status: 'blocked', method: 'http', detail: `Shop asked the checker to slow down (HTTP ${status})`, throttled: true };
  }
  if ([401, 403, 503].includes(status)) return { status: 'blocked', method: 'http', detail: `Shop refused the checker (HTTP ${status})` };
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
  const result = detectStock(body);
  if (result.status !== 'blocked') {
    const price = detectPrice(body);
    if (price) result.price = price;
    const barcode = detectBarcode(body);
    if (barcode) result.barcode = barcode;
  }
  return result;
}

/**
 * The product's barcode from the page's product data (JSON-LD gtin13 and the
 * like, or a gtin meta tag), or ''. Only the first product on the page.
 */
export function detectBarcode(html) {
  html = String(html || '');
  const ok = (v) => (/^\d{8,14}$/.test(String(v ?? '').trim()) ? String(v).trim() : '');
  const blocks = [];
  for (const m of html.matchAll(/<script[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { blocks.push(JSON.parse(m[1].trim())); } catch { /* ignore malformed JSON-LD */ }
  }
  const products = [];
  findProducts(blocks, products);
  const p = products[0];
  if (p) for (const k of ['gtin13', 'gtin', 'gtin12', 'gtin14', 'gtin8', 'ean']) if (ok(p[k])) return ok(p[k]);
  const meta = /<meta\b[^>]*(?:itemprop|property|name)=["'](?:product:)?(?:gtin13|gtin|ean)["'][^>]*>/i.exec(html);
  const v = meta && /\bcontent=["']([^"']+)["']/i.exec(meta[0]);
  return v ? ok(v[1]) : '';
}

// ---------------------------------------------------------------------------
// Scheduling: weekly in the chocolate season, monthly the rest of the year
// ---------------------------------------------------------------------------

/** Chocolate season: 1 Oct – 15 Jan. */
export function inSeason(date) {
  const m = date.getUTCMonth();
  return m >= 9 || (m === 0 && date.getUTCDate() <= 15);
}

export const CHECK_HOUR_UTC = 6;

/**
 * When a link is next checked: in season, the next Monday morning; out of
 * season, the 1st of the next month. Every link shares the same slots, so a
 * stock check is one run a week (or a month), not a trickle. A link checked
 * late in September is picked up on the season's first Monday, not a month later.
 */
export function nextSlot(now) {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), CHECK_HOUR_UTC));
  const monday = new Date(t);
  const daysToMonday = (8 - t.getUTCDay()) % 7 || 7;
  monday.setUTCDate(t.getUTCDate() + daysToMonday);
  if (inSeason(monday)) return monday;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, CHECK_HOUR_UTC));
}

/** Fold a new check result into a link's saved record. */
export function applyResult(prev, result, now = new Date()) {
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
  delete rec.throttled_runs; // a result was recorded, so the throttle count starts again

  if (result.price) recordPrice(rec, result.price, at);
  if (result.barcode) rec.barcode = result.barcode;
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
  } else {
    // Blocked or failed: the last good result is kept, and it's tried again at the next slot.
    rec.fails = (prev.fails || 0) + 1;
  }
  rec.next_check_at = nextSlot(now).toISOString();
  return rec;
}

/**
 * Keep the latest price, every change of price (the last 30), and the lowest
 * and highest ever read. A check that finds no price leaves the last one, with
 * its own date, so the page can say how old it is.
 */
export function recordPrice(rec, price, at) {
  const prev = rec.price;
  rec.price = { ...price, at };
  const hist = [...(rec.price_history || [])];
  if (!hist.length || hist[hist.length - 1].amount !== price.amount) hist.push({ amount: price.amount, at });
  rec.price_history = hist.slice(-30);
  if (!rec.price_low || price.amount < rec.price_low.amount) rec.price_low = { amount: price.amount, at };
  if (!rec.price_high || price.amount > rec.price_high.amount) rec.price_high = { amount: price.amount, at };
  if (prev && prev.amount !== price.amount) rec.price_changed_at = at;
  return rec;
}

export function isDue(rec, now = new Date()) {
  return !rec || !rec.next_check_at || Date.parse(rec.next_check_at) <= now.getTime();
}

// ---------------------------------------------------------------------------
// Trolley.co.uk price comparison pages
// ---------------------------------------------------------------------------

/**
 * The shop prices on a Trolley.co.uk product page ("Where To Buy"), as seen in
 * your own browser through the reader bookmarklet. Trolley's terms don't allow
 * automated access, so the stock checker never fetches it.
 * Returns [{ shop, price, was?, member? }], in the page's order.
 */
export function readTrolley(html) {
  html = String(html || '');
  const start = html.indexOf('class="comparison-table"');
  if (start < 0) return [];
  let part = html.slice(start);
  const end = part.search(/class="disclaimer price"|<section\b/);
  if (end > 0) part = part.slice(0, end);
  const money = (s) => Number(s.replace(/,/g, ''));
  const out = [];
  for (const row of part.split(/<div class="_item[" ]/).slice(1)) {
    const shop = decode((row.match(/<title>([^<]+)<\/title>/) || row.match(/<svg[^>]*\btitle="([^"]+)"/) || [])[1] || '').trim();
    const text = decode(row.replace(/&pound;/g, '£'));
    // The price is in bold; "£5.10 per 100g" is a unit price.
    const price = money((text.match(/<b[^>]*>\s*£\s*(\d{1,3}(?:\.\d{1,2})?)\s*<\/b>/) || [])[1] || '');
    if (!shop || !okAmount(price) || out.some((x) => x.shop === shop)) continue;
    const r = { shop, price: round2(price) };
    const was = money((text.match(/<(?:del|s|strike)\b[^>]*>[^£<]*£\s*(\d{1,3}(?:\.\d{1,2})?)/) || text.match(/class="[^"]*(?:was|old|strike)[^"]*"[^>]*>[^£<]*£\s*(\d{1,3}(?:\.\d{1,2})?)/) || [])[1] || '');
    if (okAmount(was) && was > price) r.was = round2(was);
    // Without unit prices ("£5.10 per 100g"), which sit beside the others.
    const plain = text.replace(/<[^>]+>/g, ' ').replace(/£\s*\d+(?:\.\d+)?\s*(?:per|\/)\s*\S+/gi, ' ').replace(/\s+/g, ' ');
    const member = money((plain.match(/(?:clubcard|nectar|my waitrose|more card|asda rewards|member|card price)[^£]{0,30}£\s*(\d{1,3}(?:\.\d{1,2})?)/i) || plain.match(/£\s*(\d{1,3}(?:\.\d{1,2})?)\s*(?:with\s+)?(?:clubcard|nectar|my waitrose|more card|member)/i) || [])[1] || '');
    if (okAmount(member) && member < price) r.member = round2(member);
    out.push(r);
  }
  return out;
}
