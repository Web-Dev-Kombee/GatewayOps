const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

test('rate limit summary uses the exact observation duration', async (t) => {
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

  const { RateLimitsRepository } = require('../dist/repositories/rateLimits.repository');
  const repo = new RateLimitsRepository();
  const start = '2024-06-01T12:00:00Z';

  await db('rate_limit_violations').insert({
    request_count: 1000,
    window_start: start,
    window_end: '2024-06-01T12:01:30Z',
    created_at: start,
  });

  await t.test('90 seconds gives about 666.67 RPM', async () => {
    const result = await repo.getSummary(start, '2024-06-01T12:01:30Z');
    const rpm = result.requests_per_minute;
    assert.ok(Math.abs(rpm - 666.67) < 0.01, `Expected about 666.67, got ${rpm}`);
  });

  await t.test('30 seconds gives 2000 RPM', async () => {
    const result = await repo.getSummary(start, '2024-06-01T12:00:30Z');
    assert.equal(result.requests_per_minute, 2000);
  });

  await t.test('zero seconds gives 0 RPM', async () => {
    const result = await repo.getSummary(start, start);
    assert.equal(result.requests_per_minute, 0);
  });
});
