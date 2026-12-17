'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card } from '../components/ui/Card';
import { MetricCard } from '../components/dashboard/MetricCard';
import { RequestsChart } from '../components/dashboard/RequestsChart';
import { ErrorTrendChart } from '../components/dashboard/ErrorTrendChart';
import { ServiceDistributionChart } from '../components/dashboard/ServiceDistributionChart';
import { DateRangePicker } from '../components/ui/DateRangePicker';
import { Spinner } from '../components/ui/Spinner';
import { api } from '../lib/api';
import { useDashboardMetrics, dashboardQueryOptions } from '../hooks/useDashboardMetrics';

type DateRange = { from?: string; to?: string };

export default function Dashboard() {
  // Default: no range = all data. Cards and charts then cover every record, so
  // Total Requests equals SELECT COUNT(*) FROM api_logs. Picking dates narrows
  // every component to the same range at once.
  const [dateRange, setDateRange] = useState<DateRange>({});
  const { from, to } = dateRange;

  const summaryQuery = useDashboardMetrics(from, to);

  // Every query keys on the same { from, to } and shares refresh options,
  // so no component can show a different range or an older snapshot.
  const requestsQuery = useQuery({
    queryKey: ['metrics', 'requests-over-time', from ?? null, to ?? null],
    queryFn: async () => {
      const response = await api.get('/metrics/requests-over-time', {
        params: { interval: 'hour', from, to },
      });
      return response.data.data || [];
    },
    ...dashboardQueryOptions,
  });

  const errorTrendsQuery = useQuery({
    queryKey: ['metrics', 'error-trends', from ?? null, to ?? null],
    queryFn: async () => {
      const response = await api.get('/metrics/error-trends', { params: { from, to } });
      return response.data.data || [];
    },
    ...dashboardQueryOptions,
  });

  const serviceDistributionQuery = useQuery({
    queryKey: ['metrics', 'service-distribution', from ?? null, to ?? null],
    queryFn: async () => {
      const response = await api.get('/metrics/service-distribution', { params: { from, to } });
      return response.data.data || [];
    },
    ...dashboardQueryOptions,
  });

  const summary = summaryQuery.data || {};

  return (
    <div className="p-8">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-white mb-4">Dashboard</h1>
        <DateRangePicker
          from={from}
          to={to}
          onRangeChange={(newFrom, newTo) => setDateRange({ from: newFrom, to: newTo })}
        />
      </div>

      {summaryQuery.isLoading ? (
        <Spinner />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
          <MetricCard title="Total Requests" value={summary.total_requests || 0} />
          <MetricCard title="Failed Requests" value={summary.failed_requests || 0} />
          <MetricCard title="Success Rate" value={`${summary.success_rate || 0}%`} />
          <MetricCard title="Auth Failures" value={summary.auth_failures || 0} />
          <MetricCard title="Avg Response Time" value={`${summary.avg_response_time || 0}ms`} />
          <MetricCard title="Rate Limit Violations" value={summary.rate_limit_violations || 0} />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <RequestsChart data={requestsQuery.data || []} isLoading={requestsQuery.isLoading} />
        <ErrorTrendChart data={errorTrendsQuery.data || []} isLoading={errorTrendsQuery.isLoading} />
        <ServiceDistributionChart data={serviceDistributionQuery.data || []} isLoading={serviceDistributionQuery.isLoading} />
      </div>
    </div>
  );
}
