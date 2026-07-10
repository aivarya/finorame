import { isAllowedOrigin, rateLimit, clientIp } from './_security.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!isAllowedOrigin(req)) {
    console.warn('[Jyorah/airtable-proxy] Rejected request from disallowed origin:', req.headers.origin || req.headers.referer);
    return res.status(403).json({ error: 'Forbidden' });
  }

  if (!rateLimit(`airtable:${clientIp(req)}`, { max: 8, windowMs: 5 * 60 * 1000 })) {
    return res.status(429).json({ error: 'Too many requests, please try again shortly' });
  }

  const token = process.env.AIRTABLE_API_TOKEN;
  const baseId = process.env.AIRTABLE_BASE_ID;
  const table = process.env.AIRTABLE_TABLE_NAME || 'Consultations';

  if (!token || !baseId) {
    console.error('[Jyorah/airtable-proxy] Airtable credentials not set');
    return res.status(503).json({ error: 'Airtable not configured' });
  }

  try {
    const payload = req.body || {};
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
            Message: payload.message || ''
          }
        })
      }
    );

    const text = await response.text();
    return res.status(response.status).send(text);
  } catch (err) {
    console.error('[Jyorah/airtable-proxy] Failed to reach Airtable:', err.message);
    return res.status(502).json({ error: 'Airtable unreachable' });
  }
}
