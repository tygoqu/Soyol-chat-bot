const { test } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['ADMIN_SECRET', 'APP_SECRET', 'VERIFY_TOKEN', 'SMTP_HOST']) delete process.env[key];
const { app } = require('../index');
const request = require('./request');
const fetch = (url, options) => request(app, url, options);
test('missing credentials disable protected operations and public info has no old system dependency', async () => {
  const base = 'http://localhost';
  assert.equal((await fetch(base + '/messenger-status')).status, 401);
  assert.equal((await fetch(base + '/info-admin')).status, 410);
  assert.equal((await fetch(base + '/webhook?hub.mode=subscribe&hub.verify_token=')).status, 403);
  const webhook = await fetch(base + '/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(webhook.status, 503);
  const info = await fetch(base + '/info');
  assert.equal(info.status, 200);
  assert.match(await info.text(), /7059-9999/);
});
