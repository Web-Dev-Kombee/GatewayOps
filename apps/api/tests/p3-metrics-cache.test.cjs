// From the repository root: npm --prefix apps/api run build && node --test apps/api/tests/p3-metrics-cache.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

test('summary isolates date ranges and sees external writes after expiry', async (t) => {
  // Allocate fresh loopback ports and use only containers created by this test.
  const containers = [];
  let db;
  let redis;
  t.after(async () => {
    try {
      if (redis?.isOpen) await redis.quit();
      if (db) await db.destroy();
    } finally {
      if (containers.length) docker('rm', '-fv', ...containers);
    }
  });

  const password = randomUUID();
  const seed = resolve(__dirname, '../../../docker/postgres/init.sql');
  const pg = docker('run', '-d', '-p', '127.0.0.1::5432',
    '-e', 'POSTGRES_PASSWORD=' + password,
    '-v', seed + ':/docker-entrypoint-initdb.d/init.sql:ro', 'postgres:15-alpine');
  containers.push(pg);
  const cache = docker('run', '-d', '-p', '127.0.0.1::6379', 'redis:7-alpine');
  containers.push(cache);

  // The final Postgres server starts listening on TCP after its seed script finishes.
  const deadline = Date.now() + 60_000;
  while (true) {
    try {
      docker('exec', pg, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres');
      break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(300);
    }
  }

  process.env.DATABASE_URL = 'postgresql://postgres:' + password + '@' + docker('port', pg, '5432/tcp') + '/postgres';
  process.env.REDIS_URL = 'redis://' + docker('port', cache, '6379/tcp');
  process.env.JWT_SECRET = randomUUID();
  process.env.NODE_ENV = 'development';
  db = require('../dist/config/database').db;
  redis = require('../dist/config/redis').default;
  await redis.connect();
  const { MetricsService } = require('../dist/services/metrics.service');
  const service = new MetricsService();
  const total = async (...range) => Number((await service.getSummary(...range)).total_requests);

  const baseline = Number((await db('api_logs').count('* as n').first()).n);
  assert.ok(baseline > 0);
  assert.equal(await total(), baseline);
  assert.equal(await total('2000-01-01T00:00:00Z', '2000-01-02T00:00:00Z'), 0);
  assert.equal(await total(), baseline);

  const { id } = await db('services').select('id').first();
  await db('api_logs').insert({
    service_id: id, endpoint: '/cache-test', method: 'GET', status_code: 200, latency_ms: 1,
  });
  assert.equal(await total(), baseline, 'warm cache should still serve its original value');
  await delay(31_000);
  assert.equal(await total(), baseline + 1, 'expired summary should include the inserted row');
});
