import { createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE_NAME = 'ocb_session';

export function configuredPin() {
  return String(process.env.APP_PIN || '').trim();
}

export function pinRequired() {
  return configuredPin().length > 0;
}

export function sessionToken() {
  return createHmac('sha256', configuredPin()).update('oven-cure-board-v1').digest('base64url');
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    const raw = part.slice(index + 1).trim();
    try {
      out[key] = decodeURIComponent(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

export function isAuthed(cookieHeader) {
  if (!pinRequired()) return true;
  const got = parseCookies(cookieHeader)[COOKIE_NAME] || '';
  const expected = sessionToken();
  const actual = Buffer.from(got);
  const want = Buffer.from(expected);
  if (actual.length !== want.length) return false;
  return timingSafeEqual(actual, want);
}

export function pinMatches(input) {
  const expected = Buffer.from(configuredPin());
  const got = Buffer.from(String(input ?? ''));
  if (expected.length === 0 || got.length !== expected.length) return false;
  return timingSafeEqual(got, expected);
}

function cookieParts(value, { secure, maxAge }) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(value)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function sessionCookie(token, options) {
  return cookieParts(token, { ...options, maxAge: 60 * 60 * 24 * 365 });
}

export function clearCookie(options) {
  return cookieParts('', { ...options, maxAge: 0 });
}
