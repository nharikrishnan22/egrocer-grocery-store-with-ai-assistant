import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { once } from 'node:events';
import { createApp } from '../server.js';

export const credentials = {
  email: 'alice@example.com',
  password: 'correct horse battery staple'
};

export async function fixture(t, options = {}) {
  const dir = await mkdtemp(fileURLToPath(new URL('../.egrocer-test-', import.meta.url)));
  const databasePath = join(dir, 'test.sqlite');
  let server;
  let origin;
  async function stop() {
    if (!server) return;
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    server = undefined;
  }
  async function start() {
    server = createApp({ databasePath, ...options });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  await start();
  async function request(path, { method = 'GET', body, cookie, headers } = {}) {
    return fetch(origin + path, {
      method,
      redirect: 'manual',
      headers: {
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...(cookie && { cookie }),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  }
  async function register(details = credentials) {
    return request('/api/register', { method: 'POST', body: details });
  }
  async function restart() {
    await stop();
    await start();
  }
  return { request, register, restart, databasePath };
}

export function sessionCookie(response) {
  return response.headers.get('set-cookie').split(';', 1)[0];
}
