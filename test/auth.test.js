import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { fixture, credentials, sessionCookie } from './fixture.js';

test('guests are redirected to login and private APIs require a session', async t => {
  const { request } = await fixture(t);
  for (const path of ['/shop.html', '/basket.html', '/order.html', '/invoice.html']) {
    const page = await request(path);
    assert.equal(page.status, 303);
    assert.equal(page.headers.get('location'), '/login.html');
  }
  assert.equal((await request('/api/me')).status, 401);
  const login = await request('/login.html');
  assert.equal(login.status, 200);
  assert.match(await login.text(), /type="password"/);
});

test('registration validates credentials and stores a salted password hash', async t => {
  const { register, request, databasePath } = await fixture(t);
  assert.equal((await register({ email: 'bad', password: 'short' })).status, 400);
  const response = await register({ ...credentials, email: ' ALICE@example.com ' });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { email: credentials.email });
  assert.equal((await register(credentials)).status, 409);
  const other = await register({ ...credentials, email: 'bob@example.com' });
  assert.equal(other.status, 201);

  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /Max-Age=/);
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const users = db.prepare('SELECT salt, password_hash FROM users ORDER BY id').all();
    assert.notEqual(users[0].salt, users[1].salt);
    assert.notEqual(users[0].password_hash, users[1].password_hash);
    assert.equal(JSON.stringify(users).includes(credentials.password), false);
    const session = db.prepare('SELECT token_hash FROM sessions ORDER BY rowid LIMIT 1').get();
    assert.notEqual(session.token_hash, sessionCookie(response).split('=')[1]);
  } finally {
    db.close();
  }
  const profile = await request('/api/me', { cookie: sessionCookie(response) });
  assert.deepEqual(await profile.json(), { email: credentials.email });
  assert.equal(profile.headers.get('cache-control'), 'no-store');
});

test('login rejects bad credentials and logout revokes the session', async t => {
  const { register, request, restart } = await fixture(t);
  const original = sessionCookie(await register());
  const login = (body, cookie) => request('/api/login', { method: 'POST', body, cookie });
  const wrong = await login({ ...credentials, password: 'incorrect' });
  const missing = await login({ ...credentials, email: 'nobody@example.com' });
  assert.equal(wrong.status, 401);
  assert.equal(missing.status, 401);
  assert.deepEqual(await wrong.json(), await missing.json());
  const response = await login(credentials, original);
  assert.equal(response.status, 200);
  const cookie = sessionCookie(response);
  assert.notEqual(cookie, original);
  assert.equal((await request('/api/me', { cookie: original })).status, 401);
  await restart();
  assert.equal((await request('/api/me', { cookie })).status, 200);
  const logout = await request('/api/logout', { method: 'POST', body: {}, cookie });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await request('/api/me', { cookie })).status, 401);
});

test('cross-origin writes are rejected and HTTPS mode sets Secure cookies', async t => {
  const { register, request } = await fixture(t, { publicOrigin: 'https://egrocer.example' });
  const foreign = await request('/api/register', {
    method: 'POST', body: credentials, headers: { origin: 'https://evil.example' }
  });
  assert.equal(foreign.status, 403);
  const response = await register();
  assert.equal(response.status, 201);
  assert.match(response.headers.get('set-cookie'), /; Secure/);
});

test('expired sessions fail and repeated login attempts are throttled', async t => {
  let now = Date.now();
  const { register, request } = await fixture(t, { now: () => now, sessionTtl: 1000, authLimit: 2 });
  const cookie = sessionCookie(await register());
  now += 2000;
  assert.equal((await request('/api/me', { cookie })).status, 401);
  const login = () => request('/api/login', {
    method: 'POST', body: { ...credentials, password: 'wrong' }
  });
  assert.equal((await login()).status, 401);
  assert.equal((await login()).status, 401);
  const limited = await login();
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  now += 15 * 60_000;
  assert.equal((await login()).status, 401);
});
