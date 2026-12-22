const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

test('log queries stay cheap as data grows', async (t) => {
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
  const { LogsRepository } = require('../dist/repositories/logs.repository');
  const repo = new LogsRepository();

  await db('services').insert([1, 2, 3, 4, 5].map((n) => ({ name: 'Service ' + n, slug: 'service-' + n })));
  await db.raw(`
    INSERT INTO api_logs (service_id, endpoint, method, status_code, latency_ms, created_at)
    SELECT s.id, '/p7', 'GET', CASE WHEN i % 10 = 0 THEN 500 ELSE 200 END, 1,
      TIMESTAMPTZ '2024-06-01' + i * INTERVAL '1 second'
    FROM generate_series(1, 4000) AS i CROSS JOIN services s`);
  await db.raw('VACUUM ANALYZE api_logs');

  await t.test('query count does not depend on page size', async () => {
    let queries = 0;
    const count = () => { queries += 1; };
    db.on('query', count);
    const measure = async (limit) => {
      queries = 0;
      const result = await repo.findAll({ page: 1, limit });
      return { queries, logs: result.data ?? result.logs };
    };
    const small = await measure(1);
    const large = await measure(100);
    db.removeListener('query', count);
    assert.equal(large.logs.length, 100);
    assert.equal(large.queries, small.queries);
  });

  await t.test('each log keeps its own service name', async () => {
    const names = new Map((await db('services')).map((s) => [s.id, s.name]));
    const result = await repo.findAll({ page: 1, limit: 100 });
    for (const log of result.data ?? result.logs) {
      assert.equal(log.service_name, names.get(log.service_id));
    }
  });

  await t.test('service and status filters use the composite index', async () => {
    const { id } = await db('services').first('id');
    const plan = await db.raw(
      'EXPLAIN SELECT COUNT(*) FROM api_logs WHERE service_id = ? AND status_code = ?', [id, 500]);
    assert.match(JSON.stringify(plan.rows), /idx_api_logs_service_status_created/);
  });
});
