const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const jwt = require('jsonwebtoken');

// Set test configuration before importing the app.
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/test';
process.env.REDIS_URL = 'redis://127.0.0.1:1';

const { createApp } = require('../dist/app');
const { MetricsService } = require('../dist/services/metrics.service');

test('only admins can read detailed metrics', async (t) => {
  // Use the real route and middleware. Replace the database-backed service.
  const metrics = t.mock.method(
    MetricsService.prototype,
    'getDetailedMetrics',
    async () => ({ total_requests_2xx: 12 }),
  );

  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const url = `http://127.0.0.1:${server.address().port}/api/v1/metrics/admin/detailed`;

  function testToken(role) {
    return jwt.sign({ id: 'test-user', role }, process.env.JWT_SECRET, {
      algorithm: 'HS256',
      expiresIn: '1m',
    });
  }

  const cases = [
    { name: 'missing credentials', token: null, status: 401 },
    { name: 'invalid credentials', token: 'invalid-token', status: 401 },
    { name: 'viewer', token: testToken('viewer'), status: 403 },
    { name: 'admin', token: testToken('admin'), status: 200 },
  ];

  for (const { name, token, status } of cases) {
    await t.test(name, async () => {
      const callsBefore = metrics.mock.callCount();
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const response = await fetch(url, { headers });

      assert.equal(response.status, status);
      assert.equal(metrics.mock.callCount() - callsBefore, status === 200 ? 1 : 0);
    });
  }
});