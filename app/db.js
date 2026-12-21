import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function cleanText(value, { max, label, required = false }) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
  if (required && !text) throw httpError(400, `${label} is required`);
  if (text.length > max) throw httpError(400, `${label} must be ${max} characters or fewer`);
  return text;
}

function identifier(value, { max, label, required = false }) {
  const text = cleanText(value, { max, label, required });
  if (!text) return '';
  const pattern = new RegExp(`^[A-Za-z0-9][A-Za-z0-9 _./#-]{0,${max - 1}}$`);
  if (!pattern.test(text)) {
    throw httpError(400, `${label} can use letters, numbers, spaces, and - _ . / #`);
  }
  return text;
}

function temperatureLabel(value) {
  const text = cleanText(value, { max: 40, label: 'Temperature label' });
  if (!text) return '';
  if (!/^[\p{L}\p{N} °℃℉.+-]{1,40}$/u.test(text)) {
    throw httpError(400, 'Temperature label can use letters, numbers, °C, and °F');
  }
  return text;
}

function initialsOf(value) {
  const text = cleanText(value, { max: 8, label: 'Initials' }).toUpperCase();
  if (!text) return '';
  if (!/^[A-Z0-9][A-Z0-9.\-]{0,7}$/.test(text)) {
    throw httpError(400, 'Initials should be 1–8 letters or numbers');
  }
  return text;
}

function coerceInt(value, label) {
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) value = Number(value.trim());
  if (!Number.isInteger(value)) throw httpError(400, `${label} must be a whole number`);
  return value;
}

export function parseDuration(body) {
  const hours = coerceInt(body?.hours, 'Hours');
  const minutes = coerceInt(body?.minutes, 'Minutes');
  if (hours < 0 || hours > 72) throw httpError(400, 'Hours must be from 0 to 72');
  if (minutes < 0 || minutes > 59) throw httpError(400, 'Minutes must be from 0 to 59');
  const total = hours * 60 + minutes;
  if (total < 1) throw httpError(400, 'Cure time must be at least 1 minute');
  return total * 60 * 1000;
}

function formatOverdue(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function logStatus(clearedAt, endsAt) {
  if (clearedAt == null) return { status: '', statusLabel: '' };
  if (clearedAt < endsAt) return { status: 'early', statusLabel: 'Removed early' };
  const overdueMs = clearedAt - endsAt;
  if (overdueMs < 1000) return { status: 'ontime', statusLabel: 'Done on time' };
  return { status: 'late', statusLabel: `Done late +${formatOverdue(overdueMs)} overdue` };
}

function mapBatch(row) {
  const endsAt = row.started_at + row.duration_ms;
  const clearedAt = row.cleared_at ?? null;
  const status = logStatus(clearedAt, endsAt);
  return {
    id: row.id,
    ovenId: row.oven_id,
    ovenName: row.oven_name,
    tempLabel: row.temp_label,
    mpNumber: row.mp_number,
    lotNumber: row.lot_number,
    initials: row.initials,
    durationMs: row.duration_ms,
    startedAt: row.started_at,
    endsAt,
    clearedAt,
    overdueMs: clearedAt ? Math.max(0, clearedAt - endsAt) : 0,
    status: status.status,
    statusLabel: status.statusLabel,
  };
}

function mapOven(row, partCount) {
  const count = Number(partCount) || 0;
  return {
    id: row.id,
    name: row.name,
    tempLabel: row.temp_label,
    sortOrder: row.sort_order,
    enabled: Boolean(row.enabled),
    partCount: count,
    busy: count > 0,
  };
}

function mapPreset(row) {
  return {
    id: row.id,
    mpNumber: row.mp_number,
    durationMs: row.duration_ms,
    updatedAt: row.updated_at,
  };
}

function activeCount(db, ovenId) {
  return db.prepare(
    'SELECT COUNT(*) AS n FROM batches WHERE oven_id = ? AND cleared_at IS NULL',
  ).get(ovenId).n;
}

export function getWarningMinutes(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'warning_minutes'").get();
  const minutes = row ? Number(row.value) : 10;
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 180) return 10;
  return minutes;
}

export function setWarningMinutes(db, value) {
  const minutes = coerceInt(value, 'Warning minutes');
  if (minutes < 1 || minutes > 180) {
    throw httpError(400, 'Warning window must be from 1 to 180 minutes');
  }
  db.prepare(
    `INSERT INTO settings (key, value) VALUES ('warning_minutes', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(String(minutes));
  return minutes;
}

function seed(db) {
  const seeded = db.prepare("SELECT value FROM settings WHERE key = 'seeded'").get();
  if (seeded) return;
  const ovens = db.prepare('SELECT COUNT(*) AS n FROM ovens').get().n;
  const batches = db.prepare('SELECT COUNT(*) AS n FROM batches').get().n;
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (ovens === 0 && batches === 0) {
      const insert = db.prepare(
        'INSERT INTO ovens (id, name, temp_label, sort_order, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      );
      const examples = [
        ['Oven 1 - Regular', '120°C'],
        ['Oven 2 - High Temp', '180°C'],
        ['Oven 3 - Regular', '120°C'],
      ];
      examples.forEach(([name, temp], index) => {
        insert.run(randomUUID(), name, temp, index, now);
      });
    }
    db.prepare(
      `INSERT INTO settings (key, value) VALUES ('warning_minutes', '10')
       ON CONFLICT(key) DO NOTHING`,
    ).run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('seeded', '1')").run();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'cure.sqlite'));
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 4000');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS ovens (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      temp_label TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      oven_id TEXT,
      oven_name TEXT NOT NULL,
      temp_label TEXT NOT NULL DEFAULT '',
      mp_number TEXT NOT NULL,
      lot_number TEXT NOT NULL DEFAULT '',
      initials TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL,
      started_at INTEGER NOT NULL,
      cleared_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS presets (
      id TEXT PRIMARY KEY,
      mp_number TEXT NOT NULL COLLATE NOCASE UNIQUE,
      duration_ms INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_batches_open ON batches (oven_id) WHERE cleared_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_batches_history ON batches (cleared_at);
  `);
  seed(db);
  return db;
}

const ACTIVE_SQL = `
  SELECT
    b.id,
    b.oven_id,
    COALESCE(o.name, b.oven_name) AS oven_name,
    COALESCE(o.temp_label, b.temp_label) AS temp_label,
    b.mp_number,
    b.lot_number,
    b.initials,
    b.duration_ms,
    b.started_at,
    b.cleared_at
  FROM batches b
  LEFT JOIN ovens o ON o.id = b.oven_id
  WHERE b.cleared_at IS NULL
  ORDER BY COALESCE(o.sort_order, 9999), b.started_at
`;

export function getBoard(db, now = Date.now()) {
  const ovens = db.prepare(
    'SELECT * FROM ovens WHERE enabled = 1 ORDER BY sort_order, name',
  ).all();
  const active = db.prepare(ACTIVE_SQL).all();
  const byOven = new Map();
  for (const row of active) {
    const batch = mapBatch(row);
    const list = byOven.get(row.oven_id) || [];
    list.push(batch);
    byOven.set(row.oven_id, list);
  }
  return {
    serverNow: now,
    warningMinutes: getWarningMinutes(db),
    ovens: ovens.map((oven) => ({
      id: oven.id,
      name: oven.name,
      tempLabel: oven.temp_label,
      batches: (byOven.get(oven.id) || []).sort((a, b) => a.endsAt - b.endsAt),
    })),
  };
}

export function getWorkspace(db, now = Date.now()) {
  const ovens = db.prepare('SELECT * FROM ovens ORDER BY sort_order, name').all();
  const activeRows = db.prepare(ACTIVE_SQL).all();
  const counts = new Map();
  for (const row of activeRows) counts.set(row.oven_id, (counts.get(row.oven_id) || 0) + 1);
  const presets = db.prepare(
    'SELECT * FROM presets ORDER BY updated_at DESC, mp_number COLLATE NOCASE',
  ).all();
  return {
    serverNow: now,
    warningMinutes: getWarningMinutes(db),
    ovens: ovens.map((oven) => mapOven(oven, counts.get(oven.id) || 0)),
    active: activeRows.map(mapBatch),
    presets: presets.map(mapPreset),
    log: listTodayLog(db, now),
  };
}

export function startBatch(db, body, now = Date.now()) {
  const ovenId = String(body?.ovenId || '');
  const oven = db.prepare('SELECT * FROM ovens WHERE id = ?').get(ovenId);
  if (!oven) throw httpError(404, 'Choose an oven');
  if (!oven.enabled) throw httpError(409, 'That oven is disabled');
  const mpNumber = identifier(body.mpNumber, { max: 40, label: 'MP number', required: true });
  const lotNumber = identifier(body.lotNumber, { max: 40, label: 'Lot / WO' });
  const initials = initialsOf(body.initials);
  const durationMs = parseDuration(body);
  const id = randomUUID();
  db.prepare(
    `INSERT INTO batches (
      id, oven_id, oven_name, temp_label, mp_number, lot_number, initials, duration_ms, started_at, cleared_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(id, oven.id, oven.name, oven.temp_label, mpNumber, lotNumber, initials, durationMs, now);
  db.prepare('UPDATE presets SET updated_at = ? WHERE mp_number = ? COLLATE NOCASE').run(now, mpNumber);
  return mapBatch(db.prepare('SELECT * FROM batches WHERE id = ?').get(id));
}

export function clearBatch(db, id, now = Date.now()) {
  const existing = db.prepare('SELECT * FROM batches WHERE id = ?').get(id);
  if (!existing || existing.cleared_at) throw httpError(404, 'That batch is not on the board');
  db.prepare('UPDATE batches SET cleared_at = ? WHERE id = ? AND cleared_at IS NULL').run(now, id);
  return mapBatch(db.prepare('SELECT * FROM batches WHERE id = ?').get(id));
}

function temperatureFromCelsius(value) {
  if (typeof value === 'string' && value.trim() === '') return '';
  const celsius = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isFinite(celsius) || celsius < 0 || celsius > 500) {
    throw httpError(400, 'Temperature must be from 0 to 500°C');
  }
  const rounded = Math.round(celsius);
  const fahrenheit = Math.round((celsius * 9) / 5 + 32);
  return `${rounded}°C / ${fahrenheit}°F`;
}

function ovenPosition(body) {
  if (body?.ovenNumber === undefined || body?.ovenNumber === null || body?.ovenNumber === '') return null;
  const number = coerceInt(body.ovenNumber, 'Oven number');
  if (number < 1 || number > 99) throw httpError(400, 'Oven number must be from 1 to 99');
  return number;
}

function placeOven(db, id, oneBased) {
  const ids = db.prepare('SELECT id FROM ovens ORDER BY sort_order, name').all().map((row) => row.id);
  const order = ids.filter((ovenId) => ovenId !== id);
  const index = oneBased == null ? order.length : Math.max(0, Math.min(order.length, oneBased - 1));
  order.splice(index, 0, id);
  const update = db.prepare('UPDATE ovens SET sort_order = ? WHERE id = ?');
  db.exec('BEGIN IMMEDIATE');
  try {
    order.forEach((ovenId, sortOrder) => update.run(sortOrder, ovenId));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function createOven(db, body, now = Date.now()) {
  const name = identifier(body?.name, { max: 60, label: 'Oven name', required: true });
  const tempLabel = body?.temperatureC !== undefined && body?.temperatureC !== ''
    ? temperatureFromCelsius(body.temperatureC)
    : temperatureLabel(body?.tempLabel);
  const duplicate = db.prepare('SELECT id FROM ovens WHERE name = ? COLLATE NOCASE').get(name);
  if (duplicate) throw httpError(409, 'An oven with that name already exists');
  const id = randomUUID();
  db.prepare(
    'INSERT INTO ovens (id, name, temp_label, sort_order, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)',
  ).run(id, name, tempLabel, 9999, now);
  placeOven(db, id, ovenPosition(body));
  return mapOven(db.prepare('SELECT * FROM ovens WHERE id = ?').get(id), false);
}

export function updateOven(db, id, body) {
  const oven = db.prepare('SELECT * FROM ovens WHERE id = ?').get(id);
  if (!oven) throw httpError(404, 'Oven not found');
  const name = body.name === undefined
    ? oven.name
    : identifier(body.name, { max: 60, label: 'Oven name', required: true });
  const tempLabel = body.tempLabel === undefined ? oven.temp_label : temperatureLabel(body.tempLabel);
  let enabled = oven.enabled;
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') throw httpError(400, 'Enabled must be true or false');
    enabled = body.enabled ? 1 : 0;
    if (!enabled && activeCount(db, id) > 0) {
      throw httpError(409, 'Acknowledge the parts in this oven before disabling it');
    }
  }
  const duplicate = db.prepare('SELECT id FROM ovens WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, id);
  if (duplicate) throw httpError(409, 'An oven with that name already exists');
  db.prepare('UPDATE ovens SET name = ?, temp_label = ?, enabled = ? WHERE id = ?').run(name, tempLabel, enabled, id);
  return mapOven(db.prepare('SELECT * FROM ovens WHERE id = ?').get(id), activeCount(db, id));
}

export function moveOven(db, id, direction) {
  if (direction !== 'up' && direction !== 'down') throw httpError(400, 'Direction must be up or down');
  const ovens = db.prepare('SELECT id FROM ovens ORDER BY sort_order, name').all();
  const index = ovens.findIndex((oven) => oven.id === id);
  if (index < 0) throw httpError(404, 'Oven not found');
  const swapWith = direction === 'up' ? index - 1 : index + 1;
  if (swapWith >= 0 && swapWith < ovens.length) {
    const order = ovens.map((oven) => oven.id);
    const [moved] = order.splice(index, 1);
    order.splice(swapWith, 0, moved);
    const update = db.prepare('UPDATE ovens SET sort_order = ? WHERE id = ?');
    db.exec('BEGIN IMMEDIATE');
    try {
      order.forEach((ovenId, sortOrder) => update.run(sortOrder, ovenId));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return getWorkspace(db).ovens;
}

export function deleteOven(db, id) {
  const oven = db.prepare('SELECT id FROM ovens WHERE id = ?').get(id);
  if (!oven) throw httpError(404, 'Oven not found');
  if (activeCount(db, id) > 0) {
    throw httpError(409, 'Acknowledge the parts in this oven before deleting it');
  }
  db.prepare('DELETE FROM ovens WHERE id = ?').run(id);
  const remaining = db.prepare('SELECT id FROM ovens ORDER BY sort_order, name').all();
  const update = db.prepare('UPDATE ovens SET sort_order = ? WHERE id = ?');
  remaining.forEach((row, index) => update.run(index, row.id));
  return { ok: true };
}

function presetFrom(body) {
  return {
    mpNumber: identifier(body?.mpNumber, { max: 40, label: 'MP number', required: true }),
    durationMs: parseDuration(body),
  };
}

export function savePreset(db, body, now = Date.now()) {
  const { mpNumber, durationMs } = presetFrom(body);
  const existing = db.prepare('SELECT id FROM presets WHERE mp_number = ? COLLATE NOCASE').get(mpNumber);
  if (existing) {
    db.prepare('UPDATE presets SET mp_number = ?, duration_ms = ?, updated_at = ? WHERE id = ?').run(
      mpNumber,
      durationMs,
      now,
      existing.id,
    );
    return mapPreset(db.prepare('SELECT * FROM presets WHERE id = ?').get(existing.id));
  }
  const id = randomUUID();
  db.prepare('INSERT INTO presets (id, mp_number, duration_ms, updated_at) VALUES (?, ?, ?, ?)').run(
    id,
    mpNumber,
    durationMs,
    now,
  );
  return mapPreset(db.prepare('SELECT * FROM presets WHERE id = ?').get(id));
}

export function updatePreset(db, id, body, now = Date.now()) {
  const current = db.prepare('SELECT id FROM presets WHERE id = ?').get(id);
  if (!current) throw httpError(404, 'Preset not found');
  const { mpNumber, durationMs } = presetFrom(body);
  const clash = db.prepare('SELECT id FROM presets WHERE mp_number = ? COLLATE NOCASE AND id <> ?').get(mpNumber, id);
  if (clash) throw httpError(409, 'A preset for that MP already exists');
  db.prepare('UPDATE presets SET mp_number = ?, duration_ms = ?, updated_at = ? WHERE id = ?').run(
    mpNumber,
    durationMs,
    now,
    id,
  );
  return mapPreset(db.prepare('SELECT * FROM presets WHERE id = ?').get(id));
}

export function deletePreset(db, id) {
  const result = db.prepare('DELETE FROM presets WHERE id = ?').run(id);
  if (!result.changes) throw httpError(404, 'Preset not found');
  return { ok: true };
}

function startOfLocalDay(now) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return start.getTime();
}

function localDayBounds(day) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
  if (!match) throw httpError(400, 'Pick a date like 2026-12-16');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const start = new Date(year, month - 1, date);
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== date) {
    throw httpError(400, 'Pick a real date');
  }
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.getTime(), end: end.getTime() };
}

export function listTodayLog(db, now = Date.now(), limit = 50) {
  const rows = db.prepare(
    `SELECT * FROM batches
     WHERE cleared_at IS NOT NULL AND cleared_at >= ?
     ORDER BY cleared_at DESC
     LIMIT ?`,
  ).all(startOfLocalDay(now), limit);
  return rows.map(mapBatch);
}

export function listHistory(db, options = {}) {
  const limit = Number.isInteger(options.limit) ? options.limit : 300;
  const offset = Number.isInteger(options.offset) ? options.offset : 0;
  const where = ['cleared_at IS NOT NULL'];
  const params = [];
  if (options.day) {
    const bounds = localDayBounds(options.day);
    where.push('cleared_at >= ? AND cleared_at < ?');
    params.push(bounds.start, bounds.end);
  } else if (options.pastOnly) {
    where.push('cleared_at < ?');
    params.push(startOfLocalDay(options.now || Date.now()));
  }
  const clause = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) AS n FROM batches WHERE ${clause}`).get(...params).n;
  const rows = db.prepare(
    `SELECT * FROM batches WHERE ${clause} ORDER BY cleared_at DESC LIMIT ? OFFSET ?`,
  ).all(...params, limit, offset);
  return { total, limit, offset, entries: rows.map(mapBatch) };
}

function csvField(value) {
  const text = String(value ?? '');
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function historyCsv(db, options = {}) {
  const where = ['cleared_at IS NOT NULL'];
  const params = [];
  if (options.day) {
    const bounds = localDayBounds(options.day);
    where.push('cleared_at >= ? AND cleared_at < ?');
    params.push(bounds.start, bounds.end);
  }
  const rows = db.prepare(
    `SELECT * FROM batches WHERE ${where.join(' AND ')} ORDER BY cleared_at DESC LIMIT 20000`,
  ).all(...params);
  const header = [
    'cleared_at_utc',
    'oven_name',
    'temp_label',
    'mp_number',
    'lot_number',
    'initials',
    'started_at_utc',
    'duration_minutes',
    'expected_done_utc',
    'overdue_seconds',
    'status',
  ];
  const lines = [header.join(',')];
  for (const row of rows) {
    const batch = mapBatch(row);
    lines.push(
      [
        new Date(batch.clearedAt).toISOString(),
        batch.ovenName,
        batch.tempLabel,
        batch.mpNumber,
        batch.lotNumber,
        batch.initials,
        new Date(batch.startedAt).toISOString(),
        Math.round(batch.durationMs / 60000),
        new Date(batch.endsAt).toISOString(),
        Math.round(batch.overdueMs / 1000),
        batch.statusLabel,
      ].map(csvField).join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}
