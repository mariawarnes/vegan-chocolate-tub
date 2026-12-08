import { test } from 'node:test';
import assert from 'node:assert/strict';
import yaml from 'js-yaml';
import { readTrolley } from './stock.mjs';
import { checkEntry, parseReport, parseReportAll, applyEntry, sameUrl, slugify, checkNewShop, checkNewChocolate, addShopToList, addShopToEditor, samePack, checkNewFlavour, addFlavourToList, addFlavourToEditor } from './report.mjs';
import { readFileSync } from 'node:fs';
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
  bad({ price: '', stock: '' }, /price, stock or a product link/);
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
packs:
  - size: 49g bag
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

test('the same price without a card price keeps the card price and offer; a new price or an ended offer drops them', () => {
  const tesco = `name: X
shops:
  - shop: Tesco
    url: https://www.tesco.com/groceries/en-GB/products/1
    auto_check: true
    price: "6.75"
    member_price: "4.50"
    offer_ends: 2026-12-27
    price_seen: 2026-12-03
last_seen:
`;
  const same = applyEntry(tesco, entry({ shop: 'Tesco', price: '6.75' }));
  const t = link(same.text, 'Tesco');
  assert.equal(t.member_price, 4.5);
  assert.equal(t.offer_ends, '2026-12-27');
  assert.equal(t.price_seen, '2026-12-04');
  assert.match(same.change, /kept card price £4.50, offer ends 2026-12-27/);
  assert.equal(link(applyEntry(tesco, entry({ shop: 'Tesco', price: '7.00' })).text, 'Tesco').member_price, null);
  assert.equal(link(applyEntry(tesco, entry({ shop: 'Tesco', price: '6.75', member_price: '5.00' })).text, 'Tesco').member_price, 5);
  const ended = tesco.replace('2026-12-27', '2026-12-01');
  assert.equal(link(applyEntry(ended, entry({ shop: 'Tesco', price: '6.75' })).text, 'Tesco').member_price, null);
});

test("says which link it changed, even when the shop's address has moved", () => {
  // Tesco's pages moved from /groceries/en-GB/ to /shop/en-GB/.
  const r = applyEntry(FILE.replace('  - shop: Asda', '  - shop: Tesco\n    url: https://www.tesco.com/groceries/en-GB/products/9\n  - shop: Asda'),
    entry({ shop: 'Tesco', url: 'https://www.tesco.com/shop/en-GB/products/9', price: '1.85', stock: 'out' }));
  const c = normaliseChocolate(yaml.load(r.text), 'test-coins');
  assert.equal(c.shops[r.index].shop, 'Tesco');
  assert.equal(c.shops[r.index].price, 1.85);
  assert.equal(c.shops[r.index].url, 'https://www.tesco.com/groceries/en-GB/products/9');
});

test('the same card price without its end date keeps the end date; a different card price starts a new offer', () => {
  const tesco = 'name: X\nshops:\n  - shop: Tesco\n    price: "5.00"\n    member_price: "3.50"\n    offer_ends: 2026-12-27\n    price_seen: 2026-12-03\nlast_seen:\n';
  const t = link(applyEntry(tesco, entry({ shop: 'Tesco', price: '5.00', member_price: '3.50' })).text, 'Tesco');
  assert.equal(t.offer_ends, '2026-12-27');
  const n = link(applyEntry(tesco, entry({ shop: 'Tesco', price: '5.00', member_price: '3.00' })).text, 'Tesco');
  assert.equal(n.member_price, 3);
  assert.equal(n.offer_ends, '');
});

test('makes a file name from a new product name', () => {
  assert.equal(slugify('M&S Chocolate Liqueurs Selection'), 'ms-chocolate-liqueurs-selection');
  assert.equal(slugify("Jameson's Raspberry Ruffles"), 'jamesons-raspberry-ruffles');
  assert.equal(slugify('Crème Brûlée Bites!'), 'creme-brulee-bites');
});

test('checks a new shop', () => {
  assert.deepEqual(checkNewShop({ name: ' Home  Bargains ', website: 'https://www.homebargains.co.uk/some/page?x=1' }), { name: 'Home Bargains', website: 'https://www.homebargains.co.uk' });
  assert.deepEqual(checkNewShop({ name: "Sainsbury's" }), { name: "Sainsbury's", website: '' });
  assert.throws(() => checkNewShop({ name: 'Evil"\n  x: 1' }), /shop name/);
  assert.throws(() => checkNewShop({ name: 'A' }), /shop name/);
  assert.throws(() => checkNewShop({ name: 'Shop', website: 'http://shop.test' }), /https/);
  assert.throws(() => checkNewShop({ name: 'Shop', website: 'javascript:alert(1)' }), /https/);
});

test('checks a new product', () => {
  const ok = { name: 'Test Creams', brand: 'Test', vegan: 'certified', contains_alcohol: 'no', size: '135g box', pieces: '12', barcode: '5000000000001', flavours: [{ flavour: 'Mint', detail: 'Mint Creme', qty: '6' }, { flavour: '' }] };
  const c = checkNewChocolate(ok);
  assert.equal(c.id, 'test-creams');
  assert.equal(c.pieces, 12);
  assert.deepEqual(c.flavours, [{ flavour: 'Mint', detail: 'Mint Creme', qty: 6 }]);
  const bad = (x, re) => assert.throws(() => checkNewChocolate({ ...ok, ...x }), re);
  bad({ name: 'Test Creams 135g' }, /weight/);
  bad({ name: '' }, /needs a name/);
  bad({ vegan: 'yes' }, /Vegan must be/);
  bad({ contains_alcohol: 'maybe' }, /alcohol/);
  bad({ pieces: '0' }, /whole number/);
  bad({ barcode: '123' }, /barcode/);
  bad({ notes: 'a <script>' }, /aren't allowed/);
  assert.equal(checkNewChocolate({ ...ok, brand: 'x\ny: 1' }).brand, 'x y: 1'); // written with yaml.dump, so safe
});

test('reads new shops and products from a report, and refuses too many', () => {
  const body = (d) => `\`\`\`json\n${JSON.stringify({ v: 1, entries: [{ id: 'test-creams', shop: 'Home Bargains', price: '1', seen: '2026-12-04' }], ...d })}\n\`\`\``;
  const r = parseReportAll(body({ new_shops: [{ name: 'Home Bargains', website: 'https://home.test' }], new_chocolates: [{ name: 'Test Creams', vegan: 'check', contains_alcohol: 'no' }] }), TODAY);
  assert.equal(r.new_shops[0].name, 'Home Bargains');
  assert.equal(r.new_chocolates[0].id, 'test-creams');
  assert.deepEqual(parseReportAll(body({}), TODAY).new_shops, []);
  assert.throws(() => parseReportAll(body({ new_shops: Array(6).fill({ name: 'Shop' }) }), TODAY), /at most/);
});

test('adds a shop to the shop list and to the editor, which still match', () => {
  const shops = readFileSync(new URL('../content/shops.yml', import.meta.url), 'utf8');
  const pages = readFileSync(new URL('../.pages.yml', import.meta.url), 'utf8');
  const shop = { name: 'Example Sweet Shop', website: 'https://example.com' }; // not a real shop, so never already listed
  const list = yaml.load(addShopToList(shops, shop)).shops;
  assert.deepEqual(list.at(-1), shop);
  const cms = yaml.load(addShopToEditor(pages, shop));
  const field = cms.content.find((x) => x.name === 'chocolates').fields.find((f) => f.name === 'shops').fields.find((f) => f.name === 'shop');
  assert.deepEqual(field.options.values, list.map((s) => s.name));
  // Nothing else in the editor changed.
  assert.equal(addShopToEditor(pages, shop).replace(/ {16}- "Example Sweet Shop"\r?\n/, ''), pages);
  assert.equal(yaml.load(addShopToList(shops, { name: 'Trolley Shop', website: '' })).shops.at(-1).website, null);
});

test('tells packs apart by weight or piece count', () => {
  assert.ok(samePack('400g', '400g tub'));
  assert.ok(samePack('200g carton (11 pieces)', '200g'));
  assert.ok(samePack('1kg tub', '1000g'));
  assert.ok(samePack('6-piece pack', '6 pieces'));
  assert.ok(!samePack('6-piece pack', '16-piece pack'));
  assert.ok(!samePack('135g box', '165g box'));
  assert.ok(!samePack('', '135g'));
});

test('checks a pack size in a report entry', () => {
  const ok = { id: 'test-coins', shop: 'Tesco', price: '2.5', seen: '2026-12-04' };
  assert.equal(checkEntry({ ...ok, size: '400g tub', pieces: '40' }, TODAY).size, '400g tub');
  assert.throws(() => checkEntry({ ...ok, size: '400g\n  evil: 1' }, TODAY), /pack size/);
  assert.throws(() => checkEntry({ ...ok, size: '400g', pieces: '0' }, TODAY), /whole number/);
  assert.throws(() => checkEntry({ ...ok, pieces: '10' }, TODAY), /pack size too/);
});

test("a report for the chocolate's only size updates that link as before", () => {
  const { text, change } = applyEntry(FILE, entry({ shop: "Sainsbury's", size: '49g', price: '2.80' }));
  const s = link(text, "Sainsbury's");
  assert.equal(s.price, 2.8);
  assert.equal(s.size, '');
  assert.match(change, /link updated\)$/);
});

test('a report for another size adds a link for it, the size, and marks the old links', () => {
  const file = FILE.replace('  - size: 49g bag', '  - size: 49g bag\n    pieces: 8');
  const { text, index, change } = applyEntry(file, entry({ shop: "Sainsbury's", url: 'https://www.sainsburys.co.uk/groceries/product/test-big', size: '120g tub', pieces: '20', price: '5.00' }));
  const c = normaliseChocolate(yaml.load(text), 'test-coins');
  assert.deepEqual(c.sizes, ['49g bag', '120g tub']);
  assert.equal(c.shops[index].size, '120g tub');
  assert.equal(c.shops[index].pieces, 20);
  assert.equal(c.shops[index].price, 5);
  const old = c.shops.filter((s, i) => i !== index);
  assert.deepEqual(old.map((s) => [s.shop, s.size, s.pieces, s.price]), [["Sainsbury's", '49g bag', 8, 2.95], ['Asda', '49g bag', 8, 3]]);
  assert.match(change, /other 2 links are now marked as the 49g bag pack, new size 120g tub/);
  // The next report for the big tub finds its link.
  const again = applyEntry(text, entry({ shop: "Sainsbury's", size: '120g', price: '4.50' }));
  assert.equal(normaliseChocolate(yaml.load(again.text), 'test-coins').shops[again.index].url, 'https://www.sainsburys.co.uk/groceries/product/test-big');
  assert.equal(normaliseChocolate(yaml.load(again.text), 'test-coins').shops[again.index].price, 4.5);
});

test('with several sizes, a report goes to the link for its pack', () => {
  const multi = `name: Mints
packs:
  - size: 200g carton (11 pieces)
    pieces: 11
  - size: 400g carton
shops:
  - shop: Waitrose
    url: https://www.waitrose.com/small
    size: 200g
  - shop: Waitrose
    url: https://www.waitrose.com/big
    size: 400g
  - shop: Tesco
last_seen:
`;
  const big = applyEntry(multi, entry({ shop: 'Waitrose', size: '400g carton', price: '9.00' }));
  assert.equal(normaliseChocolate(yaml.load(big.text), 'x').shops[big.index].url, 'https://www.waitrose.com/big');
  assert.throws(() => applyEntry(multi, entry({ shop: 'Waitrose', price: '9.00' })), /2 links/);
  assert.throws(() => applyEntry(multi, entry({ shop: 'Waitrose', url: 'https://www.waitrose.com/small', size: '400g', price: '9.00' })), /for the 200g pack, not 400g/);
  // A link whose pack isn't known is taken for the reported one, and says so.
  const t = applyEntry(multi, entry({ shop: 'Tesco', size: '400g carton', price: '8.00' }));
  const tl = normaliseChocolate(yaml.load(t.text), 'x').shops[t.index];
  assert.deepEqual([tl.shop, tl.size, tl.price], ['Tesco', '400g carton', 8]);
  assert.match(t.change, /link updated, for the 400g carton pack/);
  assert.deepEqual(normaliseChocolate(yaml.load(t.text), 'x').sizes, ['200g carton (11 pieces)', '400g carton']);
});

test('checks a new flavour', () => {
  assert.deepEqual(checkNewFlavour({ name: ' salted  caramel ', icon: '🧂' }), { name: 'Salted caramel', icon: '🧂' });
  assert.deepEqual(checkNewFlavour({ name: 'Banana' }), { name: 'Banana', icon: '' });
  assert.deepEqual(checkNewFlavour({ name: 'Pride', icon: '🏳️‍🌈' }).icon, '🏳️‍🌈');
  assert.throws(() => checkNewFlavour({ name: 'Mint"' }), /flavour name/);
  assert.throws(() => checkNewFlavour({ name: 'x' }), /flavour name/);
  assert.throws(() => checkNewFlavour({ name: 'Mint', icon: 'M' }), /one emoji/);
  assert.throws(() => checkNewFlavour({ name: 'Mint', icon: '1️⃣' }), /one emoji/);
});

test('adds a flavour to the flavour list and to the editor, which still match', () => {
  const list = readFileSync(new URL('../content/flavours.yml', import.meta.url), 'utf8');
  const pages = readFileSync(new URL('../.pages.yml', import.meta.url), 'utf8');
  const f = { name: 'Banana', icon: '🍌' };
  const names = yaml.load(addFlavourToList(list, f)).flavours;
  assert.deepEqual(names.at(-1), f);
  const cms = yaml.load(addFlavourToEditor(pages, f));
  const field = cms.content.find((x) => x.name === 'chocolates').fields.find((x) => x.name === 'flavours').fields.find((x) => x.name === 'flavour');
  assert.deepEqual(field.options.values, names.map((x) => x.name));
  // The shop options are left alone.
  const shopField = (y) => y.content.find((x) => x.name === 'chocolates').fields.find((x) => x.name === 'shops').fields.find((x) => x.name === 'shop').options.values;
  assert.deepEqual(shopField(cms), shopField(yaml.load(pages)));
  assert.equal(yaml.load(addFlavourToList(list, { name: 'True' })).flavours.at(-1).name, 'True');
});

test('reads new flavours from a report', () => {
  const body = '```json\n' + JSON.stringify({ v: 1, entries: [{ id: 'a-b', shop: 'Tesco', price: '1', seen: '2026-12-04' }], new_flavours: [{ name: 'banana', icon: '🍌' }] }) + '\n```';
  assert.deepEqual(parseReportAll(body, TODAY).new_flavours, [{ name: 'Banana', icon: '🍌' }]);
});

test('a new product is named without its brand, and its file from both', () => {
  const c = checkNewChocolate({ name: 'Whitakers Banana Creams', brand: 'Whitakers', vegan: 'check', contains_alcohol: 'no' });
  assert.equal(c.name, 'Banana Creams');
  assert.equal(c.id, 'whitakers-banana-creams');
  assert.equal(checkNewChocolate({ name: 'Banana Creams', brand: '', vegan: 'check', contains_alcohol: 'no' }).id, 'banana-creams');
});

test("a flavour only in pieces that aren't vegan isn't added as a new flavour", () => {
  const report = (rows) => '```json\n' + JSON.stringify({
    v: 1,
    entries: [{ id: 'a-box', shop: 'Tesco', price: '1', seen: '2026-12-04' }],
    new_chocolates: [{ name: 'A Box', brand: '', vegan: 'check', contains_alcohol: 'no', flavours: rows }],
    new_flavours: [{ name: 'Toffee' }],
  }) + '\n```';
  assert.throws(() => parseReportAll(report([{ flavour: 'Toffee', not_vegan: 'Contains milk' }]), TODAY), /only in pieces that aren't vegan/);
  const ok = parseReportAll(report([{ flavour: 'Toffee', not_vegan: 'Contains milk' }, { flavour: 'Toffee', detail: 'Vegan toffee' }]), TODAY);
  assert.deepEqual(ok.new_chocolates[0].flavours.map((f) => f.not_vegan || ''), ['Contains milk', '']);
});

test('a flavour row can also taste of others', async () => {
  const c = checkNewChocolate({ name: 'Cherry Bites', brand: '', vegan: 'check', contains_alcohol: 'yes', flavours: [{ flavour: 'Cherry', also: ['Liqueur', 'cherry', ''] }, { flavour: 'Milk chocolate' }] });
  assert.deepEqual(c.flavours.map((f) => f.also || []), [['Liqueur'], []]);
  const { normaliseChocolate } = await import('./lib.mjs');
  assert.deepEqual(normaliseChocolate({ flavours: [{ flavour: 'Cherry', also: 'Liqueur' }, { flavour: 'Mint', also: ['Mint', 'Dark chocolate'] }] }, 'x').flavours.map((f) => f.also), [['Liqueur'], ['Dark chocolate']]);
  // A new flavour goes into both of the editor's flavour pickers.
  const pages = readFileSync(new URL('../.pages.yml', import.meta.url), 'utf8');
  const row = yaml.load(addFlavourToEditor(pages, { name: 'Banana' })).content.find((x) => x.name === 'chocolates').fields.find((f) => f.name === 'flavours').fields;
  assert.equal(row.find((f) => f.name === 'flavour').options.values.at(-1), 'Banana');
  assert.equal(row.find((f) => f.name === 'also').options.values.at(-1), 'Banana');
});

test("a flavour that isn't vegan needs no flavour, just its name", async () => {
  const c = checkNewChocolate({ name: 'Mixed Box', brand: '', vegan: 'check', contains_alcohol: 'no', flavours: [{ flavour: '', detail: 'Milk Truffle', not_vegan: 'Contains milk' }, { flavour: '', detail: 'Nameless' }, { flavour: 'Mint' }] });
  assert.deepEqual(c.flavours.map((f) => f.flavour || f.detail), ['Milk Truffle', 'Mint']);
  const { normaliseChocolate } = await import('./lib.mjs');
  assert.deepEqual(normaliseChocolate({ flavours: [{ detail: 'Milk Truffle', not_vegan: 'Contains milk' }, { detail: 'No flavour' }] }, 'x').flavours.map((f) => f.detail), ['Milk Truffle']);
});

test('a flavour row has textures from the fixed list, and the editor offers that list', async () => {
  const { TEXTURES } = await import('./report.mjs');
  const c = checkNewChocolate({ name: 'Liqueur Box', brand: '', vegan: 'check', contains_alcohol: 'yes', flavours: [{ flavour: 'Liqueur', texture: ['liquid filled', 'Gooey', 'Crunchy'] }] });
  assert.deepEqual(c.flavours[0].texture, ['Liquid filled', 'Crunchy']);
  const { normaliseChocolate } = await import('./lib.mjs');
  assert.deepEqual(normaliseChocolate({ flavours: [{ flavour: 'Mint', texture: 'soft filled' }] }, 'x').flavours[0].texture, ['Soft filled']);
  const pages = yaml.load(readFileSync(new URL('../.pages.yml', import.meta.url), 'utf8'));
  const row = pages.content.find((x) => x.name === 'chocolates').fields.find((f) => f.name === 'flavours').fields;
  assert.deepEqual(row.find((f) => f.name === 'texture').options.values, TEXTURES);
});

test('a report adds the page barcode to its pack, and fills in a pack', () => {
  // The only pack: its barcode is added, once.
  const one = applyEntry(FILE, entry({ shop: "Sainsbury's", price: '2.80', barcode: '5000000000017' }));
  assert.deepEqual(normaliseChocolate(yaml.load(one.text), 'x').packs[0].barcodes, ['5000000000017']);
  assert.match(one.change, /barcode 5000000000017/);
  const twice = applyEntry(one.text, entry({ shop: 'Asda', price: '2.90', barcode: '5000000000017' }));
  assert.equal(twice.text.split('5000000000017').length, 2);
  // Several packs: to the one the report is for; a second code joins the list.
  const multi = `name: Mints
packs:
  - size: 200g carton
    barcodes: ["5000000000024"]
  - size: 400g carton
shops:
  - shop: Waitrose
    url: https://www.waitrose.com/big
    size: 400g
last_seen:
`;
  const big = applyEntry(multi, entry({ shop: 'Waitrose', url: 'https://www.waitrose.com/big', price: '9.00', barcode: '5000000000031' }));
  const packs = normaliseChocolate(yaml.load(big.text), 'x').packs;
  assert.deepEqual(packs.map((p) => p.barcodes), [['5000000000024'], ['5000000000031']]);
  const more = applyEntry(multi, entry({ shop: 'Tesco', size: '200g', price: '5.00', barcode: '5000000000048' }));
  assert.deepEqual(normaliseChocolate(yaml.load(more.text), 'x').packs[0].barcodes, ['5000000000024', '5000000000048']);
  // No packs yet: one is made for it. A pack with no size takes the reported size and pieces.
  const none = applyEntry(FILE.replace('packs:\n  - size: 49g bag\n', 'packs: []\n'), entry({ shop: 'Asda', price: '3.00', barcode: '5000000000055' }));
  assert.deepEqual(normaliseChocolate(yaml.load(none.text), 'x').packs, [{ size: '', pieces: null, barcodes: ['5000000000055'] }]);
  const named = applyEntry(FILE.replace('  - size: 49g bag', '  - pieces: 8'), entry({ shop: 'Asda', size: '49g bag', pieces: '8', price: '3.00' }));
  assert.deepEqual(normaliseChocolate(yaml.load(named.text), 'x').packs, [{ size: '49g bag', pieces: 8, barcodes: [] }]);
  const counted = applyEntry(FILE, entry({ shop: 'Asda', size: '49g', pieces: '9', price: '3.00' }));
  assert.equal(normaliseChocolate(yaml.load(counted.text), 'x').packs[0].pieces, 9);
});

test('reads packs, and the old sizes, pieces and barcode', async () => {
  const { normaliseChocolate: n } = await import('./lib.mjs');
  const c = n({ packs: [{ size: '200g', pieces: 11, barcodes: ['5000000000017'] }, { size: '400g', barcodes: '5000000000024, 5000000000031' }], shops: [{ shop: 'A', size: '400g' }, { shop: 'B', size: '200g box' }, { shop: 'C' }] }, 'x');
  assert.deepEqual(c.sizes, ['200g', '400g']);
  assert.equal(c.pieces_per_pack, 11);
  assert.deepEqual(c.barcodes, ['5000000000017', '5000000000024', '5000000000031']);
  assert.deepEqual(c.shops.map((s) => s.pieces), [null, 11, null]);
  const old = n({ sizes: ['49g bag'], pieces_per_pack: 8, barcode: '5000000000017', shops: [{ shop: 'A' }] }, 'y');
  assert.deepEqual(old.packs, [{ size: '49g bag', pieces: 8, barcodes: ['5000000000017'] }]);
  assert.equal(old.shops[0].pieces, 8);
});

test("a shop page's barcode goes on the pack its link sells", async () => {
  const { addLinkBarcode } = await import('./report.mjs');
  const { detectBarcode } = await import('./stock.mjs');
  assert.equal(detectBarcode('<script type="application/ld+json">{"@type":"Product","name":"X","gtin13":"5000000000017"}</script>'), '5000000000017');
  assert.equal(detectBarcode('<meta itemprop="gtin13" content="5000000000024">'), '5000000000024');
  assert.equal(detectBarcode('<p>no data</p>'), '');
  const multi = `name: Mints
packs:
  - size: 200g carton
  - size: 400g carton
shops:
  - shop: Waitrose
    url: https://www.waitrose.com/big
    size: 400g
  - shop: Tesco
    url: https://www.tesco.com/x
last_seen:
`;
  const r = addLinkBarcode(multi, 'https://waitrose.com/big/', '5000000000031');
  assert.deepEqual(normaliseChocolate(yaml.load(r.text), 'x').packs.map((p) => p.barcodes), [[], ['5000000000031']]);
  assert.match(r.change, /for the 400g carton pack/);
  assert.equal(addLinkBarcode(r.text, 'https://www.waitrose.com/big', '5000000000031'), null); // already there
  assert.equal(addLinkBarcode(multi, 'https://www.tesco.com/x', '5000000000048'), null); // which pack isn't known
  assert.equal(addLinkBarcode(multi, 'https://example.com/none', '5000000000048'), null); // no such link
  const one = addLinkBarcode(FILE, 'https://www.asda.com/groceries/product/test/123', '5000000000055');
  assert.deepEqual(normaliseChocolate(yaml.load(one.text), 'x').packs[0].barcodes, ['5000000000055']);
});
