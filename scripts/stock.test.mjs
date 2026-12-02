import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectStock, interpretResponse, applyResult, isDue, inSeason, HOUR } from './stock.mjs';
import { normaliseChocolate, cleanUrl, seenDate } from './lib.mjs';

const ld = (obj) => `<html><head><script type="application/ld+json">${JSON.stringify(obj)}</script></head><body></body></html>`;

test('reads JSON-LD availability', () => {
  assert.equal(detectStock(ld({ '@type': 'Product', offers: { availability: 'https://schema.org/InStock' } })).status, 'in_stock');
  assert.equal(detectStock(ld({ '@type': 'Product', offers: [{ availability: 'http://schema.org/OutOfStock' }] })).status, 'out_of_stock');
  assert.equal(detectStock(ld({ '@graph': [{ '@type': 'Product', offers: { availability: 'Discontinued' } }] })).status, 'gone');
  // any variant buyable counts as in stock
  assert.equal(detectStock(ld({ offers: [{ availability: 'OutOfStock' }, { availability: 'InStock' }] })).status, 'in_stock');
});

test('reads meta tags', () => {
  assert.equal(detectStock('<meta property="product:availability" content="out of stock">').status, 'out_of_stock');
  assert.equal(detectStock('<link itemprop="availability" href="https://schema.org/InStock">').status, 'in_stock');
});

test('reads embedded page data', () => {
  assert.equal(detectStock('<script id="__NEXT_DATA__">{"product":{"isInStock":false}}</script>').status, 'out_of_stock');
  assert.equal(detectStock('<script>var p = {"stockStatus":"IN_STOCK"}</script>').status, 'in_stock');
});

test('falls back to page wording; out-of-stock beats add-to-basket', () => {
  assert.equal(detectStock('<body><button>Add to basket</button></body>').status, 'in_stock');
  assert.equal(detectStock('<body><p>Sorry, this item is Out of Stock</p><button>Add to basket</button></body>').status, 'out_of_stock');
  // words inside scripts are ignored
  assert.equal(detectStock('<body><script>var t="out of stock"</script><button>Add to trolley</button></body>').status, 'in_stock');
  assert.equal(detectStock('<body><p>Hello</p></body>').status, 'unknown');
});

test('spots bot checks and bad responses', () => {
  assert.equal(detectStock('<title>Just a moment...</title><body>Checking your browser</body>').status, 'blocked');
  assert.equal(interpretResponse({ status: 403, body: '' }).status, 'blocked');
  assert.equal(interpretResponse({ status: 404, body: '' }).status, 'gone');
  assert.equal(
    interpretResponse({ status: 200, requestedUrl: 'https://shop.test/p/123', finalUrl: 'https://shop.test/', body: '' }).status,
    'gone',
  );
});

test('season is Oct to mid-Jan', () => {
  assert.equal(inSeason(new Date('2026-12-02')), true);
  assert.equal(inSeason(new Date('2027-01-10')), true);
  assert.equal(inSeason(new Date('2027-03-01')), false);
});

test('schedules out-of-stock links more often than in-stock ones', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const mid = () => 0.5; // no jitter
  const hoursUntil = (rec) => (Date.parse(rec.next_check_at) - now.getTime()) / HOUR;

  const out = applyResult(null, { status: 'out_of_stock' }, now, mid);
  const inn = applyResult(null, { status: 'in_stock' }, now, mid);
  assert.equal(hoursUntil(out), 6);
  assert.equal(hoursUntil(inn), 12);
  assert.equal(inn.last_in_stock_at, now.toISOString());

  // off season it relaxes
  const summer = new Date('2027-06-01T12:00:00Z');
  assert.equal((Date.parse(applyResult(null, { status: 'in_stock' }, summer, mid).next_check_at) - summer) / HOUR, 48);
});

test('keeps last known status through failures and backs off', () => {
  const t0 = new Date('2026-12-01T00:00:00Z');
  let rec = applyResult(null, { status: 'in_stock' }, t0, () => 0.5);
  rec = applyResult(rec, { status: 'blocked' }, new Date('2026-12-01T12:00:00Z'), () => 0.5);
  assert.equal(rec.last_known.status, 'in_stock');
  assert.equal(rec.fails, 1);
  const first = Date.parse(rec.next_check_at) - Date.parse(rec.checked_at);
  rec = applyResult(rec, { status: 'error' }, new Date('2026-12-02T00:00:00Z'), () => 0.5);
  const second = Date.parse(rec.next_check_at) - Date.parse(rec.checked_at);
  assert.equal(second, first * 2);
});

test('records status changes in history', () => {
  let rec = applyResult(null, { status: 'out_of_stock' }, new Date('2026-12-01T00:00:00Z'));
  rec = applyResult(rec, { status: 'out_of_stock' }, new Date('2026-12-01T06:00:00Z'));
  rec = applyResult(rec, { status: 'in_stock' }, new Date('2026-12-01T12:00:00Z'), () => 0.5);
  assert.deepEqual(rec.history.map((h) => h.status), ['out_of_stock', 'in_stock']);
  // just flipped: re-check within 6h to confirm
  assert.ok(Date.parse(rec.next_check_at) - Date.parse('2026-12-01T12:00:00Z') <= 6 * HOUR);
  assert.equal(isDue(rec, new Date('2026-12-01T13:00:00Z')), false);
  assert.equal(isDue(rec, new Date('2026-12-02T00:00:00Z')), true);
  assert.equal(isDue(undefined), true);
});

test('normalises loosely-written chocolate files', () => {
  const c = normaliseChocolate(
    { name: 'X', contains_alcohol: false, sizes: '100g', flavours: ['Mint', { flavour: 'Orange', qty: '3' }], shops: [{ shop: 'A', url: 'not a url' }] },
    'x',
  );
  assert.equal(c.contains_alcohol, 'no');
  assert.deepEqual(c.sizes, ['100g']);
  assert.deepEqual(c.flavours, [{ flavour: 'Mint', qty: null }, { flavour: 'Orange', qty: 3 }]);
  assert.equal(c.shops[0].url, '');
  assert.equal(c.pieces_per_pack, null);
  assert.equal(normaliseChocolate({ pieces_per_pack: '14' }, 'y').pieces_per_pack, 14);
});

test('last seen accepts a date, a month or a year', () => {
  assert.equal(seenDate(2025), '2025');
  assert.equal(seenDate('2025-12'), '2025-12');
  assert.equal(seenDate(new Date('2025-12-03')), '2025-12-03'); // YAML turns dates into Date objects
  assert.equal(seenDate('whenever'), '');
  assert.equal(normaliseChocolate({ last_seen: 2024, seen_where: 'TK Maxx' }, 'x').last_seen, '2024');
});

test('strips tracking from shared shop links', () => {
  assert.equal(
    cleanUrl('https://www.tesco.com/groceries/en-GB/products/330755596/?icid=ghsandapp_ghs_pdp_share'),
    'https://www.tesco.com/groceries/en-GB/products/330755596/',
  );
  assert.equal(cleanUrl('https://shop.test/p?id=3&utm_source=x'), 'https://shop.test/p?id=3');
  assert.equal(cleanUrl('not a link'), '');
});
