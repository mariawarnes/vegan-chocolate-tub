import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectStock, detectPrice, interpretResponse, applyResult, isDue, inSeason, nextSlot, HOUR } from './stock.mjs';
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
  // Waitrose: can't be added to the trolley, with the reason, despite the button
  const waitrose = '<script>{"outOfStock":false,"addToTrolley":false,"messages":{"reason":"This item is currently unavailable"}}</script><button>Add to Trolley</button>';
  assert.deepEqual(detectStock(waitrose), { status: 'out_of_stock', method: 'page data', detail: 'This item is currently unavailable' });
  assert.equal(detectStock('<script>{"addToTrolley":false,"messages":{"reason":"Maximum quantity reached"}}</script><button>Add to Trolley</button>').status, 'in_stock');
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

test('spots a shop asking the checker to slow down', () => {
  assert.equal(interpretResponse({ status: 429, body: '' }).throttled, true);
  // A tiny "please wait" holding page, as Ocado sends.
  assert.equal(interpretResponse({ status: 202, requestedUrl: 'https://shop.test/p/1', finalUrl: 'https://shop.test/p/1', body: '<html>wait</html>' }).throttled, true);
  assert.equal(interpretResponse({ status: 403, body: '' }).throttled, undefined);
  const page = ld({ '@type': 'Product', offers: { availability: 'https://schema.org/InStock' } });
  assert.equal(interpretResponse({ status: 200, requestedUrl: 'https://shop.test/p/1', finalUrl: 'https://shop.test/p/1', body: page }).status, 'in_stock');
});

test('season is Oct to mid-Jan', () => {
  assert.equal(inSeason(new Date('2026-12-02')), true);
  assert.equal(inSeason(new Date('2027-01-10')), true);
  assert.equal(inSeason(new Date('2027-03-01')), false);
});

test('checks weekly on Mondays in season, monthly on the 1st out of season', () => {
  const at = (iso) => nextSlot(new Date(iso)).toISOString();
  // Thu 3 Dec 2026 → Mon 7 Dec
  assert.equal(at('2026-12-03T10:00:00Z'), '2026-12-07T06:00:00.000Z');
  // a Monday after the slot → the following Monday
  assert.equal(at('2026-12-07T09:00:00Z'), '2026-12-14T06:00:00.000Z');
  // mid-January: the next Monday would be out of season → 1 Feb
  assert.equal(at('2027-01-14T12:00:00Z'), '2027-02-01T06:00:00.000Z');
  // summer → 1st of next month
  assert.equal(at('2027-06-10T12:00:00Z'), '2027-07-01T06:00:00.000Z');
  // late September → the season's first Monday, not a month later
  assert.equal(at('2027-09-29T12:00:00Z'), '2027-10-04T06:00:00.000Z');
  // mid-September → 1 Oct (out of season: next slot is the 1st)
  assert.equal(at('2027-09-15T12:00:00Z'), '2027-10-01T06:00:00.000Z');
  // every status gets the same slot
  const now = new Date('2026-12-03T10:00:00Z');
  for (const status of ['in_stock', 'out_of_stock', 'gone', 'blocked']) assert.equal(applyResult(null, { status }, now).next_check_at, '2026-12-07T06:00:00.000Z');
  assert.equal(applyResult(null, { status: 'in_stock' }, now).last_in_stock_at, now.toISOString());
});

test('a recorded result resets the count of throttled runs', () => {
  const rec = applyResult({ throttled_runs: 2, next_check_at: '2026-12-07T06:00:00.000Z' }, { status: 'in_stock' }, new Date('2026-12-07T09:00:00Z'));
  assert.equal(rec.throttled_runs, undefined);
  assert.equal(rec.next_check_at, '2026-12-14T06:00:00.000Z');
  // a link waiting to retry after being throttled is still due
  assert.equal(isDue({ throttled_runs: 1, next_check_at: '2026-12-07T06:00:00.000Z' }, new Date('2026-12-07T12:00:00Z')), true);
});

test('keeps last known status through failures', () => {
  let rec = applyResult(null, { status: 'in_stock' }, new Date('2026-12-01T00:00:00Z'));
  rec = applyResult(rec, { status: 'blocked' }, new Date('2026-12-07T06:17:00Z'));
  assert.equal(rec.last_known.status, 'in_stock');
  assert.equal(rec.fails, 1);
  assert.equal(rec.next_check_at, '2026-12-14T06:00:00.000Z');
});

test('records status changes in history, and is due at the slot', () => {
  let rec = applyResult(null, { status: 'out_of_stock' }, new Date('2026-12-01T00:00:00Z'));
  rec = applyResult(rec, { status: 'out_of_stock' }, new Date('2026-12-07T06:17:00Z'));
  rec = applyResult(rec, { status: 'in_stock' }, new Date('2026-12-14T06:17:00Z'));
  assert.deepEqual(rec.history.map((h) => h.status), ['out_of_stock', 'in_stock']);
  assert.equal(isDue(rec, new Date('2026-12-20T23:00:00Z')), false);
  assert.equal(isDue(rec, new Date('2026-12-21T06:17:00Z')), true);
  assert.equal(isDue(undefined), true);
});

test('normalises loosely-written chocolate files', () => {
  const c = normaliseChocolate(
    { name: 'X', contains_alcohol: false, sizes: '100g', flavours: ['Mint', { flavour: 'Orange', qty: '3' }], shops: [{ shop: 'A', url: 'not a url' }] },
    'x',
  );
  assert.equal(c.contains_alcohol, 'no');
  assert.deepEqual(c.sizes, ['100g']);
  assert.deepEqual(c.flavours, [{ flavour: 'Mint', also: [], texture: [], detail: '', qty: null, not_vegan: '' }, { flavour: 'Orange', also: [], texture: [], detail: '', qty: 3, not_vegan: '' }]);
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

test('reads the price from structured data, meta tags or page data', () => {
  const p = detectPrice(ld({ '@type': 'Product', offers: { '@type': 'Offer', price: '6.75', priceCurrency: 'GBP' } }));
  assert.deepEqual(p, { amount: 6.75, currency: 'GBP', method: 'structured data' });
  // several offers: the cheapest
  assert.equal(detectPrice(ld({ '@type': 'Product', offers: [{ price: 5 }, { price: 4.5 }] })).amount, 4.5);
  // the main product wins over "related" products listed first
  assert.equal(
    detectPrice(ld({ '@graph': [{ '@type': 'ItemList', itemListElement: [{ offers: { price: 1 } }] }, { '@type': 'Product', offers: { price: '3.00' } }] })).amount,
    3,
  );
  assert.equal(detectPrice('<meta property="product:price:amount" content="2.50"><meta property="product:price:currency" content="GBP">').amount, 2.5);
  assert.equal(detectPrice('<script>{"product":{"name":"x","price":{"actual":1.85}}}</script>').amount, 1.85);
  assert.equal(detectPrice('<script>{"retail_price":{"price":3.25}}</script>').amount, 3.25);
  // no guessing from page wording, and silly values are ignored
  assert.equal(detectPrice('<body>Only £2.00! £3.70/kg</body>'), null);
  assert.equal(detectPrice(ld({ '@type': 'Product', offers: { price: '0.00' } })), null);
});

test('price comes with the stock result, but not from a bot-check page', () => {
  const body = ld({ '@type': 'Product', offers: { availability: 'InStock', price: '4.00' } });
  assert.equal(interpretResponse({ status: 200, body }).price.amount, 4);
  assert.equal(interpretResponse({ status: 200, body: '<title>Just a moment...</title><meta property="product:price:amount" content="4">' }).price, undefined);
});

test('keeps price history, lowest and highest', () => {
  const r = (status, amount) => ({ status, ...(amount ? { price: { amount, currency: 'GBP', method: 'structured data' } } : {}) });
  let rec = applyResult(null, r('in_stock', 6.75), new Date('2026-11-01T00:00:00Z'));
  rec = applyResult(rec, r('in_stock', 6.75), new Date('2026-11-02T00:00:00Z'));
  rec = applyResult(rec, r('in_stock', 5), new Date('2026-11-03T00:00:00Z'));
  rec = applyResult(rec, r('blocked'), new Date('2026-11-04T00:00:00Z'));
  rec = applyResult(rec, r('out_of_stock', 7), new Date('2026-11-05T00:00:00Z'));
  assert.deepEqual(rec.price_history.map((h) => h.amount), [6.75, 5, 7]);
  assert.equal(rec.price.amount, 7);
  assert.equal(rec.price_low.amount, 5);
  assert.equal(rec.price_low.at, '2026-11-03T00:00:00.000Z');
  assert.equal(rec.price_high.amount, 7);
  assert.equal(rec.price_changed_at, '2026-11-05T00:00:00.000Z');
  // a check with no price keeps the last one and its date
  rec = applyResult(rec, r('in_stock'), new Date('2026-11-06T00:00:00Z'));
  assert.equal(rec.price.at, '2026-11-05T00:00:00.000Z');
});

test('every chocolate uses a shop from the shop list, and the editor offers exactly that list', async () => {
  const { loadChocolates } = await import('./lib.mjs');
  const { readFile } = await import('node:fs/promises');
  const yaml = (await import('js-yaml')).default;
  const listed = yaml.load(await readFile(new URL('../content/shops.yml', import.meta.url), 'utf8')).shops.map((s) => s.name);
  for (const c of await loadChocolates()) for (const s of c.shops) assert.ok(listed.includes(s.shop), `${c.id}: "${s.shop}" is not in content/shops.yml`);
  const cms = yaml.load(await readFile(new URL('../.pages.yml', import.meta.url), 'utf8'));
  const field = cms.content.find((x) => x.name === 'chocolates').fields.find((f) => f.name === 'shops').fields.find((f) => f.name === 'shop');
  assert.deepEqual(field.options.values, listed);
});

test('reads was and loyalty-card prices when the page names them', () => {
  const p = detectPrice(
    ld({ '@type': 'Product', offers: { price: '6.00', priceSpecification: [{ priceType: 'https://schema.org/StrikethroughPrice', price: '7.50' }] } }),
  );
  assert.equal(p.was, 7.5);
  const q = detectPrice('<script>{"price":{"actual":5.00},"nectarPrice":4.00,"wasPrice":"6.00"}</script>');
  assert.deepEqual([q.amount, q.member, q.was], [5, 4, 6]);
  // a "was" price lower than the price is nonsense and is dropped
  assert.equal(detectPrice('<script>{"price":5.00,"wasPrice":4.00}</script>').was, undefined);
});

test('a price typed in the editor joins the automatic ones', async () => {
  const { mergePrice } = await import('./lib.mjs');
  const shop = normaliseChocolate({ shops: [{ shop: 'Ocado', url: 'https://x.test/p', price: '£6', was_price: '7.50', offer_ends: '2026-12-29', price_seen: '2026-12-02' }] }, 'x').shops[0];
  assert.deepEqual([shop.price, shop.was_price, shop.offer_ends], [6, 7.5, '2026-12-29']);
  const m = mergePrice(null, shop);
  assert.equal(m.price.amount, 6);
  assert.equal(m.price.was, 7.5);
  assert.equal(m.price.method, 'entered by hand');
  // a newer automatic price wins, and both are in the history
  const auto = applyResult(null, { status: 'in_stock', price: { amount: 7.5, currency: 'GBP', method: 'structured data' } }, new Date('2026-12-30T08:00:00Z'));
  const both = mergePrice(auto, shop);
  assert.equal(both.price.amount, 7.5);
  assert.deepEqual(both.price_history.map((h) => h.amount), [6, 7.5]);
  assert.equal(both.price_low.amount, 6);
  // no date, no price
  assert.equal(mergePrice(null, { ...shop, price_seen: '' }).price, null);
});

test('every chocolate flavour is from the shared flavour list, and the editor offers exactly that list', async () => {
  const { loadChocolates, loadFlavours } = await import('./lib.mjs');
  const { readFile } = await import('node:fs/promises');
  const yaml = (await import('js-yaml')).default;
  const names = (await loadFlavours()).map((f) => f.name);
  for (const c of await loadChocolates()) for (const f of c.flavours) for (const k of [f.flavour, ...f.also].filter(Boolean)) assert.ok(names.includes(k), `${c.id}: "${k}" is not in content/flavours.yml`);
  const cms = yaml.load(await readFile(new URL('../.pages.yml', import.meta.url), 'utf8'));
  const row = cms.content.find((x) => x.name === 'chocolates').fields.find((f) => f.name === 'flavours').fields;
  assert.deepEqual(row.find((f) => f.name === 'flavour').options.values, names);
  // "Also tastes of" offers the same list, several at once.
  assert.deepEqual(row.find((f) => f.name === 'also').options.values, names);
  assert.equal(row.find((f) => f.name === 'also').options.multiple, true);
});

// ---------------------------------------------------------------------------
// #VeganSelectionBox posts
// ---------------------------------------------------------------------------
import { matchProduct, matchShop, matchPrice, fromHtml, mergePosts, matchPosts, hasHashtag, isBoxPost, boxHashOf } from './social.mjs';

const CHOCS = [
  { id: 'whitakers-coffee-creams', name: 'Whitakers Coffee Creams', brand: 'Whitakers' },
  { id: 'whitakers-peppermint-creams', name: 'Whitakers Peppermint Creams', brand: 'Whitakers' },
  { id: 'bendicks-bittermints', name: "Bendick's Bittermints", brand: "Bendick's" },
  { id: 'famous-names', name: 'Famous Names Signature Collection Liqueurs', brand: 'Famous Names' },
];
const SHOPS = ['Tesco', "Sainsbury's", 'Holland & Barrett', 'Lakeland', 'Card Factory', 'Asda'];

test('matches a post to a chocolate', () => {
  assert.equal(matchProduct('Spotted whitakers coffee creams in Lakeland! #VeganSelectionBox', CHOCS), 'whitakers-coffee-creams');
  assert.equal(matchProduct('Bendicks bittermints £5 at Tesco #VeganSelectionBox', CHOCS), 'bendicks-bittermints');
  assert.equal(matchProduct('Famous Names signature liqueurs on offer', CHOCS), 'famous-names');
  // which Whitakers? too vague to guess
  assert.equal(matchProduct('Whitakers creams everywhere #VeganSelectionBox', CHOCS), null);
  assert.equal(matchProduct('Lovely day for it #VeganSelectionBox', CHOCS), null);
  // a link to the product on the site wins
  assert.equal(matchProduct('look at these', CHOCS, ['https://veganselectionbox.co.uk/#bendicks-bittermints']), 'bendicks-bittermints');
});

test('tells a shared box from a sighting', () => {
  assert.equal(isBoxPost('My box: 5 chocolates for £19.50 #VeganSelectionBox veganselectionbox.co.uk/#box'), true);
  assert.equal(isBoxPost('look', ['https://veganselectionbox.co.uk/#box']), true);
  assert.equal(isBoxPost('Just built my vegan selection box! #VeganSelectionBox'), true);
  assert.equal(isBoxPost('Bendicks bittermints £5 at Tesco #VeganSelectionBox'), false);
  assert.equal(isBoxPost('look', ['https://veganselectionbox.co.uk/#bendicks-bittermints']), false);
  // a shared box names chocolates, but isn't a sighting of any of them
  const [m] = matchPosts([{ network: 'Bluesky', url: 'u', author: '@a', created_at: '2026-12-01T00:00:00Z', text: "I built a box: Bendick's Bittermints from Tesco £5 #VeganSelectionBox", image: { url: 'https://cdn/x.jpg', alt: 'A box' } }], CHOCS, SHOPS);
  assert.deepEqual(m.image, { url: 'https://cdn/x.jpg', alt: 'A box' });
  assert.deepEqual([m.box, m.product], [true, null]);
});

test('keeps the link a shared box opens', () => {
  // Bluesky: the full link is in the post's links; the text has a shortened one
  assert.equal(boxHashOf({ text: 'My box veganselectionbox.co.uk/#box?p=bendic...', links: ['https://veganselectionbox.co.uk/#box?p=bendicks-bittermints,raspberry-ruffles*2&b=20'] }), '#box?p=bendicks-bittermints,raspberry-ruffles*2&b=20');
  assert.equal(boxHashOf({ text: 'My box veganselectionbox.co.uk/#box?p=bendic...' }), null);
  // Mastodon: links come from the post's HTML
  assert.equal(boxHashOf({ text: '', links: ['https://veganselectionbox.co.uk/#box?p=a,b&amp;b=15'] }), '#box?p=a,b&b=15');
  assert.equal(boxHashOf({ text: 'built my box! https://veganselectionbox.co.uk/#box' }), null);
  // short links
  assert.equal(boxHashOf({ text: 'My box https://veganselectionbox.co.uk/#box=rkrywuto2-b20 #VeganSelectionBox' }), '#box=rkrywuto2-b20');
  assert.ok(isBoxPost('look https://veganselectionbox.co.uk/#box=rkrywuto2-b20'));
});

test('finds the shop and price in a post', () => {
  assert.equal(matchShop('Spotted at Sainsburys today', SHOPS), "Sainsbury's");
  assert.equal(matchShop('in holland and barrett', SHOPS), null); // "and" isn't "&"
  assert.equal(matchShop('in Holland & Barrett', SHOPS), 'Holland & Barrett');
  assert.equal(matchShop('card factory had loads', SHOPS), 'Card Factory');
  assert.equal(matchShop('no shop named', SHOPS), null);
  assert.equal(matchPrice('only £2.79!'), '2.79');
  assert.equal(matchPrice('£3 each'), '3.00');
  assert.equal(matchPrice('99p'), '0.99');
  assert.equal(matchPrice('2 for 1'), null);
});

test('reads Mastodon HTML and keeps recent tagged posts', () => {
  const { text, links } = fromHtml('<p>Whitakers coffee creams at <a href="https://x.test/#a">Lakeland</a> &amp; Tesco <a href="https://m.social/tags/VeganSelectionBox">#<span>VeganSelectionBox</span></a></p>');
  assert.equal(text, 'Whitakers coffee creams at Lakeland & Tesco #VeganSelectionBox');
  assert.deepEqual(links, ['https://x.test/#a', 'https://m.social/tags/VeganSelectionBox']);
  assert.ok(hasHashtag(text));
  const now = Date.parse('2026-12-02T12:00:00Z');
  const kept = mergePosts(
    [{ id: 'a', text: 'old #VeganSelectionBox', created_at: '2026-01-01T00:00:00Z' }, { id: 'b', text: 'x #VeganSelectionBox', created_at: '2026-11-30T00:00:00Z' }],
    [{ id: 'c', text: 'no tag', created_at: '2026-12-01T00:00:00Z' }, { id: 'b', text: 'x #veganselectionbox edited', created_at: '2026-11-30T00:00:00Z' }],
    now,
  );
  assert.deepEqual(kept.map((p) => p.id), ['b']);
  assert.equal(kept[0].text, 'x #veganselectionbox edited');
  const m = matchPosts([{ network: 'Bluesky', url: 'u1', author: '@a', created_at: '2026-12-01T00:00:00Z', text: 'Bendicks bittermints £5.25 at Tesco #VeganSelectionBox' }, { url: 'u2', text: 'hide me', created_at: '2026-12-01T00:00:00Z' }], CHOCS, SHOPS, ['u2']);
  assert.equal(m.length, 1);
  assert.deepEqual([m[0].product, m[0].shop, m[0].price], ['bendicks-bittermints', 'Tesco', '5.25']);
});

// ---------------------------------------------------------------------------
// Short codes for box links
// ---------------------------------------------------------------------------
import { letters, assignCodes } from './codes.mjs';
import { loadChocolates as loadAllChocolates } from './lib.mjs';

test('gives every chocolate a short, stable, unique code', async () => {
  assert.equal(letters('bendicks-bittermints', 4), letters('bendicks-bittermints', 4));
  assert.match(letters('anything', 4), /^[a-z]{4}$/);
  // two keys with the same letters: the one that sorts first keeps them
  const codes = assignCodes(['a', 'b', 'c'], 1);
  assert.equal(new Set(Object.values(codes)).size, 3);
  assert.equal(codes.a, letters('a', 1));
  // adding a product doesn't change the others' codes
  const ids = (await loadAllChocolates()).map((c) => c.id);
  const before = assignCodes(ids, 4);
  const after = assignCodes([...ids, 'zzz-a-new-chocolate'], 4);
  for (const id of ids) assert.equal(after[id], before[id]);
  assert.equal(new Set(Object.values(before)).size, ids.length);
});

// ---------------------------------------------------------------------------
// Stock typed in the editor
// ---------------------------------------------------------------------------
import { mergeStock } from './lib.mjs';

test('uses stock typed in the editor when it is newer than the checker', () => {
  const blocked = { status: 'blocked', checked_at: '2026-12-03T08:00:00.000Z', last_known: null };
  const out = mergeStock(blocked, { stock: 'out', stock_seen: '2026-12-03' });
  assert.equal(out.status, 'out_of_stock');
  assert.deepEqual(out.last_known, { status: 'out_of_stock', at: '2026-12-03T12:00:00.000Z' });
  assert.equal(out.by_hand, true);
  // a link with no page at all
  assert.equal(mergeStock(null, { stock: 'in', stock_seen: '2026-12-03' }).last_in_stock_at, '2026-12-03T12:00:00.000Z');
  // the checker's newer real answer wins
  const later = { status: 'in_stock', checked_at: '2026-12-05T06:00:00.000Z', last_known: { status: 'in_stock', at: '2026-12-05T06:00:00.000Z' } };
  assert.equal(mergeStock(later, { stock: 'out', stock_seen: '2026-12-03' }).status, 'in_stock');
  // no date, no effect
  assert.equal(mergeStock(blocked, { stock: 'out', stock_seen: '' }).status, 'blocked');
  // the editor's "in"/"out" are read case-insensitively
  assert.equal(normaliseChocolate({ shops: [{ shop: 'Tesco', stock: 'Out', stock_seen: '2026-12-03' }] }, 'x').shops[0].stock, 'out');
});

test('reads whether a chocolate is discontinued', () => {
  assert.equal(normaliseChocolate({ name: 'A', discontinued: true }, 'a').discontinued, true);
  assert.equal(normaliseChocolate({ name: 'A', discontinued: 'yes' }, 'a').discontinued, true);
  assert.equal(normaliseChocolate({ name: 'A' }, 'a').discontinued, false);
});

test('reads whether a chocolate is online only', () => {
  assert.equal(normaliseChocolate({ name: 'A', online_only: true }, 'a').online_only, true);
  assert.equal(normaliseChocolate({ name: 'A' }, 'a').online_only, false);
});

test('reads whether a pack is individually wrapped', () => {
  const s = (wrapped) => normaliseChocolate({ name: 'A', shops: [{ shop: 'X', wrapped }] }, 'a').shops[0].unwrapped;
  assert.equal(s(false), true);
  assert.equal(s('no'), true);
  assert.equal(s(undefined), false);
  assert.equal(s(true), false);
});

test('no chocolate has its weight in its name (that goes under Sizes)', async () => {
  const { loadChocolates } = await import('./lib.mjs');
  for (const c of await loadChocolates()) assert.doesNotMatch(c.name, /\d\s*(g|kg|grams?)\b/i, `${c.id}: "${c.name}"`);
});

test("no chocolate's name starts with its brand: the site puts the brand in front", async () => {
  const { loadChocolates } = await import('./lib.mjs');
  for (const c of await loadChocolates()) {
    assert.ok(!c.brand || !c.name.toLowerCase().startsWith(`${c.brand.toLowerCase()} `), `${c.id}: "${c.name}" starts with its brand, ${c.brand}`);
  }
});
