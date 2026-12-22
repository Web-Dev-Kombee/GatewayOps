const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

test('both summaries count both failed-login event names', async (t) => {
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
  const { AuthRepository } = require('../dist/repositories/auth.repository');
  const { MetricsRepository } = require('../dist/repositories/metrics.repository');
  await db('auth_events').insert([
    { event_type: 'login_failure' },
    { event_type: 'failed_login' },
    { event_type: 'login_success' },
  ]);

  await t.test('authentication statistics count two failed logins', async () => {
    const stats = await new AuthRepository().getStats();
    assert.equal(Number(stats.failed_logins), 2);
  });

  await t.test('dashboard summary counts two authentication failures', async () => {
    const summary = await new MetricsRepository().getSummary();
    assert.equal(Number(summary.auth_failures), 2);
  });
});
