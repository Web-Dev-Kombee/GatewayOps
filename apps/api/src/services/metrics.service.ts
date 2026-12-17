import redis from '../config/redis';
import { MetricsRepository } from '../repositories/metrics.repository';
import { MetricsSummary, TimeSeriesDataPoint, ServiceDistribution, DetailedMetrics } from '../dto/metrics.dto';

const metricsRepo = new MetricsRepository();
// Safety net only: entries are normally invalidated as soon as the data changes.
const SUMMARY_CACHE_TTL_SECONDS = 30;
const CACHE_VERSION_KEY = 'metrics:version';

/**
 * Invalidate every cached metrics entry by bumping the version embedded in the keys.
 * Old entries are never read again and expire through their TTL. A version bump
 * (rather than deleting keys) also defeats the race where a request that read the
 * old data writes its result after the invalidation.
 */
export async function invalidateMetricsCache(): Promise<void> {
  await redis.incr(CACHE_VERSION_KEY);
}

export class MetricsService {
  async getSummary(from?: string, to?: string): Promise<MetricsSummary> {
    // Read the version *before* querying, so a change during the query is never cached as current.
    const version = (await redis.get(CACHE_VERSION_KEY)) ?? '0';
    // Key must include the range, otherwise one range's totals are served for all.
    const cacheKey = `metrics:summary:v${version}:${from ?? 'all'}:${to ?? 'all'}`;
    const cached = await redis.get(cacheKey);

    if (cached) {
      return JSON.parse(cached);
    }

    const summary = await metricsRepo.getSummary(from, to);
    await redis.setEx(cacheKey, SUMMARY_CACHE_TTL_SECONDS, JSON.stringify(summary));

    return summary;
  }

  async getRequestsOverTime(
    interval: 'hour' | 'day' = 'hour',
    from?: string,
    to?: string,
  ): Promise<TimeSeriesDataPoint[]> {
    return await metricsRepo.getRequestsOverTime(interval, from, to);
  }

  async getErrorTrends(from?: string, to?: string): Promise<TimeSeriesDataPoint[]> {
    return await metricsRepo.getErrorTrends(from, to);
  }

  async getServiceDistribution(from?: string, to?: string): Promise<ServiceDistribution[]> {
    return await metricsRepo.getServiceDistribution(from, to);
  }

  async getDetailedMetrics(): Promise<DetailedMetrics> {
    return await metricsRepo.getDetailedMetrics();
  }
}
