import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, sessionCookie } from './fixture.js';

const address = {
  title: 'Dr', firstname: 'Alice', surname: "O'Connor", line1: '2B Market Street',
  line2: 'Flat 4', city: 'Coventry', postcode: 'cv11aa'
};
// The address as the server saves it: postcode tidied and the country added.
const savedAddress = { ...address, postcode: 'CV1 1AA', country: 'United Kingdom' };

test('the catalogue retains the eight products and serves the supplied images', async t => {
  const { request, register } = await fixture(t);
  const cookie = sessionCookie(await register());
  const products = await (await request('/api/products', { cookie })).json();
  assert.deepEqual(products.map(product => product.id),
    ['carrots', 'bananas', 'coconut', 'apples', 'cherries', 'tomatoes', 'potatoes', 'beans']);
  for (const product of products) {
    assert.equal(Number.isInteger(product.pricePence), true);
    if (product.image) assert.equal((await request('/img/' + product.image)).status, 200);
  }
});

test('basket quantities are validated, priced on the server, persisted and isolated', async t => {
  const { request, register, restart } = await fixture(t);
  const alice = sessionCookie(await register());
  const bob = sessionCookie(await register({ email: 'bob@example.com', password: 'another long password' }));
  const change = (id, quantity) => request('/api/basket/' + id, {
    method: 'PUT', body: { quantity, pricePence: 1 }, cookie: alice
  });
  assert.equal((await change('unknown', 2)).status, 404);
  for (const quantity of [-1, 0.5, 100, '2']) {
    assert.equal((await change('carrots', quantity)).status, 400);
  }
  const added = await change('carrots', 2);
  assert.equal(added.status, 200);
  assert.equal((await added.json()).totalPence, 198);
  assert.equal((await change('bananas', 3)).status, 200);
  await restart();
  const getBasket = async cookie => (await request('/api/basket', { cookie })).json();
  const basket = await getBasket(alice);
  assert.equal(basket.totalPence, 585);
  assert.equal(basket.count, 5);
  assert.equal((await getBasket(bob)).count, 0);
  assert.equal((await (await change('carrots', 0)).json()).count, 3);
  const clear = await request('/api/basket', { method: 'DELETE', body: {}, cookie: alice });
  assert.equal((await clear.json()).count, 0);
});

test('checkout atomically creates one private invoice and clears the basket', async t => {
  const { request, register, restart } = await fixture(t);
  const alice = sessionCookie(await register());
  const bob = sessionCookie(await register({ email: 'bob@example.com', password: 'another long password' }));
  const requestId = randomUUID();
  const checkout = (body = { address, requestId }) => request('/api/orders', {
    method: 'POST', body, cookie: alice
  });
  assert.equal((await checkout()).status, 409);
  assert.equal((await request('/api/basket/tomatoes', { method: 'PUT', body: { quantity: 3 }, cookie: alice })).status, 200);
  assert.equal((await checkout({ address: {}, requestId })).status, 400);
  assert.equal((await checkout({ address, requestId, cardnumber: '4242424242424242' })).status, 400);
  const responses = await Promise.all([checkout(), checkout()]);
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 201]);
  const [first, second] = await Promise.all(responses.map(response => response.json()));
  assert.equal(first.id, second.id);
  assert.equal(first.totalPence, 597);
  assert.equal(first.lines[0].quantity, 3);
  assert.deepEqual(first.address, savedAddress);
  assert.equal((await (await request('/api/basket', { cookie: alice })).json()).count, 0);
  await restart();
  assert.equal((await (await checkout()).json()).id, first.id);
  const invoice = '/api/orders/' + first.id;
  assert.deepEqual(await (await request(invoice, { cookie: alice })).json(), first);
  assert.equal((await request(invoice, { cookie: bob })).status, 404);
  assert.equal((await request(invoice)).status, 401);
  const list = await (await request('/api/orders', { cookie: alice })).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, first.id);
  assert.deepEqual(await (await request('/api/orders', { cookie: bob })).json(), []);
});

test('checkout names the address field that needs fixing', async t => {
  const { request, register } = await fixture(t);
  const cookie = sessionCookie(await register());
  await request('/api/basket/apples', { method: 'PUT', body: { quantity: 1 }, cookie });
  const checkout = async changes => {
    const response = await request('/api/orders', {
      method: 'POST', body: { address: { ...address, ...changes }, requestId: randomUUID() }, cookie
    });
    return { status: response.status, body: await response.json() };
  };
  assert.deepEqual(await checkout({ firstname: '   ' }),
    { status: 400, body: { error: 'Enter your first name.', field: 'firstname' } });
  assert.deepEqual(await checkout({ line1: undefined }),
    { status: 400, body: { error: 'Enter the first line of your address.', field: 'line1' } });
  assert.deepEqual(await checkout({ city: 'x'.repeat(81) }),
    { status: 400, body: { error: 'Town or city must be 80 characters or fewer.', field: 'city' } });
  assert.deepEqual(await checkout({ title: 'Lord' }),
    { status: 400, body: { error: 'Choose a title from the list.', field: 'title' } });
  for (const postcode of ['hello', '12345', 'CV1', 'CV1 1AAA', '75008']) {
    assert.deepEqual(await checkout({ postcode }),
      { status: 400, body: { error: 'Enter a full UK postcode, such as SW1A 1AA.', field: 'postcode' } }, postcode);
  }
  // Only UK addresses are taken, so the old house number, street and country fields are refused.
  for (const changes of [{ country: 'France' }, { number: '2B' }, { street: 'Market Street' }]) {
    assert.equal((await checkout(changes)).status, 400);
  }
  for (const [postcode, saved] of [['sw1a 1aa', 'SW1A 1AA'], ['M1  1AE', 'M1 1AE'], ['b338th', 'B33 8TH'], ['EC1A1BB', 'EC1A 1BB']]) {
    await request('/api/basket/apples', { method: 'PUT', body: { quantity: 1 }, cookie });
    const placed = await checkout({ postcode, title: undefined, line2: undefined });
    assert.equal(placed.status, 201, postcode);
    assert.equal(placed.body.address.postcode, saved);
    assert.equal(placed.body.address.title, '');
    assert.equal(placed.body.address.line2, '');
  }
});

test('another user cannot access an invoice and receives the same error as a missing invoice', async t => {
  const { request, register } = await fixture(t);
  const alice = sessionCookie(await register());
  const bob = sessionCookie(await register({ email: 'bob@example.com', password: 'another long password' }));
  const added = await request('/api/basket/carrots', {
    method: 'PUT', body: { quantity: 2 }, cookie: alice
  });
  assert.equal(added.status, 200);
  const checkout = await request('/api/orders', {
    method: 'POST', body: { address, requestId: randomUUID() }, cookie: alice
  });
  assert.equal(checkout.status, 201);
  const order = await checkout.json();
  const invoice = '/api/orders/' + order.id;

  const owner = await request(invoice, { cookie: alice });
  assert.equal(owner.status, 200);
  assert.deepEqual(await owner.json(), order);

  const forbidden = await request(invoice, { cookie: bob });
  const missing = await request('/api/orders/' + randomUUID(), { cookie: bob });
  assert.equal(forbidden.status, 404);
  assert.equal(missing.status, 404);
  assert.deepEqual(await forbidden.json(), { error: 'Invoice not found or you don’t have access to it.' });
  assert.deepEqual(await missing.json(), { error: 'Invoice not found or you don’t have access to it.' });

  const guest = await request(invoice);
  assert.equal(guest.status, 401);
  assert.deepEqual(await guest.json(), { error: 'Please sign in.' });
});

test('the app serves all four protected screens and their local scripts', async t => {
  const { request, register } = await fixture(t);
  const cookie = sessionCookie(await register());
  for (const page of ['shop', 'basket', 'order', 'invoice']) {
    const response = await request('/' + page + '.html', { cookie });
    assert.equal(response.status, 200);
    assert.match(await response.text(), new RegExp('data-page="' + page + '"'));
  }
  for (const asset of ['model.js', 'app.js', 'chat.js', 'styles.css', 'img/egrocer-logo.png']) {
    assert.equal((await request('/' + asset)).status, 200);
  }
});

test('search matches names, typos, categories and words without a model', async t => {
  const { request, register } = await fixture(t);
  assert.equal((await request('/api/search?q=carrots')).status, 401);
  const cookie = sessionCookie(await register());
  assert.equal((await request('/api/search?q=%20', { cookie })).status, 400);

  const search = async q => (await (await request('/api/search?q=' + encodeURIComponent(q), { cookie })).json())
    .results.map(result => result.id);
  assert.deepEqual(await search('bannana'), ['bananas']);
  assert.deepEqual(await search('veg'), ['carrots', 'potatoes', 'beans']);
  assert.deepEqual(await search('Carr '), ['carrots']);
  assert.deepEqual(await search('rabbits'), [], 'products have no descriptions to match');
  assert.deepEqual(await search('something for a pie'), [], 'questions about meaning go to the assistant');
});
