import React from 'react';

interface DateRangePickerProps {
  /**
   * mode "datetime" (default): ISO 8601 instants (e.g. 2026-12-17T07:00:00.000Z).
   * mode "date": calendar days "YYYY-MM-DD".
   * undefined = open bound.
   */
  from?: string;
  to?: string;
  /** Emits values in the same format as `from`/`to`, or undefined when a field is cleared. */
  onRangeChange: (from: string | undefined, to: string | undefined) => void;
  /** "datetime" picks exact moments; "date" picks whole calendar days. */
  mode?: 'datetime' | 'date';
}

/** ISO instant -> the local "YYYY-MM-DDTHH:mm" that <input type="datetime-local"> requires. */
function toLocalInputValue(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The input's zone-less local time -> an ISO instant, so the API gets the user's actual moment. */
function toIso(localValue: string): string | undefined {
  if (!localValue) return undefined;
  const d = new Date(localValue); // parsed as local time
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

const inputClass = 'px-3 py-2 bg-slate-700 text-white rounded border border-slate-600';

export function DateRangePicker({ from, to, onRangeChange, mode = 'datetime' }: DateRangePickerProps) {
  if (mode === 'date') {
    // Days are passed through as "YYYY-MM-DD"; min/max stop an end day before the start day.
    // Inputs share the available width so the pair never overflows its container.
    return (
      <div className="flex gap-4 w-full">
        <input
          type="date"
          aria-label="From date"
          value={from ?? ''}
          max={to || undefined}
          onChange={(e) => onRangeChange(e.target.value || undefined, to)}
          className={`${inputClass} flex-1 min-w-0`}
        />
        <input
          type="date"
          aria-label="To date"
          value={to ?? ''}
          min={from || undefined}
          onChange={(e) => onRangeChange(from, e.target.value || undefined)}
          className={`${inputClass} flex-1 min-w-0`}
        />
      </div>
    );
  }

  return (
    <div className="flex gap-4">
      <input
        type="datetime-local"
        aria-label="From"
        value={toLocalInputValue(from)}
        onChange={(e) => onRangeChange(toIso(e.target.value), to)}
        className={inputClass}
      />
      <input
        type="datetime-local"
        aria-label="To"
        value={toLocalInputValue(to)}
        onChange={(e) => onRangeChange(from, toIso(e.target.value))}
        className={inputClass}
      />
    </div>
  );
}
