import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './http-error.js';

const scryptAsync = promisify(scrypt);
const passwordKey = (password, salt) => scryptAsync(password, salt, 64, {
  N: 2 ** 16, r: 8, p: 2, maxmem: 96 * 1024 * 1024
});
const digest = token => createHash('sha256').update(token).digest('hex');
const windowMs = 15 * 60_000;

export function createAuth(db, { now, sessionTtl, authLimit, secure }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE,
      salt TEXT NOT NULL, password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
    CREATE TABLE IF NOT EXISTS auth_attempts (
      key TEXT PRIMARY KEY, started_at INTEGER NOT NULL, count INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_attempts_started ON auth_attempts(started_at);
  `);
  const findUser = db.prepare('SELECT * FROM users WHERE email = ?');
  const addUser = db.prepare('INSERT INTO users (email, salt, password_hash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING RETURNING id, email');
  const findSession = db.prepare(`
    SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE token_hash = ? AND expires_at > ?
  `);
  const addSession = db.prepare('INSERT INTO sessions VALUES (?, ?, ?)');
  const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const clearSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const clearAttempts = db.prepare('DELETE FROM auth_attempts WHERE started_at <= ?');
  const attempt = db.prepare(`
    INSERT INTO auth_attempts VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET count = count + 1 WHERE count < ?
    RETURNING count
  `);
  const dummySalt = randomBytes(16);
  const dummyHash = randomBytes(64);
  const cookieName = secure ? '__Host-egrocer_session' : 'egrocer_session';
  let inFlight = 0;

  async function authenticate({ email, password }, register, ip) {
    email = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof password !== 'string' || password.length > 128 || password.length < (register ? 12 : 1)) {
      throw new HttpError(400, register ? 'Enter an email and a password of 12 to 128 characters.' : 'Enter your email and password.');
    }
    if (inFlight >= 2) throw new HttpError(429, 'Please try again shortly.', { 'retry-after': '2' });
    const time = now();
    clearAttempts.run(time - windowMs);
    const key = (register ? 'register:' : 'login:') + ip;
    if (!attempt.get(key, time, authLimit)) {
      throw new HttpError(429, 'Too many attempts. Try again in a few minutes.', { 'retry-after': '900' });
    }
    inFlight += 1;
    try {
      const user = register ? undefined : findUser.get(email);
      const salt = register ? randomBytes(16) : user ? Buffer.from(user.salt, 'hex') : dummySalt;
      const hash = await passwordKey(password, salt);
      if (register) {
        const created = addUser.get(email, salt.toString('hex'), hash.toString('hex'));
        if (!created) throw new HttpError(409, 'An account already uses this email. Sign in instead.');
        return created;
      }
      const matches = timingSafeEqual(hash, user ? Buffer.from(user.password_hash, 'hex') : dummyHash);
      if (!matches || !user) throw new HttpError(401, 'Email or password is incorrect.');
      return user;
    } finally {
      inFlight -= 1;
    }
  }

  function revoke(token) {
    if (token) deleteSession.run(digest(token));
  }

  function newSession(userId, previous) {
    const token = randomBytes(32).toString('base64url');
    const time = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      clearSessions.run(time);
      revoke(previous);
      addSession.run(digest(token), userId, time + sessionTtl);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return token;
  }

  function tokenFrom(header = '') {
    const value = header.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
    const token = value?.slice(cookieName.length + 1);
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  }

  function cookie(token, maxAge = Math.floor(sessionTtl / 1000)) {
    return cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (secure ? '; Secure' : '');
  }

  return {
    authenticate, newSession, revoke, tokenFrom, cookie,
    currentUser: token => token ? findSession.get(digest(token), now()) : undefined
  };
}
