const { test, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
Object.assign(process.env, { TOKEN: 'test-token', APP_SECRET: 'test-app-secret', ADMIN_SECRET: 'test-admin-secret', VERIFY_TOKEN: 'test-verify', GEMINI_API_KEY: 'test-gemini', PAGE_ID: 'page-1' });
delete process.env.BOOKING_URL;
delete process.env.BASE_URL;

const { app, handleEvent, askGemini, sendMessage, setupMessengerProfile, getMessengerStatus, conversations } = require('../index');
const { BOOKING_URL } = require('../config');
const { buildInfoPage } = require('../infoRoutes');
const { secretMatches, validSignature } = require('../security');
const request = require('./request');
const sent = [];
const aiRequests = [];
let graphFailure = false;
let storedProfile = {};
let tokenPageId = 'page-1';
let dropMenu = false;
let normalizedMenuResponse = false;
let aiFailure = false;
mock.method(global, 'fetch', async (url, options) => {
  if (String(url).includes('graph.facebook.com')) {
    const body = options.body ? JSON.parse(options.body) : null;
    sent.push({ url, options, body });
    if (graphFailure) return Response.json({ error: { code: 190 } }, { status: 400 });
    if (String(url).includes('/me?fields=')) return Response.json({ id: tokenPageId, name: 'Soyol Spa Salon' });
    if (String(url).includes('messenger_profile')) {
      if (options.method === 'POST') {
        if (!dropMenu || !body.persistent_menu) Object.assign(storedProfile, body);
        return Response.json({ result: 'success' });
      }
      const profile = structuredClone(storedProfile);
      if (normalizedMenuResponse && profile.persistent_menu) {
        delete profile.persistent_menu[0].composer_input_disabled;
        profile.persistent_menu[0].call_to_actions[1].url += '/';
      }
      return Response.json({ data: [profile] });
    }
    return Response.json({ message_id: 'sent' });
  }
  if (String(url).includes('generativelanguage.googleapis.com')) {
    aiRequests.push(JSON.parse(options.body));
    return Response.json(aiFailure ? { error: { code: 429 } } : { candidates: [{ content: { parts: [{ thought: true, text: 'internal reasoning' }, { text: 'Сайн байна уу.' }] } }] }, { status: aiFailure ? 429 : 200 });
  }
  return request(app, url, options);
});

const base = 'http://localhost';
after(() => mock.restoreAll());

const event = (mid, text = 'book') => ({ sender: { id: 'customer-1' }, recipient: { id: 'page-1' }, message: { mid, text } });
const signature = (body) => 'sha256=' + createHmac('sha256', process.env.APP_SECRET).update(body).digest('hex');
async function webhook(events, overrides = {}) {
  const body = JSON.stringify({ object: 'page', entry: [{ messaging: events }] });
  return fetch(base + '/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': signature(body), ...overrides }, body });
}

test('all legacy booking addresses redirect to the confirmed BoringWork page', async () => {
  assert.equal(BOOKING_URL, 'https://soyol-spa-salon.boringwork.space');
  for (const path of ['/booking', '/booking.html', '/booking?service=invalid&next=https://evil.test']) {
    const response = await fetch(base + path, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), BOOKING_URL);
  }
});

test('obsolete booking writes cannot create conflicting appointments', async () => {
  for (const path of ['/booking-submit', '/booking-unavailable']) {
    const response = await fetch(base + path, { method: 'POST' });
    assert.equal(response.status, 410);
    assert.equal((await response.json()).bookingUrl, BOOKING_URL);
  }
});

test('webhook challenge requires the configured verification token', async () => {
  const response = await fetch(base + '/webhook?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=123');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '123');
  assert.equal((await fetch(base + '/webhook?hub.mode=subscribe&hub.verify_token=bad')).status, 403);
});

test('unsigned and forged webhooks fail before any processing', async () => {
  const before = sent.length;
  assert.equal((await webhook([event('forged')], { 'x-hub-signature-256': '' })).status, 403);
  assert.equal((await webhook([event('forged')], { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) })).status, 403);
  assert.equal(sent.length, before);
});

test('signed booking intent works without AI and uses BoringWork', async () => {
  const before = aiRequests.length;
  assert.equal((await webhook([event('booking-intent', 'цаг захиалах')])).status, 200);
  assert.match(sent.at(-1).body.message.text, /https:\/\/soyol-spa-salon\.boringwork\.space/);
  assert.equal(aiRequests.length, before);
});

test('replayed and concurrent duplicate events produce one reply', async () => {
  const before = sent.length;
  const repeated = event('duplicate');
  await Promise.all([handleEvent(repeated), handleEvent(repeated)]);
  await handleEvent(repeated);
  assert.equal(sent.length, before + 1);
});

test('echoes, receipts and other pages do not produce replies', async () => {
  const before = sent.length;
  await handleEvent({ ...event('echo'), message: { mid: 'echo', text: 'book', is_echo: true } });
  await handleEvent({ sender: { id: 'ignored-reader' }, read: { watermark: 1 } });
  await handleEvent({ ...event('wrong-page'), recipient: { id: 'other-page' } });
  assert.equal(sent.length, before);
});

test('quick replies open services and menu booking button uses BoringWork', async () => {
  await handleEvent({ ...event('quick'), message: { mid: 'quick', quick_reply: { payload: 'SERVICE' } } });
  assert.equal(sent.at(-1).body.message.attachment.payload.template_type, 'generic');
  await handleEvent({ sender: { id: 'customer-1' }, recipient: { id: 'page-1' }, postback: { mid: 'started', payload: 'GET_STARTED' } });
  assert.equal(sent.at(-1).body.message.attachment.payload.buttons[1].url, BOOKING_URL);
});

test('cancellation directs BoringWork bookings to their private management link', async () => {
  await handleEvent(event('cancel', 'cancel my booking'));
  assert.match(sent.at(-1).body.message.text, /BoringWork/);
  assert.match(sent.at(-1).body.message.text, /и-мэйл/);
});

test('failed Facebook sends throw and webhook delivery can be retried', async () => {
  graphFailure = true;
  assert.equal((await webhook([event('retry')])).status, 500);
  await assert.rejects(sendMessage('customer-1', { text: 'test' }), /Upstream API failed/);
  graphFailure = false;
  assert.equal((await webhook([event('retry')])).status, 200);
});

test('one failed event does not prevent later events from being attempted', async () => {
  graphFailure = true;
  const before = sent.length;
  assert.equal((await webhook([event('batch-1'), event('batch-2')])).status, 500);
  assert.equal(sent.length, before + 2);
  graphFailure = false;
});

test('Gemini failure keeps complete conversation turns and excludes thought text', async () => {
  aiFailure = true;
  assert.equal(await askGemini('ai-customer', 'price?'), null);
  assert.equal(conversations.has('ai-customer'), false);
  aiFailure = false;
  for (let i = 0; i < 8; i++) assert.equal(await askGemini('ai-customer', 'price?'), 'Сайн байна уу.');
  assert.equal(aiRequests.at(-1).contents.length, 9);
  assert.equal(aiRequests.at(-1).contents[0].role, 'user');
  assert.equal(conversations.get('ai-customer').history.length, 10);
});

test('Get Started registers before persistent menu and both are read back from Meta', async () => {
  const before = sent.length;
  const result = await setupMessengerProfile();
  const requests = sent.slice(before);
  assert.deepEqual(requests.map((entry) => entry.options.method || 'GET'), ['GET', 'POST', 'POST', 'GET', 'GET']);
  assert.deepEqual(requests[1].body, { get_started: { payload: 'GET_STARTED' } });
  assert.equal(requests[2].body.persistent_menu[0].call_to_actions[1].url, BOOKING_URL);
  assert.equal(result.getStarted, true);
  assert.equal(result.persistentMenu, true);
  assert.ok(requests.every((entry) => entry.options.method !== 'DELETE' && !entry.url.includes('access_token=')));
});

test('setup rejects tokens for a different Page before changing its settings', async () => {
  tokenPageId = 'wrong-page';
  const before = sent.length;
  await assert.rejects(setupMessengerProfile(), /different Page/);
  assert.equal(sent.length, before + 1);
  tokenPageId = 'page-1';
});

test('setup does not report success when Meta fails to retain the menu', async () => {
  storedProfile = {};
  dropMenu = true;
  await assert.rejects(setupMessengerProfile(), /profile verification failed/);
  dropMenu = false;
  await setupMessengerProfile();
});

test('Meta URL normalization and omitted default composer flag are accepted', async () => {
  normalizedMenuResponse = true;
  const status = await getMessengerStatus();
  assert.equal(status.getStarted, true);
  assert.equal(status.persistentMenu, true);
  normalizedMenuResponse = false;
});

test('existing conversations can open the main menu by typing menu', async () => {
  await handleEvent(event('typed-menu', 'menu'));
  assert.equal(sent.at(-1).body.message.attachment.payload.buttons[1].url, BOOKING_URL);
});

test('admin rejects old hard-coded password and accepts bearer authentication', async () => {
  assert.equal((await fetch(base + '/messenger-status?secret=soyol2024')).status, 401);
  const response = await fetch(base + '/messenger-status', { headers: { Authorization: 'Bearer test-admin-secret' } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(base + '/info-admin')).status, 410);
  assert.equal((await fetch(base + '/setup?secret=test-admin-secret')).status, 404);
});

test('old booking, Sheets administration and broadcast APIs are retired', async () => {
  const before = sent.length;
  for (const path of ['/broadcast', '/stats', '/info-admin-save', '/cancel-booking']) {
    const response = await fetch(base + path, { method: 'POST' });
    assert.equal(response.status, 410);
    assert.equal((await response.json()).bookingUrl, BOOKING_URL);
  }
  assert.equal(sent.length, before);
});

test('salon info works without Sheets and escapes page content', async () => {
  const response = await fetch(base + '/info');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /7059-9999/);
  assert.match(buildInfoPage({ announcement: '<script>alert(1)</script>' }), /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal((html.match(/href="https:\/\/soyol-spa-salon\.boringwork\.space"/g) || []).length, 3);
  assert.ok(!buildInfoPage({ hero_title: '<img src=x onerror=alert(1)>' }).includes('<img src=x'));
});

test('old cancellation page directs customers to BoringWork', async () => {
  const response = await fetch(base + '/cancel?bookingId=old', { redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), BOOKING_URL);
});

test('malformed JSON returns a safe error without a stack trace', async () => {
  const response = await fetch(base + '/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Invalid request body' });
});

test('signature and secret comparisons fail closed', () => {
  assert.equal(secretMatches('', ''), false);
  assert.equal(secretMatches(undefined, 'test'), false);
  assert.equal(validSignature(Buffer.from('{}'), 'sha256=' + 'a'.repeat(64), ''), false);
});

test('oversized request bodies are rejected before processing', async () => {
  const response = await fetch(base + '/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(70000) }) });
  assert.equal(response.status, 413);
});

test('repeated admin attempts are rate limited', async () => {
  let response;
  for (let i = 0; i < 21; i++) response = await fetch(base + '/messenger-status?secret=wrong');
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
});
