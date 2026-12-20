import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { test } from 'node:test';

test('Graph rejection recovers through the scheduler, then a repeat order delivers the same usable key', async t => {
  const require = createRequire(new URL('../service/package.json', import.meta.url));
  const { OAuth2Client } = require('google-auth-library');
  const audience = 'https://scheduler.example.test';
  const email = 'buyer@example.test';
  const principal = 'scheduler@example.test';
  const secret = randomUUID();
  const mappings = readFileSync(new URL('../shopify-plan-mappings.json', import.meta.url), 'utf8');
  Object.assign(process.env, {
    LOCAL_IN_MEMORY_LICENSES: 'true', MIGRATION_WRITE_MODE: 'active',
    SHOPIFY_WEBHOOK_SECRETS: secret, SHOPIFY_STORE_DOMAIN: 'test.myshopify.com',
    SHOPIFY_PLAN_MAPPINGS: mappings, AUTOMNIA_DOWNLOAD_BASE_URL: 'https://example.test',
    AUTOMNIA_BILLING_RETRY_AUDIENCE: audience, AUTOMNIA_BILLING_RETRY_SERVICE_ACCOUNT_EMAIL: principal,
    AUTOMNIA_TEST_EMAIL_DELIVERY: '', EMAIL_PROVIDER: 'microsoft_graph',
    EMAIL_MAILBOX: 'support@example.test', EMAIL_SENDER: 'licenses@example.test',
    MICROSOFT_GRAPH_MAIL_CREDENTIALS: JSON.stringify({ tenantId: 'fake', clientId: 'fake', clientSecret: 'fake' }),
  });
  t.mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => ({
    getPayload: () => ({ aud: audience, email_verified: true, email: principal }),
  }));
  let server;
  const listen = http.Server.prototype.listen;
  t.mock.method(http.Server.prototype, 'listen', function () {
    server = this;
    return listen.call(this, 0, '127.0.0.1');
  });
  const request = globalThis.fetch;
  const messages = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://login.microsoftonline.com/fake/oauth2/v2.0/token') {
      return Response.json({ access_token: 'fake' });
    }
    assert.equal(url, 'https://graph.microsoft.com/v1.0/users/support%40example.test/sendMail');
    messages.push(Buffer.from(options.body, 'base64').toString());
    return messages.length === 1 ? Response.json({}, { status: 503 }) : new Response(null, { status: 202 });
  });
  await import('../service/server.js');
  t.after(() => server.close());
  if (!server.listening) await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (path, body, headers = {}) => request(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const plan = JSON.parse(mappings).find(p => p.skus.includes('AUTO-REFILL-1M'));
  const buy = id => {
    const payload = {
      id, name: '#' + id, email, financial_status: 'paid', total_price: '100.00',
      line_items: [{ sku: plan.skus[0], product_id: plan.productIds[0], variant_id: plan.variantIds[0], price: '100.00', quantity: 1 }],
    };
    return post('/shopify/webhooks/orders-paid', payload, {
      'x-shopify-topic': 'orders/paid', 'x-shopify-shop-domain': 'test.myshopify.com', 'x-shopify-webhook-id': randomUUID(),
      'x-shopify-hmac-sha256': createHmac('sha256', secret).update(JSON.stringify(payload)).digest('base64'),
    });
  };
  const hook = (body, topic, path = 'orders-paid', domain = 'test.myshopify.com') => request(base + '/shopify/webhooks/' + path, {
    method: 'POST', body, headers: {
      'content-type': 'application/json', 'x-shopify-shop-domain': domain, 'x-shopify-webhook-id': randomUUID(),
      'x-shopify-topic': topic, 'x-shopify-hmac-sha256': createHmac('sha256', secret).update(body).digest('base64'),
    },
  });
  assert.equal((await hook('{}', 'orders/cancelled')).status, 400);
  assert.equal((await hook('{', 'orders/paid')).status, 400);
  assert.equal((await hook('[]', 'orders/paid')).status, 400);
  assert.equal((await hook('{}', 'orders/paid', 'constructor')).status, 404);
  assert.equal((await hook('{}', 'orders/paid', 'orders-paid', 'test.myshopify.com/path')).status, 401);
  assert.equal((await buy('101')).status, 503);
  const now = Date.now();
  let elapsed = 30_000;
  t.mock.method(Date, 'now', () => now + elapsed);
  const sweep = () => post('/admin/email-delivery/sweep', {}, { Authorization: 'Bearer fake' });
  assert.equal((await post('/admin/email-delivery/sweep', {})).status,401);
  assert.deepEqual(await (await sweep()).json(), {ok:true,emailRetries:{attempted:0,sent:0},trialReminders:{attempted:0,sent:0}});
  elapsed = 120_000;
  assert.deepEqual((await (await sweep()).json()).emailRetries, { attempted: 1, sent: 1 });
  assert.equal((await (await sweep()).json()).emailRetries.attempted, 0);
  assert.equal((await (await post('/admin/shopify/billing-retries', {}, { Authorization: 'Bearer fake' })).json()).emailRetries.attempted, 0);
  const key = messages[1].match(/Your Automnia license key: (\S+)/)?.[1];
  assert.ok(key);
  const password = randomUUID();
  assert.equal((await post('/api/account/setup', { email, licenseKey: key, password })).status, 200);
  assert.equal((await buy('102')).status, 200);
  assert.equal((await buy('101')).status, 200);
  const refund = id => hook(JSON.stringify({ order_id: id, email }), 'refunds/create', 'refunds-create').then(response => response.json());
  assert.equal((await refund('unknown')).action, 'ignored');
  assert.equal((await refund('102')).action, 'payment_state_updated');
  assert.equal(messages.length, 3);
  for (const mime of messages) {
    assert.ok(mime.includes('From: Automnia AI Nexus <licenses@example.test>'));
    assert.ok(mime.includes('To: ' + email));
    assert.ok(mime.includes('Purchase email: ' + email));
    assert.ok(mime.includes(key));
    assert.ok(mime.includes('https://example.test/download?o=101&t='));
    assert.ok(mime.includes('Google sign-in is optional'));
  }
  const login = await (await post('/api/account/login', { email, password })).json();
  assert.equal(login.creditBalance, 2 * plan.initialTokens / 1000, 'two mapped grants, with no extra credits for the retry');
  assert.equal(login.licenseKey, key);
});
