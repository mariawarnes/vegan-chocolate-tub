import test from 'node:test';
import assert from 'node:assert/strict';
import { allergenKey, allergenList, barcodeList, offRecord, mergeAllergens } from './allergens.mjs';
import { normaliseChocolate } from './lib.mjs';

test('reads allergen names typed in the editor', () => {
  assert.equal(allergenKey('Soy'), 'soya');
  assert.equal(allergenKey('Tree nuts'), 'nuts');
  assert.equal(allergenKey('dairy'), 'milk');
  assert.equal(allergenKey('chocolate'), '');
  assert.equal(allergenList(undefined), null);
  assert.equal(allergenList([]), null, 'nothing picked means not entered');
  assert.deepEqual(allergenList(['None']), [], 'None means checked, there are none');
  assert.deepEqual(allergenList(['Tree nuts', 'Milk', 'None']), ['milk', 'nuts'], 'kept in the usual order; None ignored next to others');
  assert.deepEqual(allergenList('soya, peanuts'), ['peanuts', 'soya']);
});

test('reads barcodes: digits only, 8 to 14 of them, several allowed', () => {
  assert.deepEqual(barcodeList('5014491000017'), ['5014491000017']);
  assert.deepEqual(barcodeList(5014491000017), ['5014491000017']);
  assert.deepEqual(barcodeList('5014491000017, 50144910 12'), ['5014491000017', '50144910']);
  assert.deepEqual(barcodeList(null), []);
});

test('keeps the 14 allergens from an Open Food Facts product', () => {
  const r = offRecord('123', {
    product_name: 'Bittermints', ingredients_text: 'sugar, cocoa mass, soya lecithin',
    allergens_tags: ['en:soybeans'], traces_tags: ['en:nuts', 'en:soybeans', 'en:milk', 'fr:mleko'],
  }, '2026-12-03T00:00:00Z');
  assert.deepEqual(r.contains, ['soya']);
  assert.deepEqual(r.may_contain, ['milk', 'nuts'], 'a trace it already contains is left out; unknown tags ignored');
  assert.equal(r.has_info, true);
  assert.equal(offRecord('9', null).found, false);
  assert.equal(offRecord('9', { product_name: 'x' }).has_info, false, 'no ingredients or allergens: nothing to go on');
});

test('combines Open Food Facts with what was typed: typed lists replace theirs', () => {
  const recs = {
    11111111: offRecord('11111111', { ingredients_text: 'x', allergens_tags: ['en:milk'], traces_tags: ['en:nuts'] }),
    22222222: offRecord('22222222', { product_name: 'no data' }),
  };
  const c = (raw) => normaliseChocolate(raw, 'x');
  const off = mergeAllergens(c({ barcode: '11111111' }), recs);
  assert.deepEqual([off.contains_known, off.contains, off.may_contain, off.contains_from], [true, ['milk'], ['nuts'], 'Open Food Facts']);
  const fixed = mergeAllergens(c({ barcode: '11111111', allergens: ['None'] }), recs);
  assert.deepEqual([fixed.contains, fixed.may_contain, fixed.contains_from, fixed.may_contain_from], [[], ['nuts'], 'entered by hand', 'Open Food Facts']);
  assert.equal(mergeAllergens(c({ barcode: '22222222' }), recs).contains_known, false, 'on Open Food Facts but no allergen data');
  assert.equal(mergeAllergens(c({}), recs).contains_known, false);
  const hand = mergeAllergens(c({ may_contain: ['Milk', 'Tree nuts'] }), recs);
  assert.deepEqual([hand.contains_known, hand.may_contain_known, hand.may_contain], [false, true, ['milk', 'nuts']], 'only May contain typed: Contains is still unknown');
});
