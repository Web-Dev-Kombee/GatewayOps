import { useQuery } from '@tanstack/react-query';
import { fetchMetricsSummary } from '../lib/api';

/** How often every dashboard query refreshes, so cards and charts stay in step. */
export const DASHBOARD_REFRESH_MS = 15_000;

/**
 * Options shared by every dashboard query (summary cards and charts). Monitoring data:
 * never serve the global 5-minute stale copy, and refresh everything on one schedule.
 */
export const dashboardQueryOptions = {
  staleTime: 0,
  refetchInterval: DASHBOARD_REFRESH_MS,
} as const;

export function useDashboardMetrics(from?: string, to?: string) {
  return useQuery({
    // The range MUST be part of the key: without it every range shares one cache
    // entry and the cards keep showing the first range's numbers.
    queryKey: ['metrics', 'summary', from ?? null, to ?? null],
    queryFn: () => fetchMetricsSummary(from, to),
    ...dashboardQueryOptions,
  });
}
