# GatewayOps Bug Fix Report

## P9 — Dashboard cards and charts show different values

**Severity:** Medium
**Affected page:** Dashboard

### Root Cause

- The cards requested `/metrics/summary` without the selected dates.
- Their React Query key was always `['metrics', 'summary']`, so changing the
  dates did not trigger a new request.
- The charts already used the dates in both places, so only they updated.

### Impact

Cards and charts showed data for different periods on the same screen.

### The Fix

The dashboard now uses the existing `useDashboardMetrics` hook with the selected dates.

```diff
 // useDashboardMetrics.ts
-    queryKey: ['metrics', 'summary'],
+    queryKey: ['metrics', 'summary', from, to],

 // page.tsx
-  const summaryQuery = useQuery({
-    queryKey: ['metrics', 'summary'],
-    queryFn: async () => {
-      const response = await api.get('/metrics/summary');
-      return response.data.data;
-    },
-  });
+  const summaryQuery = useDashboardMetrics(dateRange.from, dateRange.to);
```

**Depends on P3:** without the P3 cache fix, the API can return a cached summary
for a different date range.

**Visible change:** cards now follow the default 24-hour range instead of always
showing all-time totals.

### Verification

Checked in Chrome with an API that includes the P3 fix. Selected range:
2026-12-22, 04:00 to 05:00.

| Card | Before | After | SQL |
|---|---:|---:|---:|
| Total Requests | 10,000 | 3,600 | 3,600 |
| Failed Requests | 2,500 | 900 | 900 |
| Avg Response Time | 1,520 ms | 1,841 ms | 1,841 ms |
| Auth Failures | 250 | 0 | 0 |
| Rate Limit Violations | 200 | 0 | 0 |

- [x] Changing the dates now sends all four dashboard requests with the same range.
- [x] The web build passes.

### Prevention

- Include every request parameter in the React Query key.
- Use the shared hooks instead of repeating queries inside pages.
