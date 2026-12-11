import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import { HttpError } from './http-error.js';
import { createShop } from './shop.js';
import { search } from './search.js';
import { createChat } from './chat.js';
import { createOpenAIChat } from './llm/openai.js';

const publicDir = new URL('./public/', import.meta.url);
const privatePages = new Set(['/shop.html', '/basket.html', '/order.html', '/invoice.html']);
const contentTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  jpg: 'image/jpeg',
  png: 'image/png'
};

function json(res, status, value, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(value));
}

async function readJson(req, origin) {
  if ((req.headers.origin && req.headers.origin !== origin) ||
      req.headers['sec-fetch-site'] === 'cross-site') {
    throw new HttpError(403, 'Requests must come from this app.');
  }
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'Use application/json.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 8192) {
      req.resume();
      throw new HttpError(413, 'Request is too large.', { connection: 'close' });
    }
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // Report the same error for malformed JSON and invalid root types.
  }
  throw new HttpError(400, 'Send a JSON object.');
}

export function createApp({
  databasePath,
  publicOrigin,
  now = Date.now,
  sessionTtl = 7 * 24 * 60 * 60_000,
  authLimit = 12,
  llm
}) {
  if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  const origin = publicOrigin ? new URL(publicOrigin).origin : null;
  const auth = createAuth(db, { now, sessionTtl, authLimit, secure: origin?.startsWith('https:') });

  const shop = createShop(db, now);
  const chat = createChat(db, { llm, basket: shop.basket, now });
  const chatState = userId => ({ available: chat.available, messages: chat.history(userId) });

  const server = createServer({ requestTimeout: 30_000 }, async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      const method = req.method;
      const token = auth.tokenFrom(req.headers.cookie);

      if (path.startsWith('/api/')) {
        if (method === 'POST' && ['/api/register', '/api/login', '/api/logout'].includes(path)) {
          const body = await readJson(req, origin ?? 'http://' + req.headers.host);
          if (path === '/api/logout') {
            auth.revoke(token);
            res.writeHead(204, { 'set-cookie': auth.cookie('', 0) }).end();
            return;
          }
          const register = path === '/api/register';
          const user = await auth.authenticate(body, register, req.socket.remoteAddress);
          const session = auth.newSession(user.id, token);
          json(res, register ? 201 : 200, { email: user.email }, { 'set-cookie': auth.cookie(session) });
          return;
        }
        const user = auth.currentUser(token);
        if (!user) throw new HttpError(401, 'Please sign in.');
        if (method === 'GET') {
          if (path === '/api/me') return json(res, 200, { email: user.email });
          if (path === '/api/products') return json(res, 200, shop.products);
          if (path === '/api/search') return json(res, 200, { results: search(url.searchParams.get('q')) });
          if (path === '/api/chat') return json(res, 200, chatState(user.id));
          if (path === '/api/basket') return json(res, 200, shop.basket(user.id));
          if (path === '/api/orders') return json(res, 200, shop.listOrders(user.id));
          if (path.startsWith('/api/orders/')) return json(res, 200, shop.getOrder(user.id, path.slice(12)));
        }
        if (method === 'PUT' && path.startsWith('/api/basket/')) {
          const { quantity } = await readJson(req, origin ?? 'http://' + req.headers.host);
          if (!auth.currentUser(token)) throw new HttpError(401, 'Please sign in.');
          return json(res, 200, shop.changeQuantity(user.id, path.slice(12), quantity));
        }
        if (method === 'DELETE' && path === '/api/basket') {
          await readJson(req, origin ?? 'http://' + req.headers.host);
          if (!auth.currentUser(token)) throw new HttpError(401, 'Please sign in.');
          return json(res, 200, shop.clearBasket(user.id));
        }
        if (method === 'POST' && path === '/api/orders') {
          const body = await readJson(req, origin ?? 'http://' + req.headers.host);
          if (!auth.currentUser(token)) throw new HttpError(401, 'Please sign in.');
          const { order, created } = shop.checkout(user.id, body);
          return json(res, created ? 201 : 200, order);
        }
        if (method === 'POST' && path === '/api/chat') {
          const body = await readJson(req, origin ?? 'http://' + req.headers.host);
          if (!auth.currentUser(token)) throw new HttpError(401, 'Please sign in.');
          return json(res, 200, await chat.send(user.id, body));
        }
        if (method === 'DELETE' && path === '/api/chat') {
          await readJson(req, origin ?? 'http://' + req.headers.host);
          if (!auth.currentUser(token)) throw new HttpError(401, 'Please sign in.');
          chat.clear(user.id);
          return json(res, 200, chatState(user.id));
        }
      } else if (method === 'GET' || method === 'HEAD') {
        const isEntry = path === '/' || path === '/login.html';
        if (isEntry || privatePages.has(path)) {
          const user = auth.currentUser(token);
          const location = isEntry && user ? '/shop.html' : privatePages.has(path) && !user ? '/login.html' : null;
          if (location) {
            res.writeHead(303, { location }).end();
            return;
          }
          await sendFile(res, method, isEntry ? '/login.html' : path);
          return;
        }
        if (/^\/(?:[a-z-]+\.(?:js|css)|img\/[a-z-]+\.(?:jpg|png))$/.test(path)) {
          await sendFile(res, method, path);
          return;
        }
      }
      throw new HttpError(404, 'Page not found.');
    } catch (error) {
      if (!(error instanceof HttpError)) console.error(error);
      json(res, error.status ?? 500, error.status ? { error: error.message, ...error.details } : { error: 'Something went wrong.' }, error.headers);
    }
  });
  server.on('close', () => db.close());
  return server;
}

async function sendFile(res, method, path) {
  let data;
  try {
    data = await readFile(new URL(path.slice(1), publicDir));
  } catch (error) {
    if (error.code === 'ENOENT') throw new HttpError(404, 'Page not found.');
    throw error;
  }
  res.writeHead(200, { 'content-type': contentTypes[path.split('.').at(-1)], 'content-length': data.length });
  res.end(method === 'HEAD' ? undefined : data);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Settings can go in a .env file next to this one. Anything already set in the terminal wins.
  // The tests import createApp without running this block, so they never read .env.
  try {
    process.loadEnvFile(fileURLToPath(new URL('.env', import.meta.url)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const host = process.env.HOST ?? '127.0.0.1';
  const port = Number(process.env.PORT ?? 3001);
  // The shopping assistant is optional: without an API key the shop runs with search only.
  const model = process.env.OPENAI_MODEL || 'gpt-5.4-mini';
  const llm = process.env.OPENAI_API_KEY ? createOpenAIChat({
    apiKey: process.env.OPENAI_API_KEY, model, reasoningEffort: process.env.OPENAI_REASONING_EFFORT || undefined
  }) : undefined;
  const server = createApp({
    databasePath: process.env.DATABASE_PATH ?? resolve('data/egrocer.sqlite'),
    publicOrigin: process.env.PUBLIC_ORIGIN,
    llm
  });
  server.listen(port, host, () => {
    console.log('eGrocer is listening at http://' + host + ':' + server.address().port);
    console.log(llm ? 'Shopping assistant: ' + model : 'Shopping assistant off: add OPENAI_API_KEY to .env to turn it on.');
  });
}
