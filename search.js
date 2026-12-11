import { HttpError } from './http-error.js';
import { products } from './public/model.js';

// Plain product search, from most to least certain:
// 1. Product names (with typos), e.g. "bannana", "potatos", "spuds", or a bare category such as
//    "fruit" or "veg": show exactly those products.
// 2. Words that start a product name, e.g. "carr" or "cherr"; every query word must match.
// Questions about meaning ("something for a pie", "under £1") are for the shopping assistant.

export const productNames = {
  carrots: ['carrot', 'carrots'],
  bananas: ['banana', 'bananas'],
  coconut: ['coconut', 'coconuts'],
  apples: ['apple', 'apples'],
  cherries: ['cherry', 'cherries'],
  tomatoes: ['tomato', 'tomatoes'],
  potatoes: ['potato', 'potatoes', 'spud', 'spuds', 'tatties'],
  beans: ['bean', 'beans']
};

// A query that is just a category word lists the whole category.
export const categories = {
  fruit: ['bananas', 'coconut', 'apples', 'cherries'],
  vegetable: ['carrots', 'potatoes', 'beans']
};
const categoryWords = { fruit: 'fruit', fruits: 'fruit', vegetable: 'vegetable', vegetables: 'vegetable',
  veg: 'vegetable', veggies: 'vegetable', veggie: 'vegetable' };
const categoryOf = id => Object.keys(categories).find(category => categories[category].includes(id));

const words = text => text.toLowerCase().match(/[a-z]+/g) ?? [];
const pounds = pence => '£' + (pence / 100).toFixed(2);

function distance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

// One letter missing, one extra, or two neighbouring letters swapped. A changed letter doesn't count,
// because in a short word it usually spells a different word: "bears" or "jeans" are not "beans".
function slip(word, name) {
  if (Math.abs(word.length - name.length) === 1) {
    const [shorter, longer] = word.length < name.length ? [word, name] : [name, word];
    for (let i = 0; i < longer.length; i++) if (longer.slice(0, i) + longer.slice(i + 1) === shorter) return true;
    return false;
  }
  if (word.length !== name.length) return false;
  const i = [...word].findIndex((letter, index) => letter !== name[index]);
  return i >= 0 && word[i] === name[i + 1] && word[i + 1] === name[i] && word.slice(i + 2) === name.slice(i + 2);
}

// How far a query word is from a product name: 1 for a slip in a 4-7 letter word, up to 2 edits of any
// kind in a word of 8+ letters, and Infinity for no match.
function typoDistance(word, name) {
  if (word.length >= 8) {
    const edits = distance(word, name);
    return edits <= 2 ? edits : Infinity;
  }
  return word.length >= 4 && slip(word, name) ? 1 : Infinity;
}

// A query word names a product exactly, or failing that with a typo; only the closest names match.
// Exact names win, so "potato" never also matches "tomato".
export function namedProducts(query) {
  const category = categoryWords[query.trim().toLowerCase()];
  if (category) return categories[category];
  const queryWords = words(query).filter(word => word.length >= 3);
  const ids = products.map(product => product.id);
  const exact = ids.filter(id => productNames[id].some(name => queryWords.includes(name)));
  if (exact.length) return exact;
  const scored = ids.map(id => [id, Math.min(...productNames[id].flatMap(name =>
    queryWords.map(word => typoDistance(word, name))))]);
  const best = Math.min(...scored.map(([, score]) => score));
  return best === Infinity ? [] : scored.filter(([, score]) => score === best).map(([id]) => id);
}

// Every query word must start a word in the product's name.
export function literalProducts(query) {
  const queryWords = words(query);
  if (!queryWords.length || queryWords.join('').length < 3) return [];
  return products.filter(product => {
    const text = words(product.name);
    return queryWords.every(word => text.some(candidate => candidate.startsWith(word)));
  }).map(product => product.id);
}

export function searchProducts(query) {
  const named = namedProducts(query);
  return named.length ? named : literalProducts(query);
}

export function search(raw) {
  const query = typeof raw === 'string' ? raw.trim().slice(0, 100) : '';
  if (!query) throw new HttpError(400, 'Enter something to search for.');
  return searchProducts(query).map(id => ({ id }));
}

// The assistant's view of the catalogue: optional text, category and price filters (in pounds).
export function findProducts({ text, category, minPrice, maxPrice, sort, limit = 20 } = {}) {
  const matches = typeof text === 'string' && text.trim() ? new Set(searchProducts(text.slice(0, 100))) : null;
  const min = Number.isFinite(minPrice) ? Math.round(minPrice * 100) : -Infinity;
  const max = Number.isFinite(maxPrice) ? Math.round(maxPrice * 100) : Infinity;
  const found = products.filter(product => (!matches || matches.has(product.id)) &&
    (!category || categoryOf(product.id) === category) &&
    product.pricePence >= min && product.pricePence <= max);
  if (sort === 'price_asc') found.sort((a, b) => a.pricePence - b.pricePence);
  if (sort === 'price_desc') found.sort((a, b) => b.pricePence - a.pricePence);
  return found.slice(0, Math.min(Math.max(Math.trunc(limit) || 20, 1), 50)).map(product => ({
    id: product.id, name: product.name,
    ...(categoryOf(product.id) && { category: categoryOf(product.id) }),
    units: product.units, price: pounds(product.pricePence)
  }));
}

export { pounds };
