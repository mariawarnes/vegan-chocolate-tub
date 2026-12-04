import { test } from 'node:test';
import assert from 'node:assert/strict';
import yaml from 'js-yaml';
import { readTrolley } from './stock.mjs';
import { checkEntry, parseReport, applyEntry, sameUrl } from './report.mjs';
import { normaliseChocolate } from './lib.mjs';

const TODAY = { today: '2026-12-04' };

test("reads the shop prices on a Trolley page, not unit prices or other products'", () => {
  const row = (shop, price, extra = '') => `<div class="_item"><div><svg title="${shop}" class="store-logo"><title>${shop}</title><use></use></svg></div><div><div class="_price"><b>&pound;${price}</b>${extra}<br><div class="_per-item">£5.10 per 100g<br></div></div></div><div><a class="button">VISIT</a></div></div>`;
  const html = `<div class="comparison-table"><div class="collapse ">${row('Tesco', '2.50', ' <span>£2.00 Clubcard Price</span>')}${row('Sainsbury&#39;s', '2.95', ' <del>£3.50</del>')}${row('Tesco', '9.99')}</div><div class="disclaimer price">x</div></div><section>${row('Asda', '1.00')}</section>`;
  assert.deepEqual(readTrolley(html), [
    { shop: 'Tesco', price: 2.5, member: 2 },
    { shop: "Sainsbury's", price: 2.95, was: 3.5 },
  ]);
  assert.deepEqual(readTrolley('<html>no table</html>'), []);
});

test('checks a report entry', () => {
  const ok = { id: 'moo-free-choccy-coins', shop: 'Tesco', price: '2.5', seen: '2026-12-04' };
  assert.equal(checkEntry(ok, TODAY).price, '2.50');
  const bad = (e, re) => assert.throws(() => checkEntry({ ...ok, ...e }, TODAY), re);
  bad({ id: '../etc/passwd' }, /chocolate id/);
  bad({ shop: 'Tesco"\n  evil: 1' }, /shop name/);
  bad({ url: 'javascript:alert(1)' }, /product link/);
  bad({ url: 'https://x.test/a b' }, /product link/);
  bad({ price: '2,50' }, /amount/);
  bad({ price: '', stock: '' }, /price or stock/);
  bad({ was_price: '2.00' }, /was price/);
  bad({ member_price: '3.00' }, /card price/);
  bad({ stock: 'maybe' }, /Stock/);
  bad({ seen: '2026-02-30' }, /date seen/);
  bad({ seen: '2026-12-09' }, /future/);
  bad({ seen: '2026-01-01' }, /90 days/);
  assert.equal(checkEntry({ ...ok, price: '', stock: 'out' }, TODAY).stock, 'out');
});

test('reads the JSON block in a report issue', () => {
  const body = 'Some words\n\n```json\n{"v":1,"entries":[{"id":"a-b","shop":"Tesco","price":"1.5","seen":"2026-12-04"}]}\n```\n';
  assert.equal(parseReport(body, TODAY)[0].price, '1.50');
  assert.throws(() => parseReport('no block', TODAY), /json block/);
  assert.throws(() => parseReport('```json\n{"v":1,"entries":[]}\n```', TODAY), /no entries/);
});

test('compares product links without www, query or trailing slash', () => {
  assert.ok(sameUrl('https://www.tesco.com/groceries/en-GB/products/123/', 'https://tesco.com/groceries/en-GB/products/123?x=1'));
  assert.ok(!sameUrl('https://www.tesco.com/groceries/en-GB/products/123', 'https://www.tesco.com/groceries/en-GB/products/124'));
  assert.ok(!sameUrl('', ''));
});

const FILE = `name: Test Coins
brand: Test
sizes:
  - 49g bag
shops:
  - shop: Sainsbury's
    url: https://www.sainsburys.co.uk/groceries/product/test
    auto_check: true
    price: "2.95"
    price_seen: 2026-12-03
  - shop: Asda
    url: https://www.asda.com/groceries/product/test/123
    auto_check: true
    price: "3.00"
    was_price: "3.50"
    offer_ends: 2026-12-10
    price_seen: 2026-11-01
    stock: out
    stock_seen: 2026-11-01
last_seen:
notes: >-
  Notes stay as they are.
`;
const entry = (e) => checkEntry({ id: 'test-coins', seen: '2026-12-04', ...e }, TODAY);
const link = (text, shop) => normaliseChocolate(yaml.load(text), 'test-coins').shops.find((s) => s.shop === shop);

test('a new price replaces the whole typed price, and stock is set', () => {
  const { text, change } = applyEntry(FILE, entry({ shop: 'Asda', url: 'https://asda.com/groceries/product/test/123/', price: '2.75', stock: 'in' }));
  const a = link(text, 'Asda');
  assert.equal(a.price, 2.75);
  assert.equal(a.was_price, null);
  assert.equal(a.offer_ends, '');
  assert.equal(a.price_seen, '2026-12-04');
  assert.equal(a.stock, 'in');
  assert.equal(a.stock_seen, '2026-12-04');
  assert.equal(link(text, "Sainsbury's").price, 2.95);
  assert.match(change, /test-coins at Asda: £2.75, in stock on 2026-12-04 \(link updated\)/);
  // Only the Asda lines changed.
  assert.ok(text.startsWith(FILE.split('  - shop: Asda')[0]));
  assert.ok(text.endsWith('last_seen:\nnotes: >-\n  Notes stay as they are.\n'));
});

test('stock alone leaves the price as it is', () => {
  const { text } = applyEntry(FILE, entry({ shop: 'Asda', stock: 'in' }));
  const a = link(text, 'Asda');
  assert.equal(a.price, 3);
  assert.equal(a.was_price, 3.5);
  assert.equal(a.stock, 'in');
});

test('adds a link for a shop the chocolate has none at, and keeps CRLF files CRLF', () => {
  const crlf = FILE.replace(/\n/g, '\r\n');
  const { text, change } = applyEntry(crlf, entry({ shop: 'Tesco', price: '2.50', member_price: '2.00' }));
  assert.ok(!/[^\r]\n/.test(text));
  const t = link(text.replace(/\r\n/g, '\n'), 'Tesco');
  assert.equal(t.price, 2.5);
  assert.equal(t.member_price, 2);
  assert.equal(t.auto_check, false);
  assert.match(change, /link added/);
  const empty = applyEntry('name: X\nshops: []\nlast_seen:\n', entry({ shop: 'Tesco', url: 'https://www.tesco.com/groceries/en-GB/products/1', price: '1.00' })).text;
  assert.equal(empty, 'name: X\nshops:\n  - shop: Tesco\n    url: https://www.tesco.com/groceries/en-GB/products/1\n    auto_check: true\n    price: "1.00"\n    price_seen: 2026-12-04\nlast_seen:\n');
});

test("won't guess between two links at one shop, or put one shop's link under another", () => {
  const two = FILE.replace('  - shop: Asda', '  - shop: Sainsbury\'s\n    url: https://www.sainsburys.co.uk/other\n  - shop: Asda');
  assert.throws(() => applyEntry(two, entry({ shop: "Sainsbury's", price: '1.00' })), /2 links/);
  assert.equal(link(applyEntry(two, entry({ shop: "Sainsbury's", url: 'https://www.sainsburys.co.uk/other', price: '1.00' })).text, "Sainsbury's").price, 2.95);
  assert.throws(() => applyEntry(FILE, entry({ shop: 'Tesco', url: 'https://www.asda.com/groceries/product/test/123', price: '1.00' })), /at Asda, not Tesco/);
});
