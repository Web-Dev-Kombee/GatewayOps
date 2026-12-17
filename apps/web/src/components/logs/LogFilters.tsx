import React, { useState } from 'react';
import { Card } from '../ui/Card';
import { DateRangePicker } from '../ui/DateRangePicker';
import { startOfLocalDay, endOfLocalDay, isCompleteDay } from '../../lib/dateRange';

interface LogFiltersProps {
  onFilterChange: (filters: any) => void;
  services: any[];
}

interface FilterState {
  service: string;
  statusCode: string;
  search: string;
  /** Calendar days as picked ("YYYY-MM-DD"); converted to exact bounds for the API. */
  fromDay?: string;
  toDay?: string;
}

/** UI state -> API query params. A picked day covers that whole day in the user's timezone. */
function toApiFilters({ fromDay, toDay, ...rest }: FilterState) {
  return {
    ...rest,
    from: fromDay ? startOfLocalDay(fromDay) : undefined,
    to: toDay ? endOfLocalDay(toDay) : undefined,
  };
}

export function LogFilters({ onFilterChange, services }: LogFiltersProps) {
  const [filters, setFilters] = useState<FilterState>({ service: '', statusCode: '', search: '' });

  const update = (changes: Partial<FilterState>) => {
    const newFilters = { ...filters, ...changes };
    setFilters(newFilters);
    // A date still being typed ("0202-12-17") is not a filter yet: keep showing the last
    // results until both dates are either empty or complete.
    const datesReady = [newFilters.fromDay, newFilters.toDay].every((d) => !d || isCompleteDay(d));
    if (datesReady) {
      onFilterChange(toApiFilters(newFilters));
    }
  };

  const handleChange = (key: 'service' | 'statusCode' | 'search', value: string) => update({ [key]: value });

  return (
    <Card className="mb-6">
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
        <div>
          <label className="block text-slate-300 text-sm mb-2">Service</label>
          <select
            value={filters.service}
            onChange={(e) => handleChange('service', e.target.value)}
            className="w-full px-3 py-2 bg-slate-700 text-white rounded border border-slate-600"
          >
            <option value="">All Services</option>
            {services.map((service) => (
              <option key={service.id} value={service.slug}>
                {service.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-slate-300 text-sm mb-2">Status Code</label>
          <select
            value={filters.statusCode}
            onChange={(e) => handleChange('statusCode', e.target.value)}
            className="w-full px-3 py-2 bg-slate-700 text-white rounded border border-slate-600"
          >
            <option value="">All Statuses</option>
            <option value="2">2xx Success</option>
            <option value="4">4xx Client Error</option>
            <option value="5">5xx Server Error</option>
          </select>
        </div>
        <div>
          <label className="block text-slate-300 text-sm mb-2">Search</label>
          <input
            type="text"
            value={filters.search}
            onChange={(e) => handleChange('search', e.target.value)}
            placeholder="Search endpoints..."
            className="w-full px-3 py-2 bg-slate-700 text-white rounded border border-slate-600"
          />
        </div>
        {/* Two date inputs need two columns' width. */}
        <div className="md:col-span-2">
          <label className="block text-slate-300 text-sm mb-2">Date range</label>
          <DateRangePicker
            mode="date"
            from={filters.fromDay}
            to={filters.toDay}
            onRangeChange={(fromDay, toDay) => update({ fromDay, toDay })}
          />
          {[filters.fromDay, filters.toDay].some((d) => d && !isCompleteDay(d)) && (
            <p className="mt-2 text-sm text-amber-400">
              Enter a complete date with a 4-digit year (e.g. 17-12-2026) to apply the filter.
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
