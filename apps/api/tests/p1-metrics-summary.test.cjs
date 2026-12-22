const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

test('summary counts the log rows in the requested range', async (t) => {
  const password = randomUUID();
  const schema = resolve(__dirname, '../../../docker/postgres/01-init-schema.sql');
  const container = docker('run', '-d', '-p', '127.0.0.1::5432',
    '-e', 'POSTGRES_PASSWORD=' + password,
    '-v', schema + ':/docker-entrypoint-initdb.d/schema.sql:ro', 'postgres:15-alpine');
  let db;
  t.after(async () => {
    try {
      if (db) await db.destroy();
    } finally {
      docker('rm', '-fv', container);
    }
  });

  const deadline = Date.now() + 60_000;
  while (true) {
    try {
      docker('exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres');
      break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(300);
    }
  }

  process.env.DATABASE_URL = 'postgresql://postgres:' + password + '@' + docker('port', container, '5432/tcp') + '/postgres';
  process.env.REDIS_URL = 'redis://127.0.0.1:1'; // Required by config; repository uses only PostgreSQL.
  process.env.JWT_SECRET = randomUUID();
  process.env.NODE_ENV = 'development';
  db = require('../dist/config/database').db;
  const { MetricsRepository } = require('../dist/repositories/metrics.repository');
  const repo = new MetricsRepository();
  const [service] = await db('services').insert({ name: 'P1 test', slug: 'p1-test' }).returning('id');
  const log = { service_id: service.id, endpoint: '/test', method: 'GET', status_code: 200, latency_ms: 1 };
  await db('api_logs').insert([
    { ...log, created_at: '2024-06-01T12:00:00Z' },
    { ...log, created_at: '2024-06-02T12:00:00Z' },
  ]);

  for (const [name, range, expected] of [
    ['all time', [], 2],
    ['one matching log', ['2024-06-01T00:00:00Z', '2024-06-02T00:00:00Z'], 1],
    ['empty window', ['2024-07-01T00:00:00Z', '2024-07-02T00:00:00Z'], 0],
  ]) {
    await t.test(name, async () => {
      const summary = await repo.getSummary(...range);
      assert.equal(String(summary.total_requests), String(expected));
    });
  }
});
