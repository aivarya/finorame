import { createServer } from 'http';
import { readFile } from 'fs/promises';
import fs from 'fs';
import { extname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PORT = 3000;

function loadEnv() {
  try {
    const raw = fs.readFileSync(join(__dirname, '.env'), 'utf8');
    const env = {};
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#')) continue;
      const idx = t.indexOf('=');
      if (idx === -1) continue;
      env[t.slice(0, idx).trim()] = t.slice(idx + 1).trim();
    }
    return env;
  } catch (_) {
    return {};
  }
}

const env = loadEnv();

const mimeTypes = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

// Mirrors api/_security.js so local dev behaves the same as production:
// origin allowlist blocks cross-site abuse of these endpoints, and a simple
// in-memory rate limit blocks a script hammering them directly.
const ALLOWED_ORIGINS = ['https://jyorah.com', 'https://www.jyorah.com', 'http://localhost:3000'];

function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (origin) return ALLOWED_ORIGINS.includes(origin);
  const referer = req.headers.referer;
  if (referer) return ALLOWED_ORIGINS.some((o) => referer.startsWith(o));
  return false;
}

const rateBuckets = new Map();

function rateLimit(key, { max = 5, windowMs = 5 * 60 * 1000 } = {}) {
  const now = Date.now();
  const timestamps = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  timestamps.push(now);
  rateBuckets.set(key, timestamps);
  return timestamps.length <= max;
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

const server = createServer(async (req, res) => {
  let urlPath = req.url.split('?')[0];

  // Dynamic env config for the client. Only EmailJS's public key ships here —
  // that key is designed by EmailJS to be client-side. The Airtable token and
  // n8n webhook URL stay server-only and go through the proxy routes below.
  if (urlPath === '/env-config.js') {
    const config = {
      emailjsServiceId: env.EMAILJS_SERVICE_ID || '',
      emailjsTemplateId: env.EMAILJS_TEMPLATE_ID || '',
      emailjsPublicKey: env.EMAILJS_PUBLIC_KEY || '',
    };
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    res.end('window._JYORAH = ' + JSON.stringify(config) + ';');
    return;
  }

  // Local stand-in for the Vercel /api/airtable serverless function: writes
  // the consultation row server-side so the Airtable API token never reaches the client.
  if (urlPath === '/api/airtable' && req.method === 'POST') {
    if (!isAllowedOrigin(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden' }));
      return;
    }
    if (!rateLimit(`airtable:${clientIp(req)}`, { max: 8, windowMs: 5 * 60 * 1000 })) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Too many requests, please try again shortly' }));
      return;
    }
    const token = env.AIRTABLE_API_TOKEN;
    const baseId = env.AIRTABLE_BASE_ID;
    const table = env.AIRTABLE_TABLE_NAME || 'Consultations';
    if (!token || !baseId) {
      console.error('[Jyorah/airtable-proxy] Airtable credentials not set');
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Airtable not configured' }));
      return;
    }
    try {
      const raw = await readBody(req);
      const payload = JSON.parse(raw || '{}');
      const response = await fetch(
        `https://api.airtable.com/v0/${baseId}/${encodeURIComponent(table)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              Timestamp: new Date().toISOString(),
              'Full Name': payload.fullName || '',
              Email: payload.email || '',
              Mobile: payload.mobile || '',
              Service: payload.service || '',
              Message: payload.message || '',
            },
          }),
        }
      );
      const text = await response.text();
      res.writeHead(response.status, { 'Content-Type': 'application/json' });
      res.end(text);
    } catch (err) {
      console.error('[Jyorah/airtable-proxy] Failed to reach Airtable:', err.message);
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Airtable unreachable' }));
    }
    return;
  }

  // Local stand-in for the Vercel /api/n8n serverless function: proxies the
  // consultation payload to the n8n webhook so the URL never reaches the client.
  if (urlPath === '/api/n8n' && req.method === 'POST') {
    if (!isAllowedOrigin(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden' }));
      return;
    }
    if (!rateLimit(`n8n:${clientIp(req)}`, { max: 5, windowMs: 5 * 60 * 1000 })) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Too many requests, please try again shortly' }));
      return;
    }
    const webhookUrl = env.N8N_WEBHOOK_URL;
    if (!webhookUrl) {
      console.error('[Jyorah/n8n-proxy] N8N_WEBHOOK_URL is not set');
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Webhook not configured' }));
      return;
    }
    try {
      const body = await readBody(req);
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      const text = await response.text();
      res.writeHead(response.status, { 'Content-Type': 'application/json' });
      res.end(text);
    } catch (err) {
      console.error('[Jyorah/n8n-proxy] Failed to reach webhook:', err.message);
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Webhook unreachable' }));
    }
    return;
  }

  if (urlPath === '/') urlPath = '/index.html';

  const filePath = join(__dirname, decodeURIComponent(urlPath));

  try {
    const data = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': mimeTypes[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`Jyorah dev server running at http://localhost:${PORT}`);
});
