import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  clearCookie,
  isAuthed,
  pinMatches,
  pinRequired,
  sessionCookie,
  sessionToken,
} from './auth.js';
import {
  clearBatch,
  createOven,
  deleteOven,
  deletePreset,
  getBoard,
  getWarningMinutes,
  getWorkspace,
  historyCsv,
  httpError,
  listHistory,
  moveOven,
  openDatabase,
  savePreset,
  setWarningMinutes,
  startBatch,
  updateOven,
  updatePreset,
} from './db.js';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const SHARED_DIR = path.join(APP_DIR, 'shared');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const PAGES = {
  '/': 'index.html',
  '/board': 'board.html',
  '/ovens': 'ovens.html',
  '/history': 'history.html',
};

function loadEnvFile() {
  const file = path.resolve('.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!key || process.env[key] !== undefined) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

function securityHeaders() {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
  };
}

export function listenHost(options = {}) {
  if (options.host) return options.host;
  const explicit = String(process.env.HOST || '').trim();
  if (explicit) return explicit;
  const lan = String(process.env.LISTEN_LAN || '').trim().toLowerCase();
  if (lan === '1' || lan === 'true' || lan === 'yes') return '0.0.0.0';
  return '127.0.0.1';
}

function lanListening(host) {
  return host === '0.0.0.0' || host === '::';
}

function sendJson(res, status, body, extra = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    ...securityHeaders(),
    ...extra,
  });
  res.end(payload);
}

function sendText(res, status, body, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
    ...securityHeaders(),
  });
  res.end(body);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32_768) throw httpError(413, 'Request is too large');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw httpError(400, 'Expected a JSON object');
    }
    return parsed;
  } catch (error) {
    if (error.status) throw error;
    throw httpError(400, 'Invalid JSON');
  }
}

function assertId(id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw httpError(400, 'Unknown id');
  }
  return id;
}

function boundedInt(value, fallback, min, max, label) {
  if (value == null || value === '') return fallback;
  if (!/^\d+$/.test(value)) throw httpError(400, `${label} must be a whole number`);
  const number = Number(value);
  if (number < min || number > max) throw httpError(400, `${label} must be from ${min} to ${max}`);
  return number;
}

function matchPath(pathname, template) {
  const actual = pathname.split('/').filter(Boolean);
  const expected = template.split('/').filter(Boolean);
  if (actual.length !== expected.length) return null;
  const params = {};
  for (let i = 0; i < expected.length; i += 1) {
    if (expected[i].startsWith(':')) params[expected[i].slice(1)] = decodeURIComponent(actual[i]);
    else if (actual[i] !== expected[i]) return null;
  }
  return params;
}

function isSecure(req) {
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) return String(forwarded).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function stationUrl(req, port, bindHost) {
  if (!lanListening(bindHost)) return `http://127.0.0.1:${port}/`;
  const configured = String(process.env.PUBLIC_BASE_URL || '').trim().replace(/\/$/, '');
  if (configured) {
    let parsed;
    try {
      parsed = new URL(configured);
    } catch {
      throw httpError(500, 'PUBLIC_BASE_URL must be an http(s) URL');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw httpError(500, 'PUBLIC_BASE_URL must be an http(s) URL');
    }
    return `${parsed.origin}/`;
  }
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim() || 'http';
  const host = req.headers.host || `127.0.0.1:${port}`;
  return `${proto}://${host}/`;
}

function safeResolve(root, requestPath) {
  const decoded = decodeURIComponent(requestPath);
  if (decoded.includes('\0')) return null;
  const file = path.resolve(root, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`);
  const base = path.resolve(root);
  if (file !== base && !file.startsWith(`${base}${path.sep}`)) return null;
  return file;
}

function serveFile(res, file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  const cache = ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'Cache-Control': cache,
    'Content-Length': stat.size,
    ...securityHeaders(),
  });
  fs.createReadStream(file).pipe(res);
  return true;
}

function lanAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return addresses;
}

// Demo mode (DEMO_MODE=1) fills an empty database with generic sample data so a public
// demo looks alive. It never runs unless DEMO_MODE is set, and never touches a database
// that already has cures in it.
// Demo-only visit tracking. Nothing about visits is ever sent to the browser or shown
// on a page; visits are written to stdout ([DEMO_VISIT] lines, kept in Render logs)
// and to a local demo_visits table.
const BOT_UA = /bot|crawl|spider|slurp|render|health|uptime|monitor|pingdom|curl|wget|python|go-http|httpclient|java\/|okhttp|axios|node-fetch|headless|preview|facebookexternalhit|embedly|lighthouse/i;

function recordDemoVisit(db, req, pathname) {
  try {
    if (pathname !== '/' && pathname !== '/board') return;
    const ua = String(req.headers['user-agent'] || '');
    if (!ua || BOT_UA.test(ua)) return;
    const visitor = createHash('sha256').update(clientIp(req) + '|' + ua).digest('hex').slice(0, 8);
    db.exec('CREATE TABLE IF NOT EXISTS demo_visits (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, path TEXT NOT NULL, visitor TEXT NOT NULL)');
    db.prepare('INSERT INTO demo_visits (at, path, visitor) VALUES (?, ?, ?)').run(Date.now(), pathname, visitor);
    console.log('[DEMO_VISIT] path=' + pathname + ' visitor=' + visitor);
  } catch (error) {
    console.error('demo visit log failed', error);
  }
}

function demoModeEnabled() {
  const value = String(process.env.DEMO_MODE || '').trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes';
}

function seedDemoData(db, now = Date.now()) {
  const batches = db.prepare('SELECT COUNT(*) AS n FROM batches').get().n;
  if (batches > 0) return;
  const minute = 60 * 1000;
  const wanted = [
    ['Oven 1 - Regular', '120°C'],
    ['Oven 2 - High Temp', '180°C'],
    ['Oven 3 - Regular', '120°C'],
  ];
  const ovens = wanted.map(([name, temp], index) => {
    let row = db.prepare('SELECT * FROM ovens WHERE name = ?').get(name);
    if (!row) {
      db.prepare(
        'INSERT INTO ovens (id, name, temp_label, sort_order, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      ).run(randomUUID(), name, temp, index, now);
      row = db.prepare('SELECT * FROM ovens WHERE name = ?').get(name);
    }
    return row;
  });
  const insert = db.prepare(
    'INSERT INTO batches (id, oven_id, oven_name, temp_label, mp_number, lot_number, initials, duration_ms, started_at, cleared_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const add = (ovenIndex, mp, lot, initials, durationMin, startedAt, clearedAt) => {
    const oven = ovens[ovenIndex];
    insert.run(randomUUID(), oven.id, oven.name, oven.temp_label, mp, lot, initials, durationMin * minute, startedAt, clearedAt);
  };
  db.exec('BEGIN IMMEDIATE');
  try {
    // Active cures: one curing, one finishing soon, one overdue.
    add(0, 'MP-1042', 'LOT-1001', 'AB', 60, now - 25 * minute, null);
    add(1, 'MP-1048', 'LOT-1002', 'CD', 120, now - 112 * minute, null);
    add(2, 'MP-2106', 'LOT-1003', 'AB', 45, now - 52 * minute, null);

    // Finished today.
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const earlierToday = (minutesAgo) => Math.max(todayStart.getTime() + minute, now - minutesAgo * minute);
    let done = earlierToday(30);
    add(0, 'MP-1042', 'LOT-0996', 'CD', 60, done - 60 * minute, done);
    done = earlierToday(95);
    add(1, 'MP-2106', 'LOT-0995', 'EF', 90, done - 96 * minute, done);
    done = earlierToday(160);
    add(2, 'MP-1048', 'LOT-0994', 'AB', 45, done - 38 * minute, done);

    // Finished yesterday (shows on the History tab).
    const yesterday = (hour, min) => {
      const d = new Date(todayStart);
      d.setDate(d.getDate() - 1);
      d.setHours(hour, min, 0, 0);
      return d.getTime();
    };
    done = yesterday(15, 5);
    add(0, 'MP-1048', 'LOT-0990', 'AB', 60, done - 60 * minute, done);
    done = yesterday(13, 20);
    add(1, 'MP-1042', 'LOT-0989', 'EF', 120, done - 123 * minute, done);
    done = yesterday(10, 40);
    add(2, 'MP-2106', 'LOT-0988', 'CD', 45, done - 50 * minute, done);
    done = yesterday(9, 10);
    add(0, 'MP-1042', 'LOT-0987', 'AB', 60, done - 52 * minute, done);
    db.exec('COMMIT');
    console.log('Demo mode: added sample ovens, cures, and log entries.');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export async function startServer(options = {}) {
  loadEnvFile();
  if (options.pin !== undefined) process.env.APP_PIN = options.pin;
  const dataDir = options.dataDir || process.env.DATA_DIR || path.resolve('data');
  const db = openDatabase(dataDir);
  const demoMode = demoModeEnabled();
  if (demoMode) seedDemoData(db);
  const bindHost = listenHost(options);
  const clients = new Set();
  const attempts = new Map();

  function broadcast() {
    const message = `data: ${JSON.stringify({ type: 'update' })}\n\n`;
    for (const client of clients) {
      try {
        client.write(message);
      } catch {
        clients.delete(client);
      }
    }
  }

  function assertAuth(req) {
    if (!isAuthed(req.headers.cookie)) throw httpError(401, 'Enter the shared PIN');
  }

  function guardLogin(req) {
    const ip = clientIp(req);
    const now = Date.now();
    const row = attempts.get(ip);
    if (row && row.reset > now && row.count >= 8) {
      throw httpError(429, 'Too many PIN attempts. Wait a few minutes and try again.');
    }
  }

  function recordFailure(req) {
    const ip = clientIp(req);
    const now = Date.now();
    const row = attempts.get(ip);
    if (!row || row.reset <= now) attempts.set(ip, { count: 1, reset: now + 5 * 60 * 1000 });
    else row.count += 1;
  }

  async function route(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method || 'GET';

    if (demoMode && method === 'GET') recordDemoVisit(db, req, pathname);

    if (method === 'GET' && pathname === '/health') {
      db.prepare('SELECT 1 AS ok').get();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'GET' && pathname === '/api/session') {
      sendJson(res, 200, {
        pinRequired: pinRequired(),
        authenticated: isAuthed(req.headers.cookie),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/login') {
      const body = await readJson(req);
      if (!pinRequired()) {
        sendJson(res, 200, { ok: true, pinRequired: false });
        return;
      }
      guardLogin(req);
      if (!pinMatches(body.pin)) {
        recordFailure(req);
        throw httpError(401, 'Wrong PIN');
      }
      attempts.delete(clientIp(req));
      sendJson(res, 200, { ok: true }, {
        'Set-Cookie': sessionCookie(sessionToken(), { secure: isSecure(req) }),
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/logout') {
      sendJson(res, 200, { ok: true }, {
        'Set-Cookie': clearCookie({ secure: isSecure(req) }),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...securityHeaders(),
      });
      res.write('retry: 3000\n\n');
      res.write(`data: ${JSON.stringify({ type: 'update' })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(ping);
          clients.delete(res);
        }
      }, 20000);
      req.on('close', () => {
        clearInterval(ping);
        clients.delete(res);
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/board') {
      sendJson(res, 200, {
        ...getBoard(db),
        network: lanListening(bindHost) ? 'lan' : 'localhost',
        operatorUrl: stationUrl(req, addressPort(), bindHost),
      });
      return;
    }

    if (pathname.startsWith('/api/')) {
      assertAuth(req);
    }

    if (method === 'GET' && pathname === '/api/workspace') {
      sendJson(res, 200, getWorkspace(db));
      return;
    }

    if (method === 'POST' && pathname === '/api/batches') {
      const batch = startBatch(db, await readJson(req));
      broadcast();
      sendJson(res, 201, batch);
      return;
    }

    let params = matchPath(pathname, '/api/batches/:id/clear');
    if (method === 'POST' && params) {
      const batch = clearBatch(db, assertId(params.id));
      broadcast();
      sendJson(res, 200, batch);
      return;
    }

    if (method === 'GET' && pathname === '/api/history') {
      const day = url.searchParams.get('day') || '';
      sendJson(res, 200, listHistory(db, {
        limit: boundedInt(url.searchParams.get('limit'), 300, 1, 300, 'Limit'),
        offset: boundedInt(url.searchParams.get('offset'), 0, 0, 20000, 'Offset'),
        day: day || null,
        pastOnly: !day && url.searchParams.get('scope') === 'past',
      }));
      return;
    }

    if (method === 'GET' && pathname === '/api/history.csv') {
      const day = url.searchParams.get('day') || '';
      const csv = historyCsv(db, day ? { day } : {});
      const filename = day ? `oven-cure-history-${day}.csv` : 'oven-cure-history.csv';
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        ...securityHeaders(),
      });
      res.end(csv);
      return;
    }

    if (method === 'POST' && pathname === '/api/ovens') {
      const oven = createOven(db, await readJson(req));
      broadcast();
      sendJson(res, 201, oven);
      return;
    }

    params = matchPath(pathname, '/api/ovens/:id');
    if (params && method === 'PATCH') {
      const oven = updateOven(db, assertId(params.id), await readJson(req));
      broadcast();
      sendJson(res, 200, oven);
      return;
    }
    if (params && method === 'DELETE') {
      const result = deleteOven(db, assertId(params.id));
      broadcast();
      sendJson(res, 200, result);
      return;
    }

    params = matchPath(pathname, '/api/ovens/:id/move');
    if (method === 'POST' && params) {
      const body = await readJson(req);
      const ovens = moveOven(db, assertId(params.id), body.direction);
      broadcast();
      sendJson(res, 200, { ovens });
      return;
    }

    if (method === 'POST' && pathname === '/api/presets') {
      const preset = savePreset(db, await readJson(req));
      broadcast();
      sendJson(res, 201, preset);
      return;
    }

    params = matchPath(pathname, '/api/presets/:id');
    if (params && method === 'PATCH') {
      const preset = updatePreset(db, assertId(params.id), await readJson(req));
      broadcast();
      sendJson(res, 200, preset);
      return;
    }
    if (params && method === 'DELETE') {
      const result = deletePreset(db, assertId(params.id));
      broadcast();
      sendJson(res, 200, result);
      return;
    }

    if (method === 'PATCH' && pathname === '/api/settings') {
      const body = await readJson(req);
      const warningMinutes = setWarningMinutes(db, body.warningMinutes);
      broadcast();
      sendJson(res, 200, { warningMinutes });
      return;
    }

    if (pathname.startsWith('/api/')) {
      throw httpError(404, 'Not found');
    }

    if (method !== 'GET' && method !== 'HEAD') {
      throw httpError(405, 'Method not allowed');
    }

    if (PAGES[pathname]) {
      const file = path.join(PUBLIC_DIR, PAGES[pathname]);
      if (serveFile(res, file)) return;
    }

    if (pathname.startsWith('/shared/')) {
      const file = safeResolve(SHARED_DIR, pathname.slice('/shared'.length));
      if (file && serveFile(res, file)) return;
    }

    const file = safeResolve(PUBLIC_DIR, pathname);
    if (file && serveFile(res, file)) return;
    sendText(res, 404, 'Not found\n');
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const status = error.status || 500;
      if (status >= 500) console.error(error);
      sendJson(res, status, {
        error: status >= 500 ? 'Something went wrong' : error.message,
      });
    });
  });

  const port = Number(options.port ?? process.env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('PORT must be a whole number from 0 to 65535');
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, bindHost, resolve);
  });

  const address = server.address();
  function addressPort() {
    return address.port;
  }
  return {
    server,
    port: address.port,
    host: bindHost,
    db,
    dataDir,
    async close() {
      for (const client of clients) {
        try {
          client.end();
        } catch {
          /* already gone */
        }
      }
      clients.clear();
      await new Promise((resolve) => server.close(resolve));
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        /* checkpoint is best-effort on shutdown */
      }
      db.close();
    },
  };
}

function isDirectRun() {
  const arg = process.argv[1];
  if (!arg) return false;
  return import.meta.url === pathToFileURL(path.resolve(arg)).href;
}

if (isDirectRun()) {
  const running = await startServer();
  const { port, host } = running;
  const pidPath = path.join(running.dataDir, 'server.pid');
  fs.writeFileSync(pidPath, `${process.pid}\n`);
  console.log('Oven Cure Board');
  console.log(`  Listening       ${host}:${port}`);
  console.log(`  Station         http://127.0.0.1:${port}/`);
  console.log(`  TV board        http://127.0.0.1:${port}/board`);
  if (lanListening(host)) {
    for (const address of lanAddresses()) {
      console.log(`  LAN station     http://${address}:${port}/`);
      console.log(`  LAN board       http://${address}:${port}/board`);
    }
  } else {
    console.log('  Network         localhost only. No LAN port is open.');
  }
  if (pinRequired()) console.log('  Operator PIN    on (APP_PIN)');
  else console.log('  Operator PIN    off');
  console.log(`  Data            ${running.dataDir}`);

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      fs.unlinkSync(pidPath);
    } catch {
      /* pid file is already gone */
    }
    running.close().then(() => process.exit(0)).catch(() => process.exit(1));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
