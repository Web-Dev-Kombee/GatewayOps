import { Client } from 'pg';
import { env } from '../config/env';
import { invalidateMetricsCache } from './metrics.service';

// Raised by the notify_metrics_data_changed() trigger on api_logs, auth_events and
// rate_limit_violations, so writes from any source (API, ingest jobs, psql) are seen.
const CHANNEL = 'metrics_data_changed';
const RECONNECT_DELAY_MS = 5000;

const invalidate = () =>
  invalidateMetricsCache().catch((err) => console.error('Metrics cache invalidation failed:', err));

/**
 * Keeps a dedicated Postgres connection LISTENing for data changes and invalidates the
 * metrics cache on each one. Reconnects on failure; while disconnected the cache TTL
 * still bounds staleness.
 */
export function startMetricsCacheInvalidator(): void {
  void connect();
}

async function connect(): Promise<void> {
  const client = new Client({ connectionString: env.DATABASE_URL });
  let retrying = false;

  const retry = (reason: unknown) => {
    if (retrying) return;
    retrying = true;
    console.error(`Metrics invalidation listener disconnected, retrying in ${RECONNECT_DELAY_MS}ms:`, reason);
    client.end().catch(() => undefined);
    setTimeout(() => void connect(), RECONNECT_DELAY_MS);
  };

  client.on('notification', invalidate);
  client.on('error', retry);
  client.on('end', () => retry('connection ended'));

  try {
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
    // Changes made while we were not listening were missed: start from a clean cache.
    await invalidate();
    console.log('Metrics cache invalidation listener started');
  } catch (err) {
    retry(err);
  }
}
