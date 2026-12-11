import test from 'node:test';
import assert from 'node:assert/strict';
import { namedProducts, literalProducts, searchProducts, findProducts } from '../search.js';

test('product names, typos, slang and bare categories map to exact products', () => {
  assert.deepEqual(namedProducts('bannana'), ['bananas']);
  assert.deepEqual(namedProducts('potatos'), ['potatoes']);
  assert.deepEqual(namedProducts('spuds'), ['potatoes']);
  assert.deepEqual(namedProducts('potato'), ['potatoes'], 'an exact name beats a near miss such as tomato');
  assert.deepEqual(namedProducts('sweet potato'), ['potatoes']);
  assert.deepEqual(namedProducts('nappies'), [], 'two typos are allowed only in long words');
  assert.deepEqual(namedProducts('pineapple'), [], 'names match whole words only');
  assert.deepEqual(namedProducts('Veg'), ['carrots', 'potatoes', 'beans']);
  assert.deepEqual(namedProducts('fruit'), ['bananas', 'coconut', 'apples', 'cherries']);
});

test('short typos are a missing, extra or swapped letter, not a different word', () => {
  for (const [typo, id] of [['carots', 'carrots'], ['aples', 'apples'], ['cherrys', 'cherries'], ['tomatoe', 'tomatoes'],
    ['bnaana', 'bananas']]) {
    assert.deepEqual(namedProducts(typo), [id], typo);
  }
  for (const word of ['bears', 'jeans', 'means', 'sherry', 'ample']) assert.deepEqual(namedProducts(word), [], word);
  assert.deepEqual(namedProducts('tomatoez'), ['tomatoes'], 'a long typo matches only the closest name');
});

test('partial names match the start of a product name and need every word', () => {
  assert.deepEqual(literalProducts('carr'), ['carrots']);
  assert.deepEqual(literalProducts('cherr'), ['cherries']);
  assert.deepEqual(literalProducts('arrots'), [], 'a match must start at the beginning of the name');
  assert.deepEqual(literalProducts('carr cherr'), [], 'every word must match the same product');
  assert.deepEqual(literalProducts('rabbit'), [], 'products have no descriptions to match');
  assert.deepEqual(literalProducts('something for a pie'), []);
});

test('plain search prefers names, then text, and needs no model', () => {
  assert.deepEqual(searchProducts('bannana'), ['bananas']);
  assert.deepEqual(searchProducts('pota'), ['potatoes']);
  assert.deepEqual(searchProducts('red'), [], 'colours and qualities belong to the assistant');
  assert.deepEqual(searchProducts('pie'), [], 'meaning-based questions belong to the assistant');
});

test('the assistant can filter the catalogue by text, category and price', () => {
  const ids = options => findProducts(options).map(product => product.id);
  assert.deepEqual(ids({ maxPrice: 1 }), ['carrots', 'potatoes']);
  assert.deepEqual(ids({ category: 'fruit', sort: 'price_desc' }), ['coconut', 'cherries', 'apples', 'bananas']);
  assert.deepEqual(ids({ text: 'tomatoes', maxPrice: 1.5 }), []);
  assert.deepEqual(ids({ limit: 2, sort: 'price_asc' }), ['carrots', 'potatoes']);
  const [carrots] = findProducts({ text: 'carrots' });
  assert.deepEqual(carrots, {
    id: 'carrots', name: 'Carrots', category: 'vegetable', units: '1kg', price: '£0.99'
  });
});
