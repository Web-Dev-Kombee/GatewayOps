import { db } from '../config/database';
import { RateLimitViolation } from '../types';

const DEFAULT_WINDOW_SECONDS = 3600;

/**
 * Requests per minute over a window of any length, to 2 decimal places.
 * Minutes are fractional: 1000 requests in 90s is 1000 / 1.5 = 666.67, not 1000 / 1.
 */
export function calculateRpm(totalRequests: number, windowSeconds: number): number {
  if (!Number.isFinite(totalRequests) || !Number.isFinite(windowSeconds) || windowSeconds <= 0) {
    return 0;
  }
  const rpm = totalRequests / (windowSeconds / 60);
  return Math.round(rpm * 100) / 100;
}

export class RateLimitsRepository {
  async getSummary(from?: string, to?: string): Promise<any> {
    let query = db('rate_limit_violations');
    if (from && to) {
      query = query.whereBetween('created_at', [from, to]);
    }

    const totalViolations = await query.clone().count('* as count').first() as any;

    // Without a range, use the last hour for BOTH the request sum and the divisor:
    // summing all-time requests but dividing by 60 minutes inflates RPM.
    const windowEnd = from && to ? new Date(to) : new Date();
    const windowStart = from && to
      ? new Date(from)
      : new Date(windowEnd.getTime() - DEFAULT_WINDOW_SECONDS * 1000);

    const requestsResult = await db('rate_limit_violations')
      .whereBetween('window_start', [windowStart, windowEnd])
      .sum('request_count as sum')
      .first() as any;
    // SUM() of an integer column comes back from pg as a string.
    const totalRequests = Number(requestsResult?.sum ?? 0);

    const windowSeconds = (windowEnd.getTime() - windowStart.getTime()) / 1000;

    return {
      total_violations: Number(totalViolations?.count ?? 0),
      requests_per_minute: calculateRpm(totalRequests, windowSeconds),
      peak_rpm: 0,
    };
  }

  async getViolations(from?: string, to?: string): Promise<RateLimitViolation[]> {
    let query = db('rate_limit_violations');
    if (from && to) {
      query = query.whereBetween('created_at', [from, to]);
    }
    return await query.orderBy('created_at', 'desc');
  }

  async getTopOffenders(): Promise<any[]> {
    return await db('rate_limit_violations')
      .select('user_id', 'service_id')
      .count('* as violation_count')
      .sum('request_count')
      .groupBy('user_id', 'service_id')
      .orderBy('violation_count', 'desc')
      .limit(10);
  }
}
