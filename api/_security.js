// Shared guard for the two proxy routes (api/airtable.js, api/n8n.js).
// Two independent layers:
//   1. Origin allowlist — blocks a hidden form on another site from posting
//      straight to these endpoints using the URLs found in view-source.
//   2. In-memory rate limit per IP — blocks a script hammering the real
//      site's own endpoints directly. Resets on cold start, so it's a
//      speed bump against casual abuse, not a guarantee against a
//      determined attacker; origin checking is the stronger of the two.

const ALLOWED_ORIGINS = [
  'https://jyorah.com',
  'https://www.jyorah.com',
  'http://localhost:3000',
];

export function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (origin) return ALLOWED_ORIGINS.includes(origin);

  // Some same-origin requests omit Origin; fall back to Referer.
  const referer = req.headers.referer;
  if (referer) return ALLOWED_ORIGINS.some((o) => referer.startsWith(o));

  // Neither header present — not a normal browser fetch call, reject.
  return false;
}

const buckets = new Map(); // key -> array of request timestamps (ms)

export function rateLimit(key, { max = 5, windowMs = 5 * 60 * 1000 } = {}) {
  const now = Date.now();
  const timestamps = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  timestamps.push(now);
  buckets.set(key, timestamps);
  return timestamps.length <= max;
}

export function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}
