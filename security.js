const { createHmac, timingSafeEqual } = require('node:crypto');

function secretMatches(actual, expected) {
  if (typeof actual !== 'string' || !expected) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function validSignature(body, signature, appSecret) {
  if (!appSecret || !Buffer.isBuffer(body) || !/^sha256=[a-f0-9]{64}$/.test(signature || '')) return false;
  return secretMatches(signature, 'sha256=' + createHmac('sha256', appSecret).update(body).digest('hex'));
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function rateLimit({ limit = 20, windowMs = 60000 } = {}) {
  const clients = new Map();
  return (req, res, next) => {
    const now = Date.now();
    for (const [key, item] of clients) if (item.until <= now) clients.delete(key);
    const key = req.ip;
    if (!clients.has(key)) {
      if (clients.size >= 10000) return res.sendStatus(429);
      clients.set(key, { count: 0, until: now + windowMs });
    }
    const item = clients.get(key);
    if (++item.count > limit) {
      res.set('Retry-After', String(Math.ceil((item.until - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests' });
    }
    next();
  };
}

module.exports = { secretMatches, validSignature, escapeHtml, rateLimit };
